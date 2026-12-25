# GitShort

Change `github.com` to `gitshort.com` in a repository's link, and it opens in an IDE on a Linux machine inside your browser tab. Your own Claude Code or Codex sets the app up, runs it, and changes it with you.

Live at https://gitshort.com (private testing: it asks for an access code). Public repositories only, for now.

## Run it

Needs Node 24.

    npm install
    ./get-files.sh                   # 320 MB, once: what the VM installs
    node server.mjs                  # http://127.0.0.1:8767
    ACCESS_CODE=… node server.mjs    # the IDE opens only with the code

## Change its pages

    cd ui && npx pnpm@10.33.0 install --ignore-scripts
    npm run check && npm run build   # then commit ui/dist too

Banda's theme has the same names as Fluid's, so `ui/scope.ts` puts all CSS of the IDE's page under `.gs-ui`.

## Live preview, and how it differs from Invite and Publish

- **Live preview** shows the running app to friends: a random link (`https://kind-tiger-zntwsj.gitshort.com`), no account needed. It works while the visitor's GitShort tab is open.
- **Invite** lets people change the code, on GitHub.
- **Publish** puts the visitor's changes on GitHub.

The server needs `SHARE_DOMAIN` (`gitshort.com`) for it, with `*.gitshort.com` in DNS and in the proxy; without it the button is not there.

## GitHub: updates, Invite and Publish

The Publish button (the IDE's top right corner) puts a visitor's changes on a branch of their own fork, or of the repository itself when it is theirs. For someone else's repository they can choose Private: GitHub keeps a fork of a public repository public, so their changes then go to a private repository of its own (`<name>-private`), with the files as they were opened and their commits, not the older history. Beside it, in place of Banda's clock and bell:

- **Updates**: what waits for the visitor (invitations, reviews, pull requests to merge, what is assigned to them) and the last commits of others.
- **Invite**: who has access, inviting and removing people, and the public/private switch. For someone else's repository it is about the visitor's own fork.

All of it is read from and written to GitHub's API; GitShort keeps none. Signing in is asked only when one of these is used, and the permission for private repositories (`repo`) only when the switch is. They show when the server has an OAuth app of GitHub's:

1. Make one at https://github.com/settings/applications/new, with the callback `https://gitshort.com/_/github/callback` (for a local run: `http://127.0.0.1:8767/_/github/callback`, in an app of its own).
2. Set `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET`, and a fixed `SECRET`, which seals the sign-ins: a new one signs everybody out.

## How it works

- `server.mjs`: the start page, the IDE page, files, and the VMs' internet (Wisp: ports 80 and 443, no private addresses, limits for each visitor's address: `MAX_SOCKETS`, `GB_PER_DAY`, `GB_PER_DAY_ALL`).
- `ui/`: the start page, the loading screen and the corner, in [Foldkit](https://foldkit.dev) with [Fluid Foldkit](https://fff.timhanlon.com) components, whose source is in `ui/src/fluid`. The server serves the built `ui/dist`, which is in git, so a server needs no build.
- `site/`: the page the start page is drawn in, the icon and the notices.
- `vm/host.js`: boots the VM ([unkernel](https://unkernel.dev)), clones the repository, installs the engine, Chromium, Claude Code and Codex, and writes the setup message. `vm/sw.js`: files from the VM.
- `app/`, `vm/local.js`, `vm/http.js`: an app at `localhost` in the browser pane shows in a plain iframe. The frame is on an origin of its own (`APP_ORIGINS`), so an app never runs on GitShort's; its service worker and a small script take its requests and WebSockets to the page, which has the VM. Other addresses open in the VM's Chromium.
- `share.mjs`, `vm/share.js`: Live preview. The tab holds one WebSocket to the server, and each request of a friend is a connection through it to the one port the visitor chose. The app sees `localhost` as its host. The bytes count towards the visitor's `GB_PER_DAY`. An app's page that calls another port by `http://localhost:…` works in the pane, not for friends.
- `github.mjs`, `ui/src/ide/corner.ts`, `vm/publish.js`, `vm/github.js`: the corner with updates, Invite and Publish. The server asks GitHub's API for the page. To publish, git in the VM writes the push, the page carries it, and the server adds the sign-in and passes it to GitHub. The sign-in is in a sealed cookie that neither the page's scripts nor the VM can read; the server keeps none.
- `web/`: the built page of [Banda](https://github.com/0x1oceanlabs/banda) (commit f309b6f) with `patches/banda.patch`; `update-web.sh` takes a new build.
- `deploy/`: a compose file and the lines for the Caddy in front of it. `deploy/.env` holds `ACCESS_CODE`, `SECRET`, `CADDY_NETWORK`, `SHARE_DOMAIN`, `APP_ORIGINS` (`https://app1.gitshort.com https://app2.gitshort.com …`, one for each app open at once; each needs its name in DNS; without it localhost opens in the VM's Chromium), `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET`.

Visitors' code, sign-ins and changes are only in their browser's storage; clearing the site's data deletes them. What they publish is on GitHub.

## Other people's work

Banda is Apache-2.0 (`licenses/`), changed by `patches/banda.patch`; GitShort is not made or endorsed by its makers. The rest is listed in [site/notices.txt](site/notices.txt).

# GitShort

Change `github.com` to `gitshort.com` in a repository's link, and it opens in an IDE on a Linux machine inside your browser tab. Your own Claude Code or Codex sets the app up, runs it, and changes it with you.

Live at https://gitshort.com (private testing: it asks for an access code). Public repositories only, for now.

## Run it

Needs Node 24.

    npm install
    ./get-files.sh                   # 320 MB, once: what the VM installs
    node server.mjs                  # http://127.0.0.1:8767
    ACCESS_CODE=… node server.mjs    # the IDE opens only with the code

## How it works

- `server.mjs`: the start page, the IDE page, files, and the VMs' internet (Wisp: ports 80 and 443, no private addresses, limits for each visitor's address: `MAX_SOCKETS`, `GB_PER_DAY`, `GB_PER_DAY_ALL`).
- `site/`: the start page and the loading screen.
- `vm/host.js`: boots the VM ([unkernel](https://unkernel.dev)), clones the repository, installs the engine, Chromium, Claude Code and Codex, and writes the setup message. `vm/sw.js`: files from the VM.
- `web/`: the built page of [Banda](https://github.com/0x1oceanlabs/banda) (commit f309b6f) with `patches/banda.patch`; `update-web.sh` takes a new build.
- `deploy/`: a compose file and the lines for the Caddy in front of it. `deploy/.env` holds `ACCESS_CODE`, `SECRET` and `CADDY_NETWORK`.

Visitors' code, sign-ins and changes are only in their browser's storage; clearing the site's data deletes them.

## Other people's work

Banda is Apache-2.0 (`licenses/`), changed by `patches/banda.patch`; GitShort is not made or endorsed by its makers. The rest is listed in [site/notices.txt](site/notices.txt).

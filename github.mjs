// GitHub for the IDE's corner: signs a visitor in, makes their fork, relays the push that git in their VM wrote, and
// asks GitHub's API who has access to a repository, what is new in it, and to change who sees it.
// The sign-in is a cookie only this server can read (sealed with SECRET): it is not stored here, and neither the page nor the VM ever has it.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { Readable } from "node:stream";

const NAME = /^(?!\.+$)[\w.-]{1,100}$/, OWNER = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/, LOGIN = /^[A-Za-z0-9][\w-]{0,38}$/;
const MAX_PUSH = 100 * 1024 ** 2;

/** `web` and `api` are GitHub's own addresses; tests put their own there. */
export function github({ id, secret, origin, seal, web = "https://github.com", api = "https://api.github.com", page }) {
  const key = createHash("sha256").update(`github ${seal}`).digest();
  const close = (v) => {
    const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", key, iv);
    return Buffer.concat([iv, c.update(JSON.stringify(v)), c.final(), c.getAuthTag()]).toString("base64url");
  };
  const open = (s) => {
    try {
      const b = Buffer.from(s, "base64url"), d = createDecipheriv("aes-256-gcm", key, b.subarray(0, 12));
      d.setAuthTag(b.subarray(-16));
      return JSON.parse(Buffer.concat([d.update(b.subarray(12, -16)), d.final()]));
    } catch {}
  };
  // "__Host-" is only ever set by this very host: an app on app1.gitshort.com cannot put another sign-in in its place.
  const own = (name) => (origin.startsWith("https:") ? `__Host-${name}` : name);
  const read = (q, name) => { const m = new RegExp(`(?:^|; *)${own(name)}=([\\w-]+)`).exec(q.headers.cookie ?? ""); return m ? open(m[1]) : undefined; };
  const cookie = (name, value, age) => `${own(name)}=${value}; Path=/; Max-Age=${age}; HttpOnly; SameSite=Lax${origin.startsWith("https:") ? "; Secure" : ""}`;
  const answer = (r, status, body, more) => r.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", "x-content-type-options": "nosniff", ...more }).end(JSON.stringify(body));
  const wrong = (status, error, more, needs) => Object.assign(new Error(error), { status, more, needs });

  async function ask(token, path, init = {}) {
    const res = await fetch(`${api}${path}`, { ...init, signal: AbortSignal.timeout(20_000), headers: { accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "user-agent": "GitShort", authorization: `Bearer ${token}`, ...(init.body && { "content-type": "application/json" }) } });
    const body = await res.json().catch(() => ({}));
    if (res.status === 401) throw wrong(401, "Your GitHub sign-in has ended. Sign in again.", { "set-cookie": cookie("github", "", 0) });
    return { status: res.status, body };
  }
  const me = (q) => { const who = read(q, "github"); if (!who) throw wrong(401, "Sign in with GitHub first."); return who; };
  const small = async (q) => { let s = ""; for await (const c of q) { s += c; if (s.length > 2000) throw wrong(413, "Too much was sent."); } try { return JSON.parse(s); } catch { throw wrong(400, "That was not understood."); } };

  function login(q, r, u) {
    const state = randomBytes(24).toString("base64url"), verifier = randomBytes(32).toString("base64url");
    // Private repositories, and changes to a repository's Actions, need permissions of their own, asked only when they
    // are used. What was given before is asked again with them, as the new sign-in replaces the old one.
    const has = read(q, "github")?.scopes ?? [], also = (name) => has.includes(name) || u.searchParams.has(name);
    const scope = [...(also("repo") ? ["repo"] : ["public_repo", "repo:invite"]), ...(also("workflow") ? ["workflow"] : [])].join(" ");
    const to = new URLSearchParams({ client_id: id, redirect_uri: `${origin}/_/github/callback`, scope, state, code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256" });
    r.writeHead(302, { location: `${web}/login/oauth/authorize?${to}`, "cache-control": "no-store", "set-cookie": cookie("github-state", close({ state, verifier, until: Date.now() + 600_000 }), 600) }).end();
  }

  async function callback(q, r, u) {
    const asked = read(q, "github-state"), gone = cookie("github-state", "", 0);
    const end = (status, words, more = []) => page(r, status, words, { "set-cookie": [gone, ...more] });
    if (!asked || asked.until < Date.now() || asked.state !== u.searchParams.get("state")) return end(400, "This sign-in is too old. Close this window and try again.");
    const code = u.searchParams.get("code");
    if (!code) return end(200, "You did not sign in. You can close this window.");
    const res = await fetch(`${web}/login/oauth/access_token`, { method: "POST", signal: AbortSignal.timeout(20_000), headers: { accept: "application/json", "content-type": "application/json", "user-agent": "GitShort" }, body: JSON.stringify({ client_id: id, client_secret: secret, code, redirect_uri: `${origin}/_/github/callback`, code_verifier: asked.verifier }) });
    const { access_token: token, scope } = await res.json().catch(() => ({}));
    if (!token) return end(502, "GitHub did not finish the sign-in. Close this window and try again.");
    const { status, body } = await ask(token, "/user");
    if (status !== 200) return end(502, "GitHub did not say who you are. Close this window and try again.");
    end(200, "You are signed in. You can close this window.", [cookie("github", close({ token, login: body.login, id: body.id, scopes: (scope ?? "").split(/[ ,]+/).filter(Boolean) }), 30 * 86400)]);
  }

  async function logout(q, r) {
    const who = read(q, "github");
    // The permission ends at GitHub too, not only here.
    if (who) await fetch(`${api}/applications/${id}/token`, { method: "DELETE", signal: AbortSignal.timeout(8000), headers: { accept: "application/vnd.github+json", "user-agent": "GitShort", "content-type": "application/json", authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString("base64")}` }, body: JSON.stringify({ access_token: who.token }) }).catch(() => {});
    answer(r, 200, {}, { "set-cookie": cookie("github", "", 0) });
  }

  // ---- who has access, and what is new ----

  const place = (owner, repo) => { if (!OWNER.test(owner) || !NAME.test(repo)) throw wrong(400, "That is not a repository."); return `/repos/${owner}/${repo}`; };
  /** What GitHub answers; none when it does not let this visitor see it. */
  const get = async (who, path) => { const a = await ask(who.token, path).catch((error) => { if (error.status === 401) throw error; }); return a?.status === 200 ? a.body : undefined; };
  const face = (user) => ({ login: user?.login, avatar: user?.avatar_url });
  const told = (a, what) => wrong(a.status === 404 || a.status === 403 ? 403 : 502, `GitHub did not ${what}: ${a.body.errors?.[0]?.message ?? a.body.message ?? a.status}`);

  /** A private copy is a repository of its own, as GitHub keeps a fork of a public one public. Its description says what it is of. */
  const copyName = (repo) => `${repo.slice(0, 92)}-private`, copyOf = (owner, repo) => `Copy of ${owner}/${repo}, made with GitShort`;
  const isCopy = (r, owner, repo) => !!r && !r.fork && r.description?.toLowerCase() === copyOf(owner, repo).toLowerCase();

  /** The repository opened, and the one that is this visitor's to share: the same when they can push to it, else their private copy where that is asked, else their fork, if there is one. */
  async function homes(who, owner, repo, hidden) {
    const same = owner.toLowerCase() === who.login.toLowerCase();
    const [opened, fork] = await Promise.all([get(who, place(owner, repo)), same ? undefined : get(who, place(who.login, repo))]);
    const full = `${owner}/${repo}`.toLowerCase();
    if (hidden && !opened?.permissions?.push) {
      const copy = await get(who, place(who.login, copyName(repo)));
      if (isCopy(copy, owner, repo)) return { opened, mine: copy };
    }
    const theirs = fork?.fork && [fork.parent, fork.source].some((r) => r?.full_name?.toLowerCase() === full) ? fork : undefined;
    return { opened, mine: opened?.permissions?.push ? opened : theirs };
  }

  async function access(q, r, u) {
    const who = me(q), owner = u.searchParams.get("owner") ?? "", repo = u.searchParams.get("repo") ?? "";
    place(owner, repo);
    const { opened, mine } = await homes(who, owner, repo, u.searchParams.has("private"));
    // GitHub says "not found" of a private repository too, when the sign-in is for public ones only.
    if (!opened && !mine) throw wrong(404, `GitHub does not show you ${owner}/${repo}. If it is private, GitShort needs your permission for private repositories.`, undefined, who.scopes?.includes("repo") ? undefined : "repo");
    if (!mine) return answer(r, 200, {});
    const at = place(mine.owner.login, mine.name), admin = !!mine.permissions?.admin;
    const [people, invited] = await Promise.all([get(who, `${at}/collaborators?affiliation=direct&per_page=100`), admin ? get(who, `${at}/invitations?per_page=100`) : []]);
    answer(r, 200, {
      owner: mine.owner.login, repo: mine.name, private: mine.private, admin, org: mine.owner.type === "Organization", copy: mine !== opened, fork: mine.fork,
      people: (people ?? []).map((p) => ({ ...face(p), role: p.role_name })),
      invited: (invited ?? []).filter((i) => i.invitee).map((i) => ({ ...face(i.invitee), id: i.id, role: i.permissions })),
    });
  }

  async function invite(q, r) {
    const who = me(q), { owner, repo, login: name, role } = await small(q), at = place(owner, repo);
    if (!LOGIN.test(name)) throw wrong(400, "Write a GitHub username, such as octocat.");
    if (role !== undefined && !["pull", "push"].includes(role)) throw wrong(400, "That is not a role.");
    if ((await ask(who.token, `/users/${name}`)).status === 404) throw wrong(404, `GitHub has no user "${name}".`);
    // GitHub takes a role only for an organization's repository; elsewhere everyone invited can edit.
    const a = await ask(who.token, `${at}/collaborators/${name}`, { method: "PUT", body: JSON.stringify(role ? { permission: role } : {}) });
    if (a.status !== 201 && a.status !== 204) throw told(a, `invite ${name}`);
    answer(r, 200, { waits: a.status === 201 });
  }

  async function remove(q, r) {
    const who = me(q), { owner, repo, login: name, invitation } = await small(q), at = place(owner, repo);
    if (invitation === undefined ? !LOGIN.test(name) : !Number.isSafeInteger(invitation)) throw wrong(400, "That is nobody.");
    const a = await ask(who.token, invitation === undefined ? `${at}/collaborators/${name}` : `${at}/invitations/${invitation}`, { method: "DELETE" });
    if (a.status !== 204) throw told(a, "remove them");
    answer(r, 200, {});
  }

  async function visibility(q, r) {
    const who = me(q), { owner, repo, private: hidden } = await small(q), at = place(owner, repo);
    if (typeof hidden !== "boolean") throw wrong(400, "Public or private?");
    // Without it the visitor could make their repository private and then not reach it from here.
    if (!who.scopes?.includes("repo")) throw wrong(403, "GitShort needs your permission for private repositories first.", undefined, "repo");
    const a = await ask(who.token, at, { method: "PATCH", body: JSON.stringify({ private: hidden }) });
    if (a.status !== 200 || a.body.private !== hidden) throw told(a, `make it ${hidden ? "private" : "public"}`);
    answer(r, 200, {});
  }

  /** An invitation to someone else's repository, taken or not. */
  async function reply(q, r) {
    const who = me(q), { invitation, yes } = await small(q);
    if (!Number.isSafeInteger(invitation)) throw wrong(400, "That is not an invitation.");
    const a = await ask(who.token, `/user/repository_invitations/${invitation}`, { method: yes === true ? "PATCH" : "DELETE" });
    if (a.status !== 204) throw told(a, "take your answer");
    answer(r, 200, {});
  }

  /** What waits for this visitor, and the last commits of others: on the main branch and on those pushed to last. */
  async function updates(q, r, u) {
    const who = me(q), owner = u.searchParams.get("owner") ?? "", repo = u.searchParams.get("repo") ?? "";
    place(owner, repo);
    const my = (user) => user?.login?.toLowerCase() === who.login.toLowerCase();
    const [{ opened, mine }, invited] = await Promise.all([homes(who, owner, repo), get(who, "/user/repository_invitations?per_page=20")]);
    const needs = (invited ?? []).filter((i) => !i.expired).map((i) => ({ kind: "invite", id: i.id, ...face(i.inviter), text: i.repository.full_name, url: i.html_url, at: i.created_at }));
    const commits = new Map();
    await Promise.all([...new Set([opened, mine])].filter(Boolean).map(async (it) => {
      const at = place(it.owner.login, it.name);
      const [pulls, assigned, pushes] = await Promise.all([get(who, `${at}/pulls?state=open&sort=updated&direction=desc&per_page=50`), get(who, `${at}/issues?state=open&assignee=${who.login}&per_page=20`), get(who, `${at}/activity?per_page=50`)]);
      const seen = new Set();
      const need = (kind, p) => { if (seen.has(p.number)) return; seen.add(p.number); needs.push({ kind, ...face(p.user), text: p.title, url: p.html_url, at: p.updated_at }); };
      for (const p of pulls ?? []) if (!my(p.user) && (p.requested_reviewers ?? []).some(my)) need("review", p);
      for (const p of assigned ?? []) need("assigned", p);
      // Whoever can merge is who a pull request waits for.
      if (it.permissions?.push) for (const p of pulls ?? []) if (!my(p.user) && !p.draft && p.user?.type !== "Bot") need("merge", p);
      const branches = new Set([it.default_branch]);
      for (const p of pushes ?? []) if (branches.size < 5 && !my(p.actor) && p.activity_type !== "branch_deletion" && p.ref?.startsWith("refs/heads/")) branches.add(p.ref.slice(11));
      await Promise.all([...branches].map(async (branch) => {
        for (const c of (await get(who, `${at}/commits?sha=${encodeURIComponent(branch)}&per_page=20`)) ?? []) {
          // Commits made in the VM may have no GitHub account on them, only this visitor's address.
          if (my(c.author) || c.commit.author?.email === `${who.id}+${who.login}@users.noreply.github.com`) continue;
          if (!commits.has(c.sha) || branch === it.default_branch) commits.set(c.sha, { login: c.author?.login ?? c.commit.author?.name, avatar: c.author?.avatar_url, text: c.commit.message.split("\n")[0].slice(0, 200), url: c.html_url, at: c.commit.committer?.date, branch });
        }
      }));
    }));
    const newest = (a, b) => (a.at < b.at ? 1 : -1);
    answer(r, 200, { needs: needs.sort(newest).slice(0, 20), commits: [...commits.values()].sort(newest).slice(0, 15) });
  }

  /** GitHub answers before a new repository's git is there. */
  async function ready(who, name, what) {
    for (let i = 0; i < 20; i++) {
      if ((await refs(who, name)).ok) return;
      await new Promise((done) => setTimeout(done, 1500));
    }
    throw wrong(504, `GitHub is still making your ${what}. Try again in a minute.`);
  }

  /** The visitor's private copy, made when there is none. Never one that others can see. */
  async function privateCopy(who, owner, repo, workflows) {
    const lacks = ["repo", ...(workflows ? ["workflow"] : [])].filter((name) => !who.scopes?.includes(name));
    if (lacks.length) throw wrong(403, `To make a private copy, GitShort needs your permission for private repositories${lacks.includes("workflow") ? " and for GitHub Actions workflows, which this one has" : ""}.`, undefined, lacks.join("&"));
    const name = copyName(repo), had = await ask(who.token, place(who.login, name));
    let copy = had.body;
    if (had.status === 404) {
      const made = await ask(who.token, "/user/repos", { method: "POST", body: JSON.stringify({ name, private: true, description: copyOf(owner, repo) }) });
      if (made.status !== 201) throw told(made, "make a private repository");
      copy = made.body;
    } else if (had.status !== 200) throw told(had, "answer");
    else if (copy.name?.toLowerCase() !== name.toLowerCase() || !isCopy(copy, owner, repo)) throw wrong(409, `You already have another repository named ${name}. Rename it on GitHub, then try again.`);
    if (copy.private !== true) throw wrong(409, `${who.login}/${name} is public now, so nothing was sent. Make it private in Invite, then try again.`);
    await ready(who, copy.name, "private copy");
    return { owner: copy.owner.login, repo: copy.name, fork: false, private: true };
  }

  /** Where this visitor's changes go: the repository itself when it is theirs, else a private copy where that is asked, else their fork, made when there is none. */
  async function target(q, r) {
    const who = me(q), { owner, repo, private: hidden, workflows } = await small(q);
    if (!OWNER.test(owner) || !NAME.test(repo)) throw wrong(400, "That is not a repository.");
    if (owner.toLowerCase() === who.login.toLowerCase()) return answer(r, 200, { owner: who.login, repo, fork: false, private: false });
    if (hidden === true) return answer(r, 200, await privateCopy(who, owner, repo, workflows === true));
    const made = await ask(who.token, `/repos/${owner}/${repo}/forks`, { method: "POST", body: JSON.stringify({ default_branch_only: true }) });
    if (made.status !== 202) throw wrong(502, `GitHub did not make a fork: ${made.body.message ?? made.status}`);
    const mine = made.body;
    if (mine.owner?.login?.toLowerCase() !== who.login.toLowerCase()) throw wrong(502, "GitHub made the fork somewhere else.");
    await ready(who, mine.name, "fork");
    answer(r, 200, { owner: mine.owner.login, repo: mine.name, fork: true, private: false });
  }

  // ---- git's own two requests of a push, only ever to a repository of the visitor's ----
  const git = (who, path, init = {}) => fetch(`${web}/${who.login}/${path}`, { redirect: "manual", ...init, headers: { "user-agent": "git/2.47 (GitShort)", authorization: `Basic ${Buffer.from(`x-access-token:${who.token}`).toString("base64")}`, ...init.headers } });
  const refs = (who, repo) => git(who, `${repo}.git/info/refs?service=git-receive-pack`, { signal: AbortSignal.timeout(20_000) });

  async function relay(q, r, u) {
    const who = me(q), repo = u.searchParams.get("repo") ?? "";
    if (!NAME.test(repo)) throw wrong(400, "That is not a repository.");
    let res;
    if (q.method === "GET") res = await refs(who, repo);
    else {
      const size = Number(q.headers["content-length"]);
      if (!(size > 0)) throw wrong(411, "The push has no size.");
      if (size > MAX_PUSH) throw wrong(413, "These changes are over 100 MB, which is too big to publish from here.");
      res = await git(who, `${repo}.git/git-receive-pack`, { method: "POST", body: Readable.toWeb(q), duplex: "half", signal: AbortSignal.timeout(300_000), headers: { "content-type": "application/x-git-receive-pack-request", accept: "application/x-git-receive-pack-result", "content-length": String(size) } });
    }
    if (res.status === 401) throw wrong(401, "Your GitHub sign-in has ended. Sign in again.", { "set-cookie": cookie("github", "", 0) });
    if (!res.ok) throw wrong(502, res.status === 403 || res.status === 404 ? `GitHub does not let you push to ${who.login}/${repo}.` : `GitHub did not take the push (${res.status}).`);
    r.writeHead(200, { "content-type": "application/octet-stream", "cache-control": "no-store", "x-content-type-options": "nosniff" });
    Readable.fromWeb(res.body).on("error", () => r.destroy()).pipe(r);
  }

  const ROUTES = {
    "GET /_/github/login": login, "GET /_/github/callback": callback, "POST /_/github/logout": logout,
    "GET /_/github/me": (q, r) => { const who = read(q, "github"); answer(r, 200, who ? { login: who.login, id: who.id } : {}); },
    "GET /_/github/access": access, "GET /_/github/updates": updates,
    "POST /_/github/invite": invite, "POST /_/github/remove": remove, "POST /_/github/visibility": visibility, "POST /_/github/reply": reply,
    "POST /_/github/target": target, "GET /_/github/push": relay, "POST /_/github/push": relay,
  };
  return async (q, r, u) => {
    const route = ROUTES[`${q.method} ${u.pathname}`];
    if (!route) return answer(r, 404, { error: "Not found." });
    // Another site, or a page of the VM's in a sandbox, cannot publish in the visitor's name.
    if (q.method === "POST" && q.headers.origin !== origin) return answer(r, 403, { error: "Not from here." });
    try { await route(q, r, u); }
    catch (error) {
      if (!error.status) console.error("github", error.message);
      if (r.headersSent) return void r.destroy();
      answer(r, error.status ?? 502, { error: error.status ? error.message : "GitHub did not answer. Try again.", needs: error.needs }, error.more);
    }
  };
}

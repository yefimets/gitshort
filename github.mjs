// Publishing to GitHub: signs a visitor in, makes their fork, and relays the push that git in their VM wrote.
// The sign-in is a cookie only this server can read (sealed with SECRET): it is not stored here, and neither the page nor the VM ever has it.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { Readable } from "node:stream";

const NAME = /^(?!\.+$)[\w.-]{1,100}$/, OWNER = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;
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
  const read = (q, name) => { const m = new RegExp(`(?:^|; *)${name}=([\\w-]+)`).exec(q.headers.cookie ?? ""); return m ? open(m[1]) : undefined; };
  const cookie = (name, value, age) => `${name}=${value}; Path=/_/github/; Max-Age=${age}; HttpOnly; SameSite=Lax${origin.startsWith("https:") ? "; Secure" : ""}`;
  const answer = (r, status, body, more) => r.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", "x-content-type-options": "nosniff", ...more }).end(JSON.stringify(body));
  const wrong = (status, error, more) => Object.assign(new Error(error), { status, more });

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
    // Changes to a repository's Actions need a permission of their own, asked only when a push had them.
    const scope = u.searchParams.has("workflow") ? "public_repo workflow" : "public_repo";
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
    const { access_token: token } = await res.json().catch(() => ({}));
    if (!token) return end(502, "GitHub did not finish the sign-in. Close this window and try again.");
    const { status, body } = await ask(token, "/user");
    if (status !== 200) return end(502, "GitHub did not say who you are. Close this window and try again.");
    end(200, "You are signed in. You can close this window.", [cookie("github", close({ token, login: body.login, id: body.id }), 30 * 86400)]);
  }

  async function logout(q, r) {
    const who = read(q, "github");
    // The permission ends at GitHub too, not only here.
    if (who) await fetch(`${api}/applications/${id}/token`, { method: "DELETE", signal: AbortSignal.timeout(8000), headers: { accept: "application/vnd.github+json", "user-agent": "GitShort", "content-type": "application/json", authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString("base64")}` }, body: JSON.stringify({ access_token: who.token }) }).catch(() => {});
    answer(r, 200, {}, { "set-cookie": cookie("github", "", 0) });
  }

  /** Where this visitor's changes go: the repository itself when it is theirs, else their fork, made when there is none. */
  async function target(q, r) {
    const who = me(q), { owner, repo } = await small(q);
    if (!OWNER.test(owner) || !NAME.test(repo)) throw wrong(400, "That is not a repository.");
    if (owner.toLowerCase() === who.login.toLowerCase()) return answer(r, 200, { owner: who.login, repo, fork: false });
    const made = await ask(who.token, `/repos/${owner}/${repo}/forks`, { method: "POST", body: JSON.stringify({ default_branch_only: true }) });
    if (made.status !== 202) throw wrong(502, `GitHub did not make a fork: ${made.body.message ?? made.status}`);
    const mine = made.body;
    if (mine.owner?.login?.toLowerCase() !== who.login.toLowerCase()) throw wrong(502, "GitHub made the fork somewhere else.");
    // GitHub answers before the fork's git is there.
    for (let i = 0; i < 20; i++) {
      if ((await refs(who, mine.name)).ok) return answer(r, 200, { owner: mine.owner.login, repo: mine.name, fork: true });
      await new Promise((done) => setTimeout(done, 1500));
    }
    throw wrong(504, "GitHub is still making your fork. Try again in a minute.");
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
      answer(r, error.status ?? 502, { error: error.status ? error.message : "GitHub did not answer. Try again." }, error.more);
    }
  };
}

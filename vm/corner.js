// The end of the window's top bar: who works on the repository, what is new in it, Share and Publish. All of it is
// GitHub's own: people, invitations, commits, pull requests and who sees the repository. GitShort keeps none of it.
import { el, get, link, popover, post, session, signIn, title, words } from "/_/vm/github.js";
import { publishing } from "/_/vm/publish.js";

const EVERY = 120_000; // how often updates are asked for, while the page is looked at
const BELL = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.3 21a1.9 1.9 0 0 0 3.4 0M3.3 15.3A1 1 0 0 0 4 17h16a1 1 0 0 0 .7-1.7C19.4 14 18 12.5 18 8A6 6 0 0 0 6 8c0 4.5-1.4 6-2.7 7.3"/></svg>';

const face = ({ login, avatar }) => {
  const e = el("span", { className: "face", textContent: (login ?? "?")[0].toUpperCase(), title: login ?? "" });
  if (avatar) { const img = el("img", { alt: "", crossOrigin: "anonymous", src: `${avatar}${avatar.includes("?") ? "&" : "?"}s=48` }); img.onerror = () => img.remove(); e.append(img); }
  return e;
};
const ago = (at) => {
  const s = Math.max(0, (Date.now() - Date.parse(at)) / 1000), f = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
  if (!(s >= 60)) return "just now";
  return s < 3600 ? f.format(-Math.floor(s / 60), "minute") : s < 86400 ? f.format(-Math.floor(s / 3600), "hour") : s < 30 * 86400 ? f.format(-Math.floor(s / 86400), "day") : new Date(at).toLocaleDateString("en", { day: "numeric", month: "short", year: "numeric" });
};
const ROLE = { admin: "Admin", maintain: "Can edit", push: "Can edit", write: "Can edit", triage: "Can view", pull: "Can view", read: "Can view" };

export function corner(o) {
  const { owner, repo, note } = o, here = `owner=${encodeURIComponent(owner)}&repo=${encodeURIComponent(repo)}`;
  const bar = el("div", { id: "gs-bar" });
  document.body.append(bar);
  // The window's bar makes room for what is here.
  new ResizeObserver(() => document.documentElement.style.setProperty("--gs-bar", `${bar.offsetWidth + 14}px`)).observe(bar);

  const act = (text, onclick, cls = "") => el("button", { type: "button", textContent: text, className: cls, onclick });
  /** An error in a panel, with the way on from it. */
  const oops = (show, name, error, again) => {
    note(`[${name.toLowerCase()}] ${error.message}`);
    if (error.status === 401) { session.me = {}; session.tell(); }
    const p = words(error.message, "wrong"); p.setAttribute("role", "alert");
    const sign = error.status === 401 || error.needs;
    show(title(name), p, el("div", { className: "acts" }, act(sign ? (error.needs ? "Allow it on GitHub" : "Sign in with GitHub") : "Try again", () => (sign ? signIn(show, again, error.needs) : again()))));
  };
  const ask = (show, name, text, again) => show(title(name), words(text), el("div", { className: "acts" }, act("Sign in with GitHub", () => signIn(show, again))));

  // ---- updates ---------------------------------------------------------------------------

  const bell = el("button", { id: "gs-bell", innerHTML: BELL }), dot = el("i", { hidden: true });
  bell.append(dot);
  const updates = popover(bell, "gs-updates", "Updates", drawUpdates);
  const SEEN = `gitshort-seen ${owner}/${repo}`.toLowerCase();
  // Of this browser: commits up to here are not new. The first look starts it, so old ones never count.
  const seen = () => { try { return localStorage.getItem(SEEN) ?? (localStorage.setItem(SEEN, new Date().toISOString()), localStorage.getItem(SEEN)); } catch { return ""; } };
  let news, asked = 0, since = ""; // since: what was new as the panel opened

  function ring() {
    const n = news ? news.needs.length + news.commits.filter((c) => c.at > seen()).length : 0;
    dot.hidden = !n;
    bell.title = "Updates"; bell.setAttribute("aria-label", n ? `Updates, ${n} new` : "Updates");
  }
  async function look() { asked = Date.now(); const got = await get(`updates?${here}`); news = got; ring(); }

  const NEED = { invite: "invited you to", review: "asks for your review:", assigned: "Assigned to you:", merge: "wants to merge:" };
  function need(n) {
    const row = el("div", { className: "row" }, face(n), el("div", { className: "what" }, el("span", {}, n.kind === "assigned" ? "" : el("b", { textContent: n.login ?? "Someone" }), ` ${NEED[n.kind]} `, link(n.text, n.url)), el("small", { textContent: ago(n.at) })));
    if (n.kind !== "invite") return row;
    const answer = async (yes, button) => {
      button.disabled = true;
      try { await post("reply", { invitation: n.id, yes }); await look(); drawNews(); if (yes) void people(); }
      catch (error) { oops(updates.show, "Updates", error, drawUpdates); }
    };
    row.append(act("Accept", (e) => answer(true, e.target), "small main"), act("Decline", (e) => answer(false, e.target), "small"));
    return row;
  }
  function drawNews() {
    const { needs, commits } = news;
    updates.show(title("Updates"),
      needs.length ? el("h3", { textContent: "Needs you" }) : null, ...needs.map(need),
      commits.length ? el("h3", { textContent: "Commits from others" }) : null,
      ...commits.map((c) => el("a", { className: "row", href: c.url, target: "_blank", rel: "noopener" }, face(c), el("div", { className: "what" }, el("span", { textContent: c.text }), el("small", { textContent: `${c.login ?? "Someone"} · ${c.branch} · ${ago(c.at)}` })), c.at > since ? el("i", { title: "New" }) : null)),
      needs.length || commits.length ? null : words("Nothing yet. Commits from others and what waits for you show here."));
    try { if (commits[0] && commits[0].at > seen()) localStorage.setItem(SEEN, commits[0].at); } catch {}
    ring();
  }
  async function drawUpdates() {
    if (!session.me.login) await session.who();
    if (!session.me.login) return ask(updates.show, "Updates", "Sign in to see commits from others and what waits for you.", drawUpdates);
    since = seen();
    if (news) drawNews(); else updates.show(title("Updates"), words("Asking GitHub…"));
    if (news && Date.now() - asked < 15_000) return;
    try { await look(); if (!updates.panel.hidden) drawNews(); } catch (error) { oops(updates.show, "Updates", error, drawUpdates); }
  }

  // ---- share -----------------------------------------------------------------------------

  const faces = el("button", { id: "gs-faces", type: "button", hidden: true, title: "Who has access" });
  const button = el("button", { id: "gs-share", textContent: "Share" });
  const share = popover(button, "gs-access", "Share", drawShare);
  faces.setAttribute("aria-label", "Who has access");
  faces.onclick = () => button.click();
  let it;

  function drawFaces() {
    const all = it?.people ?? [];
    faces.hidden = all.length < 2;
    faces.replaceChildren(...all.slice(0, 3).map(face), ...(all.length > 3 ? [el("span", { className: "face", textContent: `+${all.length - 3}` })] : []));
  }
  async function people() { it = await get(`access?${here}`); drawFaces(); }

  async function drawShare() {
    if (!session.me.login) await session.who();
    if (!session.me.login) return ask(share.show, "Share", "Sign in to invite people and choose who sees the repository.", drawShare);
    if (it?.repo) drawAccess(); else share.show(title("Share"), words("Asking GitHub…"));
    try { await people(); if (!share.panel.querySelector(".invite input")?.value) drawAccess(); } catch (error) { oops(share.show, "Share", error, drawShare); }
  }

  function drawAccess(said, wrong) {
    if (!it.repo) return share.show(title("Share"), words(`${owner}/${repo} is not yours, so only its owners can invite people to it. Publish your changes first: that makes your own copy, which you can share.`));
    const to = { owner: it.owner, repo: it.repo };
    const status = said ? words(said, wrong ? "wrong" : "") : null;
    status?.setAttribute("role", wrong ? "alert" : "status");
    /** Asks GitHub for a change, then shows what is so now. */
    const change = async (path, body, done) => {
      for (const c of share.panel.querySelectorAll("button,input,select")) c.disabled = true;
      try { const got = await post(path, { ...to, ...body }); await people(); drawAccess(done(got)); }
      catch (error) { if (error.status === 401 || error.needs) oops(share.show, "Share", error, drawShare); else drawAccess(error.message, true); }
    };

    const name = el("input", { placeholder: "GitHub username", required: true, spellcheck: false, autocomplete: "off", maxLength: 40 });
    name.setAttribute("aria-label", "GitHub username"); name.setAttribute("autocapitalize", "none");
    const role = it.org ? el("select", {}, new Option("Can edit", "push"), new Option("Can view", "pull")) : null;
    role?.setAttribute("aria-label", "What they can do");
    const form = el("form", { className: "invite" }, name, role, el("button", { textContent: "Invite" }));
    form.onsubmit = (event) => {
      event.preventDefault();
      const login = name.value.trim().replace(/^@|^https:\/\/github\.com\//, "");
      void change("invite", { login, role: role?.value }, (got) => (got.waits ? `${login} is invited. GitHub sends them an email to accept it.` : `${login} has access now.`));
    };

    const sure = (text, run) => act(text, (e) => { const b = e.target; if (b.dataset.sure) return run(); b.dataset.sure = "yes"; b.textContent = `${text}?`; b.onblur = () => { delete b.dataset.sure; b.textContent = text; }; }, "quiet");
    const row = (p, role, off) => el("div", { className: "row" }, face(p), el("div", { className: "what" }, el("span", { textContent: p.login }), el("small", { textContent: role })), off);
    const isMe = (p) => p.login.toLowerCase() === session.me.login.toLowerCase(), isOwner = (p) => p.login.toLowerCase() === it.owner.toLowerCase();
    const list = el("div", { className: "people" },
      ...it.people.map((p) => row(p, `${isOwner(p) ? "Owner" : ROLE[p.role] ?? p.role}${isMe(p) ? " · you" : ""}`, it.admin && !isMe(p) && !isOwner(p) ? sure("Remove", () => change("remove", { login: p.login }, () => `${p.login} has no access now.`)) : null)),
      ...it.invited.map((p) => row(p, `${ROLE[p.role] ?? p.role} · has not accepted yet`, sure("Cancel", () => change("remove", { invitation: p.id }, () => `The invitation to ${p.login} is cancelled.`)))));

    share.show(title(`Share ${it.owner}/${it.repo}`),
      it.copy ? words(`This is your copy of ${owner}/${repo}.`) : null,
      it.admin ? form : words("Only an admin of the repository can invite people or change who sees it."),
      status, el("h3", { textContent: "Who has access" }), list, seenBy(change));
  }

  /** Public or private, as one switch; a change is confirmed, as GitHub does more than hide it. */
  function seenBy(change) {
    const at = el("div", { className: "group" }), locked = !it.admin || (it.fork && !it.private);
    const both = el("div", { className: "switch" }), why = el("div");
    both.setAttribute("role", "group"); both.setAttribute("aria-label", "Who sees the repository");
    const now = () => (it.fork && !it.private ? "Anyone can see it. GitHub keeps a copy of a public repository public." : it.private ? "Only people with access can see it." : "Anyone can see it. Only people with access can edit.");
    const draw = (wants) => {
      both.replaceChildren(...[["Public", false], ["Private", true]].map(([text, hidden]) => {
        const b = act(text, () => draw(hidden === it.private ? undefined : hidden));
        b.disabled = locked; b.setAttribute("aria-pressed", String(hidden === (wants ?? it.private)));
        return b;
      }));
      if (wants === undefined) return why.replaceChildren(words(now()));
      why.replaceChildren(words(wants
        ? "GitHub erases its stars and watchers, and existing forks stay public. A free plan also takes its GitHub Pages site down. GitShort keeps opening it in this browser, but cannot open private repositories in a new one yet."
        : "Everyone will see all its code, its whole history and its Actions logs. GitHub also erases its stars and watchers."),
      el("div", { className: "acts" }, act(wants ? "Make private" : "Make public", () => change("visibility", { private: wants }, () => `The repository is ${wants ? "private" : "public"} now.`)), act("Cancel", () => draw(), "plain")));
    };
    draw(); at.append(el("h3", { textContent: "Who sees it" }), both, why);
    return at;
  }

  // ---- together --------------------------------------------------------------------------

  const publish = publishing({ ...o, done: () => { void people().catch(() => {}); } });
  bar.append(faces, bell, button, publish);
  document.documentElement.dataset.publish = "";

  const fresh = () => {
    news = it = undefined; ring(); drawFaces();
    if (!session.me.login) return;
    look().catch((error) => note(`[updates] ${error.message}`)); people().catch((error) => note(`[share] ${error.message}`));
  };
  session.changed.add(fresh);
  const due = () => { if (session.me.login && !document.hidden && Date.now() - asked >= EVERY) look().catch((error) => note(`[updates] ${error.message}`)); };
  setInterval(due, 15_000); document.addEventListener("visibilitychange", due);
  ring(); void session.who().then(fresh);
}

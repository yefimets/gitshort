// What the corner's panels share: asking GitShort's server, the GitHub sign-in, and a panel under a button.

export const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids.filter((k) => k != null)); return e; };
export const plain = (message, act) => Object.assign(new Error(message), { act });
export const title = (text) => el("h2", { textContent: text });
export const words = (text, cls = "") => el("p", { textContent: text, className: cls });
export const link = (text, href, cls = "") => el("a", { textContent: text, href, target: "_blank", rel: "noopener", className: cls });

export async function call(path, init) {
  const res = await fetch(`/_/github/${path}`, init);
  if (res.ok) return res;
  const { error, needs } = await res.json().catch(() => ({}));
  throw Object.assign(new Error(error ?? "GitShort's server did not answer. Try again."), { status: res.status, needs });
}
export const get = (path) => call(path).then((r) => r.json());
export const post = (path, body) => call(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json());

/** Who is signed in; the token itself never comes here. `then` is what the Person was doing when the sign-in was asked. */
export const session = {
  me: {}, then: undefined, changed: new Set(),
  async who() { this.me = await get("me").catch(() => this.me); return this.me; },
  async out() { await call("logout", { method: "POST" }).catch(() => {}); this.me = {}; this.tell(); },
  tell() { for (const f of this.changed) f(); },
};
new BroadcastChannel("gitshort-github").onmessage = async () => {
  await session.who(); session.tell();
  const next = session.then;
  if (next && session.me.login) { session.then = undefined; next(); }
};

/** Opens GitHub's sign-in; `needs` is a permission asked besides the usual ones ("repo", "workflow"). */
export function signIn(show, then, needs) {
  session.then = then;
  // A window of its own: leaving this page would stop the VM.
  const w = window.open(`/_/github/login${needs ? `?${needs}` : ""}`, "_blank", "popup,width=620,height=760");
  show(title("Sign in with GitHub"), words(w ? "Finish in the GitHub window. This continues by itself." : "Your browser blocked the GitHub window. Allow pop-ups for this site, then try again."),
    el("div", { className: "acts" }, el("button", { type: "button", textContent: w ? "Open it again" : "Try again", onclick: () => signIn(show, then, needs) })));
}

const all = [];
/** A panel under its button in the corner; one is open at a time. `fill` draws it each time it opens. */
export function popover(button, id, label, fill) {
  const panel = el("div", { id, className: "gs-pop", hidden: true });
  button.type = "button";
  button.setAttribute("aria-expanded", "false"); button.setAttribute("aria-controls", id);
  panel.setAttribute("role", "dialog"); panel.setAttribute("aria-label", label);
  const show = (...kids) => panel.replaceChildren(...kids.filter(Boolean));
  const open = (yes) => {
    if (yes) for (const other of all) if (other !== open) other(false);
    panel.hidden = !yes; button.setAttribute("aria-expanded", String(yes));
  };
  all.push(open);
  button.onclick = async () => {
    if (!panel.hidden) return open(false);
    open(true);
    await fill();
    if (!panel.hidden && !panel.contains(document.activeElement)) panel.querySelector("input,button,a")?.focus();
  };
  document.addEventListener("pointerdown", (event) => { if (!panel.hidden && !panel.contains(event.target) && !button.contains(event.target)) open(false); }, true);
  // The window's own shortcuts do not take what is typed here.
  for (const type of ["keydown", "keyup", "keypress"]) panel.addEventListener(type, (event) => { event.stopPropagation(); if (type === "keydown" && event.key === "Escape") { open(false); button.focus(); } });
  // A panel drawn anew can lose the focus to the page; Escape closes it still.
  document.addEventListener("keydown", (event) => { if (event.key === "Escape" && !panel.hidden && document.activeElement === document.body) { event.stopPropagation(); open(false); button.focus(); } }, true);
  document.body.append(panel);
  return { panel, show, open };
}

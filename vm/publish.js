// The Publish button. Puts the Person's changes on a branch of their own GitHub repository: their fork, or the
// repository itself when it is theirs. Signing in is asked here and nowhere else. Git in the VM writes the push, this
// page carries it, and the server adds the sign-in, so no key to GitHub is ever in the VM, next to the repository's code.

const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids.filter((k) => k != null)); return e; };
const plain = (message, act) => Object.assign(new Error(message), { act });

async function call(path, init) {
  const res = await fetch(`/_/github/${path}`, init);
  if (res.ok) return res;
  const { error } = await res.json().catch(() => ({}));
  throw Object.assign(new Error(error ?? "GitShort's server did not answer. Try again."), { status: res.status });
}
const post = (path, body) => call(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json());

/** Files that are seldom meant for others; not ticked unless the Person does it. */
const PRIVATE = /(^|\/)(\.env(\.(?!example$|sample$|template$)[^/]*)?|\.npmrc|\.netrc|id_(rsa|ed25519|ecdsa)|credentials(\.json)?|[^/]*\.(pem|key|p12|pfx|sqlite3?|db|log))$/i;
const BUILT = /(^|\/)(target|dist|build)\//;
/** Installed packages and caches: thousands of files, never listed. */
const INSTALLED = ["node_modules", ".venv", "venv", "__pycache__", ".next", ".cache"].map((d) => `-x ${d}/`).join(" ");
const usual = ({ path, how }) => how !== "new" || !(PRIVATE.test(path) || BUILT.test(path));

export function publishing({ vm, dir, owner, repo, branch, note }) {
  const git = async (script, env = {}, input) => {
    // The repository's hooks do not run: they are its code, and this is the Person's button.
    const r = await vm.exec("bash", ["-c", `set -e; cd "$DIR"; git() { command git -c core.hooksPath=/dev/null -c commit.gpgsign=false "$@"; }\n${script}`], { timeout: 600_000, input, env: { DIR: dir, GIT_TERMINAL_PROMPT: "0", ...env } });
    if (r.exitCode !== 0) throw plain(String(r.stderr).trim().slice(-400) || `Git ended with ${r.exitCode}.`);
    return String(r.stdout);
  };

  /** What there is to publish. */
  async function look() {
    const out = await git(`G=$(git rev-parse --git-dir)
for f in MERGE_HEAD CHERRY_PICK_HEAD REVERT_HEAD rebase-merge rebase-apply; do [ ! -e "$G/$f" ] || { echo "Git is in the middle of a merge or rebase. Finish it first, or ask your agent to." >&2; exit 1; }; done
git symbolic-ref -q --short HEAD || echo
git symbolic-ref -q --short refs/remotes/origin/HEAD || echo
git rev-list --count HEAD --not --remotes=origin
git for-each-ref --format='%(refname:lstrip=2)' refs/heads | tr '\\n' ' '; echo
git status --porcelain=v1 -z --no-renames -uno
# Each new file by its name: a folder's name would hide a key in it.
git ls-files -z --others --exclude-standard ${INSTALLED} | sed -z 's/^/?? /'`);
    const [now, head, ahead, names, ...rest] = out.split("\n");
    const base = branch ?? (head.replace(/^origin\//, "") || now);
    const files = rest.join("\n").split("\0").filter(Boolean).map((line) => ({ path: line.slice(3), how: line.startsWith("??") ? "new" : line.slice(0, 2).includes("D") ? "deleted" : line[0] === "A" ? "new" : "changed" }));
    const taken = new Set(names.split(" ")), day = `gitshort-${new Date().toISOString().slice(0, 10)}`;
    let name = now && now !== base ? now : day;
    for (let i = 2; name !== now && taken.has(name); i++) name = `${day}-${i}`;
    return { base, files, ahead: Number(ahead), name };
  }

  /** Commits the ticked files on the branch, which becomes the one checked out. */
  const commit = (me, name, message, paths) => git(`git check-ref-format "refs/heads/$NAME" && [ "\${NAME#-}" = "$NAME" ] || { echo "\\"$NAME\\" cannot be a branch's name." >&2; exit 1; }
if [ "$(command git symbolic-ref -q --short HEAD)" != "$NAME" ]; then
  if git show-ref --verify -q "refs/heads/$NAME"; then echo "This machine already has another branch \\"$NAME\\". Choose a new name." >&2; exit 1; fi
  git switch -q -c "$NAME"
fi
[ -n "$ANY" ] || exit 0
git reset -q
git add -A --pathspec-from-file=- --pathspec-file-nul
git diff --cached --quiet || git commit -q --no-verify -m "$MESSAGE"`, {
    NAME: name, MESSAGE: message, ANY: paths.length ? "yes" : "", GIT_LITERAL_PATHSPECS: "1",
    GIT_AUTHOR_NAME: me.login, GIT_COMMITTER_NAME: me.login, GIT_AUTHOR_EMAIL: `${me.id}+${me.login}@users.noreply.github.com`, GIT_COMMITTER_EMAIL: `${me.id}+${me.login}@users.noreply.github.com`,
  }, paths.join("\0"));

  /** One push, as git's own HTTPS helper does it (git-send-pack --stateless-rpc), its two requests carried by this page. */
  async function push(to, name) {
    const road = `push?repo=${encodeURIComponent(to.repo)}`;
    const told = new Uint8Array(await (await call(road)).arrayBuffer());
    // The answer starts with the service's name and a flush; git wants what follows.
    const first = parseInt(new TextDecoder().decode(told.subarray(0, 4)), 16);
    const run = await vm.spawn("git", ["send-pack", "--stateless-rpc", "--thin", `https://github.com/${to.owner}/${to.repo}.git`, `refs/heads/${name}:refs/heads/${name}`], { pty: false, cwd: dir, env: { GIT_TERMINAL_PROMPT: "0" } });
    const said = new Response(run.stderr).text();
    const into = run.stdin.getWriter();
    await into.write(told.subarray(first + 4));
    const body = await request(run.stdout.getReader());
    let failed;
    if (body) {
      try { await into.write(new Uint8Array(await (await call(road, { method: "POST", headers: { "content-type": "application/octet-stream" }, body })).arrayBuffer())); }
      catch (error) { failed = error; }
    }
    await into.close().catch(() => {});
    const end = await run.ended, words = await said;
    note(`[publish] ${words.trim()}`);
    if (failed) throw failed;
    if (end.code === 0) return;
    if (/without `?workflow`? scope/i.test(words)) throw plain("These changes touch GitHub Actions workflows, which need one more permission from you.", { name: "Allow it on GitHub", run: () => signIn(true) });
    if (/fetch first|non-fast-forward/.test(words)) throw plain(`"${name}" on GitHub has changes that are not on this machine. Choose another branch name.`);
    const why = words.split("\n").filter((l) => /^remote: *\S|!|^error:|^fatal:/.test(l)).map((l) => l.replace(/^remote: */, "").trim()).slice(0, 6).join("\n");
    throw plain(`GitHub did not take the push.\n${why}`);
  }
  /** The request git wrote: its packets without their lengths, up to the flush; none when there is nothing to send. */
  async function request(reader) {
    let have = new Uint8Array(0);
    const parts = [];
    const fill = async (n) => {
      if (have.length >= n) return true;
      const got = [have]; let size = have.length;
      while (size < n) { const { done, value } = await reader.read(); if (done) return false; got.push(value); size += value.length; }
      have = new Uint8Array(size); let at = 0; for (const g of got) { have.set(g, at); at += g.length; }
      return true;
    };
    for (;;) {
      if (!(await fill(4))) return;
      const n = parseInt(new TextDecoder().decode(have.subarray(0, 4)), 16);
      if (n === 0) { void (async () => { while (!(await reader.read()).done); })().catch(() => {}); return parts.length ? new Blob(parts) : undefined; }
      if (!(await fill(n))) return;
      parts.push(have.slice(4, n)); have = have.subarray(n);
    }
  }

  /** So git here, and an agent, know where the branch went. */
  const remember = (to, name) => git(`R=origin
if [ -n "$FORK" ]; then R=gitshort; git remote set-url $R "$URL" 2>/dev/null || git remote add $R "$URL"; fi
git update-ref "refs/remotes/$R/$NAME" "refs/heads/$NAME"
git config "branch.$NAME.remote" $R; git config "branch.$NAME.merge" "refs/heads/$NAME"`, { NAME: name, FORK: to.fork ? "yes" : "", URL: `https://github.com/${to.owner}/${to.repo}.git` });

  // ---- the window's corner -----------------------------------------------------------------

  let me, busy = false, wants = false; // wants: GitHub was chosen, so the form follows the sign-in
  const button = el("button", { id: "pub-button", type: "button", textContent: "Publish" });
  const panel = el("div", { id: "pub", hidden: true });
  button.setAttribute("aria-expanded", "false"); button.setAttribute("aria-controls", "pub");
  panel.setAttribute("role", "dialog"); panel.setAttribute("aria-label", "Publish");
  const show = (...kids) => panel.replaceChildren(...kids.filter(Boolean));
  const title = (text) => el("h2", { textContent: text });
  const words = (text, cls = "") => el("p", { textContent: text, className: cls });
  const link = (text, href, cls = "") => el("a", { textContent: text, href, target: "_blank", rel: "noopener", className: cls });

  function signIn(workflow) {
    wants = true;
    // A window of its own: leaving this page would stop the VM.
    const w = window.open(`/_/github/login${workflow ? "?workflow" : ""}`, "_blank", "popup,width=620,height=760");
    show(title("Sign in with GitHub"), words(w ? "Finish in the GitHub window. This continues by itself." : "Your browser blocked the GitHub window. Allow pop-ups for this site, then try again."),
      el("div", { className: "acts" }, el("button", { type: "button", textContent: w ? "Open it again" : "Try again", onclick: () => signIn(workflow) })));
  }

  function menu() {
    wants = false;
    const mine = me?.login?.toLowerCase() === owner.toLowerCase();
    show(title("Publish"), el("button", { type: "button", className: "way", onclick: () => (me?.login ? void form() : signIn()) },
      el("b", { textContent: "Publish to GitHub" }),
      el("small", { textContent: me?.login ? `To a branch of ${mine ? "your repository" : "your fork"}, as ${me.login}` : "Sign in, and your changes go to your own fork" })));
  }

  async function form() {
    wants = false;
    show(title("Publish to GitHub"), words("Looking at your changes…"));
    let seen; try { seen = await look(); } catch (error) { return oops(error); }
    const { files, ahead, name, base } = seen, mine = me.login.toLowerCase() === owner.toLowerCase();
    const head = el("div", { className: "who" }, el("span", { textContent: `Signed in as ${me.login}` }), el("button", { type: "button", className: "quiet", textContent: "Sign out", onclick: async () => { await call("logout", { method: "POST" }).catch(() => {}); me = {}; menu(); } }));
    if (!files.length && !ahead) return show(title("Publish to GitHub"), words("There is nothing to publish yet. Change something first, or ask your agent to."), head);
    const branchBox = el("input", { value: name, required: true, spellcheck: false, autocomplete: "off", maxLength: 200 });
    const message = el("input", { value: `Update ${repo}`, required: true, maxLength: 500 });
    const ticks = files.map((f) => ({ f, box: el("input", { type: "checkbox", checked: usual(f) }) }));
    const list = el("div", { className: "files" }, ...ticks.map(({ f, box }) => el("label", { title: f.path }, box, el("span", { textContent: f.path }), el("small", { textContent: f.how }))));
    const count = el("span"), go = el("button", { textContent: "Publish" });
    const tally = () => { const n = ticks.filter((t) => t.box.checked).length; count.textContent = `Files (${n} of ${files.length})`; message.disabled = !n; go.disabled = !n && !ahead; };
    list.onchange = tally; tally();
    const f = el("form", {},
      el("label", {}, "Branch", branchBox),
      files.length ? el("label", {}, "What changed", message) : null,
      files.length ? el("div", { className: "group" }, count, list) : null,
      ahead ? words(`${ahead} ${ahead === 1 ? "commit" : "commits"} already made here ${ahead === 1 ? "goes" : "go"} too.`) : null,
      words(`Goes to ${mine ? `${owner}/${repo}` : `your fork of ${owner}/${repo}`}. Anyone who can see it there can see these files. Installed packages and caches stay here.`),
      el("div", { className: "acts" }, go));
    f.onsubmit = (event) => { event.preventDefault(); void send(branchBox.value.trim(), message.value.trim(), ticks.filter((t) => t.box.checked).map((t) => t.f.path), base); };
    show(title("Publish to GitHub"), head, f);
    branchBox.focus();
  }

  async function send(name, message, paths, base) {
    if (busy) return;
    busy = true; button.dataset.busy = "";
    const step = words("Finding your repository on GitHub…"); step.setAttribute("role", "status");
    show(title("Publishing…"), step);
    try {
      const to = await post("target", { owner, repo });
      step.textContent = "Saving your changes…";
      await commit(me, name, message, paths);
      step.textContent = `Sending them to ${to.owner}/${to.repo}…`;
      await push(to, name);
      await remember(to, name).catch((error) => note(`[publish] ${error.message}`));
      const at = name.split("/").map(encodeURIComponent).join("/"), from = base.split("/").map(encodeURIComponent).join("/");
      const compare = to.fork ? `https://github.com/${owner}/${repo}/compare/${from}...${to.owner}:${to.repo}:${at}?expand=1` : `https://github.com/${owner}/${repo}/compare/${from}...${at}?expand=1`;
      show(title("Published"), words(`Your changes are on the branch "${name}" of ${to.owner}/${to.repo}.`),
        el("div", { className: "acts" }, link("Open on GitHub", `https://github.com/${to.owner}/${to.repo}/tree/${at}`, "main"), name !== base || to.fork ? link("Propose them (pull request)", compare) : null));
      open(true);
    } catch (error) { oops(error); open(true); }
    finally { busy = false; delete button.dataset.busy; }
  }

  function oops(error) {
    note(`[publish] ${error.message}`);
    if (error.status === 401) me = {};
    const act = error.act ?? (error.status === 401 ? { name: "Sign in with GitHub", run: () => signIn() } : { name: "Back", run: () => (me?.login ? void form() : menu()) });
    const p = words(error.message, "wrong"); p.setAttribute("role", "alert");
    show(title("Not published"), p, el("div", { className: "acts" }, el("button", { type: "button", textContent: act.name, onclick: act.run })));
  }

  const who = async () => { me = await call("me").then((r) => r.json()).catch(() => me ?? {}); };
  function open(yes) { panel.hidden = !yes; button.setAttribute("aria-expanded", String(yes)); }
  button.onclick = async () => {
    if (!panel.hidden) return open(false);
    if (!busy) { await who(); menu(); }
    open(true);
    panel.querySelector("button")?.focus();
  };
  new BroadcastChannel("gitshort-github").onmessage = async () => { await who(); if (wants && me.login) void form(); };
  document.addEventListener("pointerdown", (event) => { if (!panel.hidden && !panel.contains(event.target) && event.target !== button) open(false); }, true);
  // The window's own shortcuts do not take what is typed here.
  for (const type of ["keydown", "keyup", "keypress"]) panel.addEventListener(type, (event) => { event.stopPropagation(); if (type === "keydown" && event.key === "Escape") { open(false); button.focus(); } });
  document.body.append(button, panel);
  document.documentElement.dataset.publish = "";
}

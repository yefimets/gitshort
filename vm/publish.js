// Publish, without its panel (ui/src/ide/corner.ts). Puts the Person's changes on a branch of their own GitHub repository:
// their fork, or the repository itself when it is theirs. Git in the VM writes the push, this
// page carries it, and the server adds the sign-in, so no key to GitHub is ever in the VM, next to the repository's code.
import { call, plain, post } from "/_/vm/github.js";

/** Files that are seldom meant for others; not ticked unless the Person does it. */
const PRIVATE = /(^|\/)(\.env(\.(?!example$|sample$|template$)[^/]*)?|\.npmrc|\.netrc|id_(rsa|ed25519|ecdsa)|credentials(\.json)?|[^/]*\.(pem|key|p12|pfx|sqlite3?|db|log))$/i;
const BUILT = /(^|\/)(target|dist|build)\//;
/** Installed packages and caches: thousands of files, never listed. */
const INSTALLED = ["node_modules", ".venv", "venv", "__pycache__", ".next", ".cache"].map((d) => `-x ${d}/`).join(" ");
const usual = ({ path, how }) => how !== "new" || !(PRIVATE.test(path) || BUILT.test(path));

/** The steps of publishing, which the panel asks for one after the other. */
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
[ ! -d .github/workflows ] && echo || echo yes
git symbolic-ref -q --short HEAD || echo
git symbolic-ref -q --short refs/remotes/origin/HEAD || echo
git rev-list --count HEAD --not --remotes=origin
git for-each-ref --format='%(refname:lstrip=2)' refs/heads | tr '\\n' ' '; echo
git status --porcelain=v1 -z --no-renames -uno
# Each new file by its name: a folder's name would hide a key in it.
git ls-files -z --others --exclude-standard ${INSTALLED} | sed -z 's/^/?? /'`);
    const [workflows, now, head, ahead, names, ...rest] = out.split("\n");
    const base = branch ?? (head.replace(/^origin\//, "") || now);
    const files = rest.join("\n").split("\0").filter(Boolean).map((line) => ({ path: line.slice(3), how: line.startsWith("??") ? "new" : line.slice(0, 2).includes("D") ? "deleted" : line[0] === "A" ? "new" : "changed" }));
    const taken = new Set(names.split(" ")), day = `gitshort-${new Date().toISOString().slice(0, 10)}`;
    let name = now && now !== base ? now : day;
    for (let i = 2; name !== now && taken.has(name); i++) name = `${day}-${i}`;
    return { base, files, ahead: Number(ahead), name, workflows: workflows === "yes" };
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
  async function push(to, name, from = `refs/heads/${name}`) {
    const road = `push?repo=${encodeURIComponent(to.repo)}`;
    const told = new Uint8Array(await (await call(road)).arrayBuffer());
    // The answer starts with the service's name and a flush; git wants what follows.
    const first = parseInt(new TextDecoder().decode(told.subarray(0, 4)), 16);
    const run = await vm.spawn("git", ["send-pack", "--stateless-rpc", "--thin", `https://github.com/${to.owner}/${to.repo}.git`, `${from}:refs/heads/${name}`], { pty: false, cwd: dir, env: { GIT_TERMINAL_PROMPT: "0" } });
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
    if (/without `?workflow`? scope/i.test(words)) throw plain("These changes touch GitHub Actions workflows, which need one more permission from you.", "workflow");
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

  /** What a private copy gets on the branch: the files as they were opened, as one commit, and the Person's commits after it. Not the
   * whole history: this clone does not have it, and a big one would not fit. Made again it is the same, so a later push goes on from it. */
  const copied = async (name, base) => (await git(`FROM=$(git config gitshort.private-base || git merge-base "refs/heads/$NAME" "refs/remotes/origin/$BASE")
git config gitshort.private-base "$FROM"
D=$(git log -1 --format=%cI "$FROM")
P=$(GIT_AUTHOR_NAME=GitShort GIT_AUTHOR_EMAIL=gitshort@users.noreply.github.com GIT_COMMITTER_NAME=GitShort GIT_COMMITTER_EMAIL=gitshort@users.noreply.github.com GIT_AUTHOR_DATE="$D" GIT_COMMITTER_DATE="$D" git commit-tree "$FROM^{tree}" -m "$SOURCE at $FROM")
for C in $(git rev-list --reverse --first-parent "$FROM..refs/heads/$NAME"); do
  export GIT_AUTHOR_NAME="$(git log -1 --format=%an $C)" GIT_AUTHOR_EMAIL="$(git log -1 --format=%ae $C)" GIT_AUTHOR_DATE="$(git log -1 --format=%aI $C)"
  export GIT_COMMITTER_NAME="$(git log -1 --format=%cn $C)" GIT_COMMITTER_EMAIL="$(git log -1 --format=%ce $C)" GIT_COMMITTER_DATE="$(git log -1 --format=%cI $C)"
  P=$(git log -1 --format=%B $C | git commit-tree "$C^{tree}" -p "$P")
done
echo "$P"`, { NAME: name, BASE: base, SOURCE: `${owner}/${repo}` })).trim();

  /** Whether the last push went to a private copy: the next one does too, unless the Person says otherwise. */
  const hidden = async () => (await git("git config --bool gitshort.private || true")).trim() === "true";

  /** So git here, and an agent, know where the branch went. */
  const remember = (to, name) => git(`R=origin
if [ -n "$FORK" ]; then R=gitshort; git remote set-url $R "$URL" 2>/dev/null || git remote add $R "$URL"; fi
git update-ref "refs/remotes/$R/$NAME" "refs/heads/$NAME"
git config "branch.$NAME.remote" $R; git config "branch.$NAME.merge" "refs/heads/$NAME"`, { NAME: name, FORK: to.fork ? "yes" : "", URL: `https://github.com/${to.owner}/${to.repo}.git` });

  return {
    /** What there is to publish; `on` is what is ticked at first. */
    look: async () => { const seen = await look(); return { ...seen, private: await hidden(), files: seen.files.map((f) => ({ ...f, on: usual(f) })) }; },
    hidden,
    target: (secret, workflows) => post("target", { owner, repo, private: secret, workflows }),
    commit,
    async push(to, name, base) {
      if (to.private) {
        await push(to, name, await copied(name, base));
        await git("git config gitshort.private true");
        return;
      }
      await push(to, name);
      await git("git config gitshort.private false");
      await remember(to, name).catch((error) => note(`[publish] ${error.message}`));
    },
  };
}

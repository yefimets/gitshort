const $ = (id) => document.getElementById(id);
const config = JSON.parse($("config").textContent);
const form = $("open"), input = $("repo"), wrong = $("wrong"), note = $("note"), button = form.querySelector("button");

/** owner/repo, and a branch, of whatever was pasted: a link, an ssh address or the name alone. */
function pathOf(typed) {
  const bare = typed.trim().replace(/^git\+/, "").replace(/^(https?|ssh|git):\/+/, "").replace(/^git@/, "").replace(/^(www\.)?(github|gitshort)\.com[/:]/, "").replace(/^\/+/, "").replace(/[?#].*$/, "");
  const m = /^([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([\w.-]{1,100}?)(?:\.git)?(?:\/(.*))?$/.exec(bare);
  if (!m) return;
  const branch = /^tree\/([\w][\w./+-]*?)\/?$/.exec(m[3] ?? "")?.[1];
  return `/${m[1]}/${m[2]}${branch ? `/tree/${branch}` : ""}`;
}
const say = (words) => { wrong.textContent = words; wrong.hidden = !words; input.setAttribute("aria-invalid", words ? "true" : "false"); };
const tell = (words) => { note.textContent = words; note.hidden = false; };

const moved = new URLSearchParams(location.search).get("moved");
if (moved) { tell(`${moved.slice(0, 120)} is open in your other tab now.`); history.replaceState(null, "", "/"); }
else if (config.lost) tell("That address is not a GitHub repository. It should look like gitshort.com/owner/repo.");
if (config.wants) { input.value = config.wants.slice(1); tell(`Enter the access code to open ${config.wants.slice(1)}.`); }
if (config.code) { $("code-row").hidden = false; if (config.wants) $("code").focus(); }

const missing = !window.crossOriginIsolated || typeof WebAssembly !== "object" || typeof WebAssembly.Suspending !== "function";
if (/Mobi|Android|iPhone|iPad/.test(navigator.userAgent)) tell("GitShort needs a computer: the Linux machine it starts is too big for a phone.");
else if (missing) tell("This browser cannot run the Linux machine. Use a current Chrome or Edge.");

try {
  const seen = JSON.parse(localStorage.getItem("repos") ?? "[]").filter((name) => typeof name === "string" && pathOf(name));
  if (seen.length) {
    $("recent").querySelector("ul").append(...seen.map((name) => { const li = document.createElement("li"), a = document.createElement("a"); a.href = `/${name}`; a.textContent = name; li.append(a); return li; }));
    $("recent").hidden = false;
  }
} catch {}

input.addEventListener("input", () => say(""));
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const path = pathOf(input.value);
  if (!path) { say(input.value.trim() ? "That is not a GitHub repository. Paste a link like github.com/owner/repository." : "Paste a link to a GitHub repository first."); input.focus(); return; }
  button.disabled = true;
  try {
    if (config.code) {
      const res = await fetch("/_/code", { method: "POST", body: $("code").value });
      if (!res.ok) { say(res.status === 429 ? "Too many tries. Wait an hour, then try again." : "That access code is not right."); $("code").focus(); return; }
    }
    const [, owner, repo] = path.split("/");
    // Only a plain "no" stops it: GitHub answers a few of these an hour for each address.
    const res = await fetch(`https://api.github.com/repos/${owner}/${repo}`, { signal: AbortSignal.timeout(5000) }).catch(() => undefined);
    if (res?.status === 404) { say(`GitHub has no public repository ${owner}/${repo}. Private ones do not open here yet.`); input.focus(); return; }
    location.href = path;
  } finally { button.disabled = false; }
});

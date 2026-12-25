// Boots Linux (unkernel) in this tab, runs Banda's Rust engine in it, clones the
// repository this address names, and opens Banda's own React page on it. The page's
// socket (/ws) and its files (/b, /p, /u) go into the VM; nothing of it runs elsewhere.
import { checkSupport, createKernel } from "/_/unkernel/web.mjs";
import { websocketOver } from "/_/vm/ws.js";
import { get, post } from "/_/vm/github.js";
import { httpOver } from "/_/vm/http.js";
import { localApps } from "/_/vm/local.js";
import { publishing } from "/_/vm/publish.js";
import { sharing } from "/_/vm/share.js";
import { boot as drawBoot, corner } from "/_/ui/ide/main.js";

const $ = (id) => document.getElementById(id);
const { owner, repo, branch, publish, files, apps, page: PAGE, wisp, share } = JSON.parse($("gitshort").textContent);
const NAME = `${owner}/${repo}`;
const urlOf = (name) => `/_/files/${files[name]}/${name}`;
const params = new URLSearchParams(location.search);
const TRACE = params.has("trace"); // ?trace: the socket's frames in bandaVM.log
const t0 = performance.now();
const log = [];
const H = (globalThis.bandaVM = { vm: null, door: 0, log, marks: {} });

// The loading screen (ui/src/ide/boot.ts), and what the button beside a failure does.
let act;
const screen = drawBoot(() => act?.());
let filled = 0;
/** The bar's share, sent on only as it changes by a percent. */
function fill(share) {
  const now = Math.round(share * 100) / 100;
  if (now !== filled) screen.say({ share: filled = now });
}
function say(text, share) {
  screen.say({ text });
  if (share !== undefined) fill(share);
  note(`[host] ${text}`);
}
function note(line) {
  log.push(`${((performance.now() - t0) / 1000).toFixed(1)}s ${line}`);
  if (log.length > 3000) log.splice(0, 500);
}
const mark = (name) => { H.marks[name] = Math.round(performance.now() - t0); note(`[mark] ${name}`); };
function fail(error) {
  console.error(error);
  act = error?.act?.run;
  screen.say({ open: true, failed: { message: error?.message ?? String(error), log: error?.plain ? "" : log.slice(-12).join("\n"), act: error?.act?.name ?? "" } });
}
/** An error said in the Person's words, with no log under it. */
const plain = (message, act) => Object.assign(new Error(message), { plain: true, act });

/** What still goes on behind the open window, said in a corner. */
const doing = new Map();
async function behind(name, work) {
  const draw = () => screen.say({ chip: doing.size && H.marks.window ? `Installing ${[...doing.keys()].join(", ")}…` : "" });
  behind.draw = draw;
  doing.set(name, true); draw();
  try { return await work; }
  catch (error) { note(`[host] ${name} did not install: ${error.message}`); }
  finally { doing.delete(name); draw(); }
}

/** Runs `script` in the VM and answers its output; throws when it fails. */
async function sh(script, opts = {}) {
  const r = await H.vm.exec("bash", ["-c", script], { timeout: 600_000, ...opts });
  if (r.exitCode !== 0) throw new Error(`${script.split("\n")[0].slice(0, 80)}: ${String(r.stderr).trim().slice(-400) || `exit ${r.exitCode}`}`);
  return String(r.stdout).trim();
}

// ---- the VM --------------------------------------------------------------------

async function boot() {
  const ok = await checkSupport();
  if (!ok.ok) throw new Error(ok.problems.join("\n"));
  say("Starting Linux…", 0.05);
  const cpus = Number(params.get("cpus")) || Math.min(4, Math.max(2, Math.floor((navigator.hardwareConcurrency || 4) / 2)));
  H.vm = await createKernel({
    worker: true,
    cpus,
    memoryMiB: Number(params.get("mem")) || ((navigator.deviceMemory ?? 8) >= 8 ? 4096 : 2048),
    distro: urlOf("debian.erofs"),
    disks: [{ kind: "data", template: "bundled", backend: "opfs", size: 16 * 1024 ** 3 }],
    net: {
      kind: "net",
      backend: {
        kind: "wisp",
        servers: `${location.origin.replace("http", "ws")}${wisp}`,
        routes: { "deb.debian.org": "https://mirror.unkernel.dev/deb", "mirror.unkernel.dev": "https://mirror.unkernel.dev" },
      },
    },
    log: note,
  });
  H.vm.onOutput?.((b) => note(new TextDecoder().decode(b).trimEnd()));
  H.vm.exited.then((end) => fail(new Error(`The VM stopped (${end.kind}). Reload to start it again.`)), fail);
  await sh("true");
  mark("linux");
}

/** Puts a bundle of /_/files in place; `from` and `to` are its share of the bar, none behind the window. */
async function unpack(name, into, from, to) {
  const res = await fetch(urlOf(name));
  if (!res.ok) throw new Error(`${name} did not download: ${res.status}`);
  const size = Number(res.headers.get("content-length"));
  const tar = await H.vm.spawn("sh", ["-c", into], { pty: false, user: "root" });
  tar.stdout.cancel();
  const said = new Response(tar.stderr).text();
  let sent = 0;
  await res.body.pipeThrough(new TransformStream({
    transform(chunk, out) {
      sent += chunk.length;
      if (to) fill(from + (sent / size) * (to - from));
      out.enqueue(chunk);
    },
  })).pipeTo(tar.stdin);
  const end = await tar.ended;
  if (end.code !== 0) throw new Error(`${name} did not unpack: ${await said}`);
}

/** What each bundle in the VM was made from: a new build replaces an old one. */
const has = async (file, name) => (await sh(`cat ${file} 2>/dev/null || true`)) === files[name];

/** The tools Agents use: git, curl, and the libraries headless Chromium loads. */
async function tools() {
  if (await has("/opt/.banda-tools", "tools.tar.zst")) return;
  say("Setting up Linux (first time only)…", 0.1);
  await unpack("tools.tar.zst", `zstd -dc | tar -xpf - -C / && ldconfig && echo ${files["tools.tar.zst"]} > /opt/.banda-tools`, 0.1, 0.4);
  mark("tools");
}

async function install() {
  if (await has("/opt/banda/.build", "banda-engine.tar.zst")) return;
  say("Installing Banda (first time only)…", 0.4);
  await unpack("banda-engine.tar.zst", `rm -rf /opt/banda.new && mkdir -p /opt/banda.new && zstd -dc | tar -xf - -C /opt/banda.new --strip-components=1 && rm -rf /opt/banda && mv /opt/banda.new /opt/banda && chmod -R a+rX /opt/banda && ln -sf /opt/banda/banda /usr/local/bin/banda && echo ${files["banda-engine.tar.zst"]} > /opt/banda/.build`, 0.4, 0.7);
  mark("installed");
}

/** The Chromium this engine pins, which it would fetch itself. */
async function chromium() {
  if (await has("/opt/.banda-chromium", "chromium.tar.zst")) return;
  await unpack("chromium.tar.zst", `D=/home/user/.local/share/banda-local; install -d -o user -g user /home/user/.local /home/user/.local/share $D && rm -rf $D/browser $D/new && mkdir $D/new && zstd -dc | tar -xpf - -C $D/new && mv $D/new/browser $D/browser && rmdir $D/new && chown -R user:user $D/browser && echo ${files["chromium.tar.zst"]} > /opt/.banda-chromium`);
  mark("chromium");
}

// ---- the repository ------------------------------------------------------------------------

/** What GitHub says of the repository, asked by this browser; none where it does not answer, or the repository is not public:
 * then it opens still where it was cloned before, and clone() says so where it was not. */
async function about() {
  const res = await fetch(`https://api.github.com/repos/${NAME}`, { signal: AbortSignal.timeout(8000) }).catch(() => undefined);
  return res?.ok ? await res.json() : undefined;
}
const GONE = `GitHub has no public repository ${NAME}. Check the name; private repositories do not open here yet.`;

/** Clones it once; from then on the folder is the Person's, with their changes. Answers its folder. */
async function clone() {
  const dir = `/home/user/code/${owner.toLowerCase()}/${repo.toLowerCase()}`;
  const env = { DIR: dir, URL: `https://github.com/${NAME}.git`, BRANCH: branch ?? "", GIT_TERMINAL_PROMPT: "0" };
  if (await sh('[ -e "$DIR/.git" ] && echo yes || true', { env })) return dir;
  const run = await H.vm.spawn("bash", ["-c", `rm -rf "$DIR.new"; mkdir -p "$(dirname "$DIR")"
git clone --progress --filter=blob:none \${BRANCH:+--branch "$BRANCH"} -- "$URL" "$DIR.new" && mv "$DIR.new" "$DIR"`], { pty: false, env });
  run.stdout.cancel();
  let said = "";
  for await (const part of run.stderr.pipeThrough(new TextDecoderStream())) {
    said = (said + part).slice(-2000);
    const at = /(Receiving objects|Resolving deltas|Updating files): +(\d+)%/g;
    let m, last; while ((m = at.exec(part))) last = m;
    if (last) H.cloning = `Cloning ${NAME}: ${last[1].toLowerCase()} ${last[2]}%`;
    if (last && H.waiting) say(H.cloning);
  }
  const end = await run.ended;
  if (end.code !== 0) {
    if (/could not read Username|not found/i.test(said)) throw plain(GONE);
    if (/Remote branch .* not found/i.test(said)) throw plain(`${NAME} has no branch "${branch}".`);
    throw new Error(`Git could not clone ${NAME}: ${said.trim().split("\n").at(-1)}`);
  }
  mark("cloned");
  return dir;
}

/** The words waiting in Claude's composer as a repository first opens: the Person reads and sends them. */
const ASK = `Set up this app and run it.

Read the README and the project's files, install what it needs, and start it in the background so it keeps running and reloads as files change. Then open it in Banda's browser so I can see it, and tell me in a few lines what you did and how to start it again.

About this machine: it is a small Debian 13 (arm64) VM inside my browser tab. You have sudo without a password. There is no Docker, only ports 80 and 443 reach the internet, and memory is limited, so start only what the app needs. If it needs a database, a key or a service that cannot run here, use the simplest local stand-in and tell me.`;

const STATE = "$HOME/.local/state/banda-local";

/** Runs the engine, and again whenever it ends; resolves once it answers. */
async function engine() {
  say("Starting Banda's engine…", 0.7);
  await sh(`C=$HOME/.config/banda-local; mkdir -p $C
[ -e $C/harnesses.toml ] || printf '[[harness]]\\nid = "claude"\\n\\n[[harness]]\\nid = "codex"\\n' > $C/harnesses.toml`);
  let first;
  const ready = new Promise((done) => { first = done; });
  void (async () => {
    for (let wait = 250; ; wait = Math.min(wait * 2, 10_000)) {
      const began = performance.now();
      await sh(`rm -f ${STATE}/engine.json`);
      // Without /usr/lib/kw/bin: its `claude` there downloads Claude Code when first
      // run, and the engine asks each Harness its version, so it would wait on that.
      const run = await H.vm.spawn("bash", ["-c", `cd "$HOME"; export PATH="$HOME/.local/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"; exec /opt/banda/banda serve`], { pty: false });
      for (const out of [run.stdout, run.stderr]) void out.pipeThrough(new TextDecoderStream()).pipeTo(new WritableStream({ write: (s) => note(s.trimEnd().replace(/\x1b\[[0-9;]*m/g, "")) })).catch(() => {});
      let over = false;
      run.ended.then(() => { over = true; });
      while (!over) {
        const door = Number(await sh(`banda status 2>/dev/null | grep -o '"door":[0-9]*' | cut -d: -f2 || true`).catch(() => 0));
        if (door) { H.door = door; first(); break; }
        await new Promise((r) => setTimeout(r, 100));
      }
      const end = await run.ended;
      H.door = 0;
      note(`[host] the engine ended: ${JSON.stringify(end)}`);
      if (performance.now() - began > 60_000) wait = 125;
      await new Promise((r) => setTimeout(r, wait));
    }
  })().catch(fail);
  await ready;
  mark("engine");
}

// ---- this browser, as a device of the engine ---------------------------------------

/** Pairs this page with the engine by its own key, which WebCrypto keeps (Banda's
 * client/web/src/boot/browser.ts keeps the same two records). The VM is this tab's,
 * so its console, this script, is who lets the page in. */
async function pair() {
  const opening = indexedDB.open("banda", 1);
  opening.onupgradeneeded = () => opening.result.createObjectStore("device");
  const done = (r) => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
  const db = await done(opening);
  const store = (mode) => db.transaction("device", mode).objectStore("device");
  let key = await done(store("readonly").get("key"));
  if (!key) {
    key = await crypto.subtle.generateKey("Ed25519", false, ["sign", "verify"]);
    await done(store("readwrite").put(key, "key"));
  }
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", key.publicKey));
  const id = btoa(String.fromCharCode(...raw)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
  const added = JSON.parse(await sh(`banda devices add --key="${id}" --name "This browser" --kind browser --origin "${location.origin}"`));
  const listed = JSON.parse(await sh("banda devices list"));
  H.paired = { added, listed };
  const device = added.ok.id ?? added.ok.device?.id ?? added.ok.device;
  const hostKey = listed.ok.host_key;
  if (!device || !hostKey) throw new Error("The engine did not pair this page.");
  await done(store("readwrite").put({ device, hostKey }, "door"));
  db.close();
  mark("paired");
}

// ---- the page's roads into the VM ----------------------------------------------------

const Native = globalThis.WebSocket;
/** A WebSocket to this page's own /ws opens in the VM, at the engine's door. */
class VMWebSocket extends EventTarget {
  static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3;
  CONNECTING = 0; OPEN = 1; CLOSING = 2; CLOSED = 3;
  readyState = 0; bufferedAmount = 0; protocol = ""; extensions = ""; binaryType = "blob";
  #ws; #abort = new AbortController();
  constructor(url, protocols) {
    const at = new URL(url, location.href);
    at.protocol = at.protocol.replace("http", "ws");
    if (at.host !== location.host || at.pathname !== "/ws") return protocols === undefined ? new Native(url) : new Native(url, protocols);
    super();
    this.url = at.href;
    for (const type of ["open", "message", "error", "close"]) this.addEventListener(type, (e) => this[`on${type}`]?.(e));
    void this.#open(protocols);
  }
  onopen = null; onmessage = null; onerror = null; onclose = null;
  async #open(protocols) {
    try {
      if (!H.door) throw new Error("the engine is not running");
      this.#ws = await websocketOver((port, o) => H.vm.connect(port, o), `ws://127.0.0.1:${H.door}/ws`, { protocols, signal: this.#abort.signal, headers: { Origin: location.origin } });
    } catch (error) {
      note(`[ws] ${error.message}`);
      return this.#end({ code: 1006, reason: "", wasClean: false }, true);
    }
    this.protocol = this.#ws.protocol;
    this.readyState = 1;
    this.dispatchEvent(new Event("open"));
    const reader = this.#ws.messages.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (TRACE) note(`[ws<] ${typeof value === "string" ? value.slice(0, 260) : `${value.length} bytes`}`);
      const data = typeof value === "string" ? value : this.binaryType === "blob" ? new Blob([value]) : value.slice().buffer;
      this.dispatchEvent(new MessageEvent("message", { data, origin: location.origin }));
    }
    this.#end(await this.#ws.closed);
  }
  #end(how, failed) {
    if (this.readyState === 3) return;
    this.readyState = 3;
    if (failed) this.dispatchEvent(new Event("error"));
    this.dispatchEvent(new CloseEvent("close", how));
  }
  send(data) {
    if (this.readyState === 0) throw new DOMException("Still in CONNECTING state.", "InvalidStateError");
    if (this.readyState !== 1) return;
    if (data instanceof ArrayBuffer) data = new Uint8Array(data);
    else if (ArrayBuffer.isView(data)) data = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    const n = data.length;
    if (TRACE) note(`[ws>] ${typeof data === "string" ? data.slice(0, 260) : `${n} bytes`}`);
    this.bufferedAmount += n;
    void this.#ws.send(data).finally(() => { this.bufferedAmount -= n; });
  }
  close(code, reason) {
    if (this.readyState >= 2) return;
    if (this.readyState === 0) { this.#abort.abort(); return this.#end({ code: 1006, reason: "", wasClean: false }, true); }
    this.readyState = 2;
    this.#ws.close(code, reason);
  }
}

/** Answers a service worker: /sw.js for a file of the engine's, and an app's (vm/local.js) for `app`, its port. */
async function answer({ method, path, headers, body }, port, app) {
  port.postMessage({ mine: true });
  const stop = new AbortController();
  let credit = 8, wake;
  port.onmessage = ({ data }) => { if (data === "more") credit++; else stop.abort(); wake?.(); };
  try {
    if (!app && !H.door) throw new Error("Banda's engine is not running.");
    const head = new Headers(headers);
    head.set("accept-encoding", "identity");
    const res = app ? await httpOver((p, o) => H.vm.connect(p, o), app.port, { method, path, headers, body, signal: stop.signal }) : await H.vm.fetch(`http://localhost:${H.door}${path}`, { method, headers: head, body, redirect: "manual", signal: stop.signal });
    port.postMessage({ status: res.status, headers: app ? app.head([...res.headers]) : [...res.headers] });
    const reader = res.body?.getReader();
    while (reader) {
      while (credit <= 0 && !stop.signal.aborted) await new Promise((r) => { wake = r; });
      const { done, value } = await reader.read();
      if (done) break;
      credit--;
      port.postMessage({ chunk: value });
    }
    port.postMessage({ end: true });
  } catch (error) {
    if (app) note(`[app] ${method} ${path}: ${error.message}`);
    if (!stop.signal.aborted) port.postMessage({ error: app ? app.failed() : error.message });
  }
}

const known = new Map(); // port -> what answered there, while it is open
/** The apps that run in the VM now: ports that answer as a web server, but those of the engine, its browser, the agents and debuggers. */
async function running() {
  // By the program that has the port, not by who started it: an app an agent started is an app.
  const open = await sh(`OURS=" $(for E in /proc/[0-9]*/exe; do case "$(readlink "$E")" in /opt/banda/banda*|*/claude*|*/codex*|*chrom*|*headless*) ls -l "\${E%exe}fd" 2>/dev/null | grep -o 'socket:\\[[0-9]*' | cut -d[ -f2;; esac; done | tr '\\n' ' ')"
cat /proc/net/tcp /proc/net/tcp6 2>/dev/null | awk -v ours="$OURS" '$4 == "0A" && !index(ours, " " $10 " ") { sub(/.*:/, "", $2); print $2 }' | sort -u`);
  const ports = open.split("\n").filter(Boolean).map((hex) => parseInt(hex, 16)).filter((port) => port !== H.door);
  for (const port of known.keys()) if (!ports.includes(port)) known.delete(port);
  const ask = async (port, path) => {
    const res = await httpOver((p, o) => H.vm.connect(p, o), port, { method: "GET", path, headers: [["accept", "text/html,*/*"], ["accept-encoding", "identity"]], signal: AbortSignal.timeout(4000) });
    let text = "";
    const reader = res.body?.pipeThrough(new TextDecoderStream()).getReader();
    while (reader && text.length < 65536) { const { done, value } = await reader.read(); if (done) break; text += value; }
    void reader?.cancel().catch(() => {});
    return { text, html: /html/i.test(res.headers.find(([name]) => name === "content-type")?.[1] ?? "") };
  };
  await Promise.all(ports.filter((port) => !known.has(port)).map(async (port) => {
    try {
      if (/"(Browser|webSocketDebuggerUrl)"/.test((await ask(port, "/json/version")).text)) return void known.set(port, undefined);
      const { text, html } = await ask(port, "/");
      const title = html && /<title[^>]*>([^<]*)/i.exec(text)?.[1];
      known.set(port, { port, html, title: (title && new DOMParser().parseFromString(title, "text/html").body.textContent.trim().slice(0, 80)) || "" });
    } catch {}
  }));
  // Pages first: another port is often the server behind one.
  return [...known.values()].filter(Boolean).sort((a, b) => b.html - a.html || a.port - b.port).map(({ port, title }) => ({ port, title }));
}

async function roads() {
  globalThis.WebSocket = VMWebSocket;
  navigator.serviceWorker.addEventListener("message", ({ data, ports }) => { if (data?.bandaFetch && H.vm) void answer(data.bandaFetch, ports[0]); });
  navigator.serviceWorker.startMessages();
  await navigator.serviceWorker.register("/sw.js");
  await navigator.serviceWorker.ready;
  if (!navigator.serviceWorker.controller) await new Promise((r) => { navigator.serviceWorker.addEventListener("controllerchange", r, { once: true }); setTimeout(r, 3000); });
}

/** Loads the internal browser's driver behind the open window: its first load takes
 * Node ~20 s in the VM, and it stays loaded from then on. */
async function warm() {
  await new Promise((r) => setTimeout(r, 1500));
  await sh(`P=$(banda call projects.listed | grep -o '"id":"[^"]*' | head -1 | cut -d'"' -f4); [ -n "$P" ] || exit 0
T=$(banda call browser.open --project $P | grep -o 'Opened tab [0-9]*' | grep -o '[0-9]*$') && banda call browser.close --project $P --params "{\\"tab\\":$T}"`);
  mark("browser");
}

/** Installs an Agent's CLI where it is missing, with its vendor's own installer, as
 * Banda's setup does (platform/harnesses/engine/src/kinds.rs); signing in is the Person's.
 * One that is there is brought up to date with `update`, if given: Banda's models are the
 * CLI's own, so an old one lacks the new. When that fails, the old one goes on. */
async function agent(program, line, update) {
  if (await sh(`[ -x ~/.local/bin/${program} ] && echo yes || true`)) {
    if (!update) return;
    const version = () => sh(`~/.local/bin/${program} --version`);
    const before = await version();
    await sh(`${update} </dev/null`);
    const now = await version();
    note(`[host] ${program}: ${before === now ? now : `${before} -> ${now}`}`);
    if (before !== now) await sh(`banda call harnesses.setup --params '{"harness":"${program}"}' >/dev/null 2>&1 || true`);
    return;
  }
  for (let i = 0; ; i++) {
    try { await sh(`set -o pipefail; ${line} && [ -x ~/.local/bin/${program} ]`); break; }
    catch (error) { if (i === 2) throw error; note(`[host] ${program}: ${error.message}`); await new Promise((r) => setTimeout(r, 3000)); }
  }
  mark(program);
  await sh(`banda call harnesses.setup --params '{"harness":"${program}"}' >/dev/null 2>&1 || true`); // the window's panel sees it
}

// ---- start -----------------------------------------------------------------------------

const room = new BroadcastChannel("gitshort");
screen.say({ name: NAME });
requestAnimationFrame(() => requestAnimationFrame(() => $("gs-wait").remove()));

async function start() {
  void navigator.storage?.persist?.();
  // Another tab that wants the VM gets it: what is written is on the disk first.
  room.onmessage = async ({ data }) => {
    if (data !== "take") return;
    await Promise.race([H.vm?.exec("sync").catch(() => {}), new Promise((r) => setTimeout(r, 3000))]);
    location.replace(`/?moved=${encodeURIComponent(NAME)}`);
  };
  const known = about().then((it) => {
    if (it?.description) screen.say({ about: it.description.slice(0, 140) });
  });
  known.catch(() => {});
  await Promise.all([boot(), roads()]);
  await tools();
  const cloning = clone();
  cloning.catch(() => {});
  await install();
  H.browser = behind("the browser", chromium());
  void behind("Claude Code", agent("claude", "curl -fsSL https://claude.ai/install.sh | bash", "~/.local/bin/claude update"))
    .then(() => behind("Codex", agent("codex", "curl -fsSL https://chatgpt.com/codex/install.sh | sh")));
  await engine();
  H.waiting = true;
  say(H.cloning ?? `Cloning ${NAME}…`, 0.8);
  const [dir] = await Promise.all([cloning, pair(), known]);
  const added = JSON.parse(await sh('banda project add --name "$NAME" "$DIR"', { env: { DIR: dir, NAME: repo } })).ok;
  const project = added.id ?? added.project?.id ?? added.project;
  say("Opening Banda…", 0.95);
  try { const seen = JSON.parse(localStorage.getItem("repos") ?? "[]").filter((r) => r !== NAME); localStorage.setItem("repos", JSON.stringify([NAME, ...seen].slice(0, 12))); } catch {}
  // Banda's browser pane shows localhost with it (patches/banda.patch).
  if (apps.length) H.show = localApps({ vm: H.vm, origins: apps, answer, closed: (port) => port === H.door, note });
  await import(PAGE);
  await new Promise((done) => {
    const drawn = new MutationObserver(() => { if ($("root").childElementCount) { drawn.disconnect(); done(); } });
    drawn.observe($("root"), { childList: true });
  });
  screen.say({ open: false });
  mark("window");
  const preview = share && { ...sharing({ road: share, connect: (p, o) => H.vm.connect(p, o), note }), running };
  if (publish) corner({ owner, repo, note, get, post, preview, publishing: publishing({ vm: H.vm, dir, owner, repo, branch, note }) });
  behind.draw?.();
  await show(project);
  await H.browser;
  warm().catch((error) => note(`[host] the browser did not warm up: ${error.message}`));
}

/** Brings the repository to the front: with the setup words the first time, as a New Task when another was open last. */
async function show(project) {
  for (let i = 0; !H.act && i < 100; i++) await new Promise((r) => setTimeout(r, 100));
  const how = await sh(`S=~/.local/state/gitshort; mkdir -p $S; LAST=$(cat $S/last 2>/dev/null); echo "$P" > $S/last
if [ ! -e "$S/$P" ]; then touch "$S/$P"; echo first; elif [ "$LAST" != "$P" ]; then echo other; fi`, { env: { P: project } });
  // The window settles on the workspace it starts with first; what opens before that opens behind it.
  for (let i = 0; !document.querySelector('[aria-label="New Pane"]') && i < 100; i++) await new Promise((r) => setTimeout(r, 100));
  await new Promise((r) => setTimeout(r, 1200));
  if (how === "first") H.act("agents.task.draft", { project, text: ASK });
  else if (how === "other") H.act("task.new", { project });
}

const locked = async (lock) => {
  if (!lock) {
    throw plain("GitShort is open in another tab, and one tab at a time runs its Linux.", {
      name: "Use it here",
      run: () => {
        room.postMessage("take");
        screen.say({ failed: null }); say("Waiting for the other tab…");
        navigator.locks.request("banda-vm", locked).catch(fail);
      },
    });
  }
  await start();
  await new Promise(() => {}); // the lock is this tab's while it is open
};
navigator.locks.request("banda-vm", { ifAvailable: true }, locked).catch(fail);

// GitShort: gitshort.com/<owner>/<repo> opens a GitHub repository in Banda, on a Linux VM in the visitor's own tab.
// This server hands out files and carries the VMs' internet; no repository, login or code of a visitor is kept on it. What a visitor publishes to GitHub passes through (github.mjs).
import http from "node:http"; import { createReadStream, readdirSync, readFileSync, statSync } from "node:fs"; import path from "node:path";
import { isIPv6 } from "node:net";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { server as wisp, logging } from "@mercuryworkshop/wisp-js/server";
import { github } from "./github.mjs";
import { shares } from "./share.mjs";

const here = import.meta.dirname, env = process.env;
const PORT = Number(env.PORT ?? 8767), LISTEN = env.LISTEN ?? "127.0.0.1";
const ORIGIN = env.PUBLIC_ORIGIN ?? `http://127.0.0.1:${PORT}`; // Banda takes 127.0.0.1 as a local address, not "localhost"
const HOST = new URL(ORIGIN).host, SECURE = ORIGIN.startsWith("https:");
// Where the apps that visitors run show: origins of their own, so an app is never on this one. Each needs its name in DNS and in the proxy.
const APPS = (env.APP_ORIGINS ?? (SECURE ? "" : [1, 2, 3, 4].map((n) => `http://app${n}.localhost:${PORT}`).join(" "))).split(/[ ,]+/).filter(Boolean).map((o) => new URL(o).origin);
const CODE = env.ACCESS_CODE || ""; // when set, the IDE opens only with it
const SECRET = env.SECRET || randomBytes(32).toString("hex");
// Publishing to GitHub is there when an OAuth app of GitHub's is (README.md).
const publish = env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET && github({ id: env.GITHUB_CLIENT_ID, secret: env.GITHUB_CLIENT_SECRET, origin: ORIGIN, seal: SECRET, web: env.GITHUB_WEB, api: env.GITHUB_API, page: (r, status, words, more) => page(r, status, SIGNED.replace("%WORDS%", () => escape(words)), more) });
// Live previews are at random names under this domain: they need a wildcard in DNS and in the proxy, so a server says when it has them.
const SHARE = env.SHARE_DOMAIN ?? (SECURE ? "" : `localhost:${PORT}`);
const share = SHARE && shares({ domain: SHARE, secure: SECURE, secret: SECRET });
const GB = 1024 ** 3;
const LIMIT = { sockets: Number(env.MAX_SOCKETS ?? 4), day: Number(env.GB_PER_DAY ?? 20) * GB, all: Number(env.GB_PER_DAY_ALL ?? 1000) * GB };

// ---- what is served ---------------------------------------------------------------

// No GitHub owner can be named "_", so these never hide a repository.
const ROOTS = [["/_/unkernel/", "node_modules/unkernel/dist"], ["/_/vm/", "vm"], ["/_/web/", "web"], ["/_/site/", "site"], ["/_/ui/", "ui/dist"], ["/_/patches/", "patches"]];
// Cloudflare lets browsers keep scripts for hours, whatever this server says, and a new page with an old script breaks.
// So all scripts and styles but Banda's, whose names have a hash, are asked for by the version of them all.
const V = createHash("sha256");
for (const dir of ["node_modules/unkernel/dist", "vm", "site", "ui/dist", "app"])
  for (const one of readdirSync(path.join(here, dir), { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.join(e.parentPath, e.name)).sort())
    V.update(path.relative(here, one)).update("\0").update(readFileSync(one));
const VERSION = V.update(readFileSync(path.join(here, "web/banda-sw.js"))).digest("hex").slice(0, 16);
const versioned = (text) => text
  .replace(/\/_\/(?=(?:unkernel|vm|site|ui)\/|web\/banda-sw\.js)/g, `/_/v/${VERSION}/`)
  .replace(/\/__gitshort\/(?:shell|page)\.js/g, `$&?v=${VERSION}`);
const read = (f) => readFileSync(path.join(here, f), "utf8");
const FILES = {};
for (const name of ["debian.erofs", "tools.tar.zst", "chromium.tar.zst", "banda-engine.tar.zst"])
  FILES[name] = createHash("sha256").update(readFileSync(path.join(here, "files", name))).digest("hex").slice(0, 16);
const json = (v) => JSON.stringify(v).replaceAll("<", "\\u003c");
const escape = (s) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

// Banda's built page; its entry module waits for the VM (vm/host.js imports it).
let entry;
const IDE = versioned(read("web/index.html")
  .replace(/<script type="module" crossorigin src="\.([^"]+)"><\/script>/, (_, src) => { entry = `/_/web${src}`; return `<link rel="modulepreload" href="${entry}">`; })
  .replaceAll(/(href|src)="\.\//g, '$1="/_/web/')
  .replace(/<link rel="manifest"[^>]*>/, "").replace(/<title>[^<]*<\/title>/, "<title>%TITLE%</title>")
  .replace("</head>", () => `<link rel="icon" href="/_/site/icon.svg"><link rel="stylesheet" href="/_/site/boot.css"><link rel="stylesheet" href="/_/ui/ide/main.css"><link rel="modulepreload" href="/_/ui/ide/main.js"><script type="application/json" id="gitshort">%CONFIG%</script><script type="module" src="/_/vm/host.js"></script></head>`)
  .replace("</body>", () => `${read("site/boot.html")}</body>`));
if (!entry) throw new Error("web/index.html has no entry module");
const HOME = versioned(read("site/index.html"));
const SIGNED = versioned(`<!doctype html><html lang="en" class="dark"><meta charset="utf-8"><title>GitHub · GitShort</title><link rel="stylesheet" href="/_/ui/home/main.css"><script type="module" src="/_/site/signed-in.js"></script><body><main class="signed"><p>%WORDS%</p></main></body></html>`);

// As Banda's engine serves its page (engine/src/page.rs), and the VM's own needs: its workers, its JIT, Debian's mirror.
const policy = `default-src 'self'; script-src 'self' 'wasm-unsafe-eval' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://avatars.githubusercontent.com; media-src 'self'; frame-src 'self' ${APPS.join(" ")}; font-src 'self' data:; connect-src 'self' ${SECURE ? "wss" : "ws"}://${HOST} blob: data: https://mirror.unkernel.dev https://api.github.com; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`;
const SAFE = {
  "cross-origin-opener-policy": "same-origin", "cross-origin-embedder-policy": "require-corp", "cross-origin-resource-policy": "same-origin",
  "x-content-type-options": "nosniff", "referrer-policy": "strict-origin-when-cross-origin", ...(SECURE && { "strict-transport-security": "max-age=31536000" }),
};
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".wasm": "application/wasm", ".svg": "image/svg+xml", ".png": "image/png", ".webmanifest": "application/manifest+json", ".woff2": "font/woff2", ".json": "application/json", ".txt": "text/plain; charset=utf-8", ".patch": "text/plain; charset=utf-8" };

// ---- who asks ------------------------------------------------------------------------

/** The visitor's address, as the proxy in front says it: Cloudflare in a header of its own, others last in the list. An IPv6 one counts as its /64, which is one home's. */
function addressOf(q) {
  const told = env.BEHIND_PROXY === "cloudflare" ? q.headers["cf-connecting-ip"] : env.BEHIND_PROXY && (q.headers["x-forwarded-for"] ?? "").split(",").at(-1).trim();
  const ip = told || q.socket.remoteAddress || "";
  if (!isIPv6(ip) || ip.startsWith("::ffff:")) return ip;
  const [left, right] = ip.split("::"), head = left.split(":").filter(Boolean), tail = (right ?? "").split(":").filter(Boolean);
  const all = right === undefined ? head : [...head, ...Array(Math.max(0, 8 - head.length - tail.length)).fill("0"), ...tail];
  return `${all.slice(0, 4).map((x) => parseInt(x, 16).toString(16)).join(":")}::/64`;
}
const sign = (words) => createHmac("sha256", SECRET).update(words).digest("base64url");
const same = (a, b) => { const [x, y] = [Buffer.from(a), Buffer.from(b)]; return x.length === y.length && timingSafeEqual(x, y); };
// A pass to the VMs' internet is for one browser, by its cookie: its address may change between IPv4 and IPv6.
const passOf = (who) => { const until = Math.floor(Date.now() / 1000) + 7 * 86400; return `${until}.${sign(`wisp ${until} ${who}`)}`; };
const passed = (pass, who) => { const [until, mac = ""] = pass.split("."); return !!who && Number(until) * 1000 > Date.now() && same(mac, sign(`wisp ${until} ${who}`)); };
const browserOf = (q) => /(?:^|; *)browser=([\w-]{22})(?:;|$)/.exec(q.headers.cookie ?? "")?.[1];
const KEEP = `Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax${SECURE ? "; Secure" : ""}`;
const cookie = () => sign(`code ${CODE}`);
const allowed = (q) => !CODE || (q.headers.cookie ?? "").split(/; */).some((c) => c.startsWith("code=") && same(c.slice(5), cookie()));
const tries = new Map(); // failed codes an hour, by address
setInterval(() => tries.clear(), 3600_000).unref();

// ---- the pages --------------------------------------------------------------------------

/** owner/repo of GitHub in a path, whole GitHub links too; none for what is no repository. */
function repository(pathname) {
  let p; try { p = decodeURIComponent(pathname).slice(1); } catch { return; }
  const bare = p.replace(/^https?:\/+/, "").replace(/^(www\.)?github\.com\//, "");
  const m = /^([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([\w.-]{1,100}?)(?:\.git)?(?:\/(.*))?$/.exec(bare);
  if (!m || /^\.+$/.test(m[2])) return;
  const branch = /^tree\/([\w][\w./+-]{0,200}?)\/?$/.exec(m[3] ?? "")?.[1];
  return { owner: m[1], repo: m[2], branch, at: `/${m[1]}/${m[2]}${branch ? `/tree/${branch}` : ""}` };
}

function page(r, status, body, more) {
  r.writeHead(status, { ...SAFE, "content-type": TYPES[".html"], "content-security-policy": policy, "cache-control": "no-store, no-transform", ...more }).end(body);
}
const home = (q, r, status, more = {}) => page(r, status, HOME.replace("%CONFIG%", () => json({ code: !allowed(q), ...more })));

const s = http.createServer((q, r) => {
  const u = new URL(q.url, ORIGIN);
  if (u.pathname === "/_/health") { r.writeHead(200).end("ok"); return; }
  const preview = share && share.nameOf(q.headers.host);
  if (preview) return share.request(q, r, preview);
  if (APPS.some((o) => new URL(o).host === q.headers.host)) return appSide(q, r, u.pathname);
  if (q.headers.host !== HOST) { r.writeHead(q.method === "GET" ? 308 : 403, { location: ORIGIN + q.url }).end(); return; }
  if (q.method === "POST" && u.pathname === "/_/code") return void takeCode(q, r);
  if (publish && u.pathname.startsWith("/_/github/")) { if (allowed(q)) void publish(q, r, u); else r.writeHead(403).end(); return; }
  if (q.method !== "GET" && q.method !== "HEAD") { r.writeHead(405).end(); return; }
  if (u.pathname === "/") return home(q, r, 200);
  if (u.pathname === "/sw.js") return script(q, r, path.join(here, "vm/sw.js"), "no-cache");
  if (u.pathname === "/robots.txt") { r.writeHead(200, { "content-type": TYPES[".txt"] }).end("User-agent: *\nAllow: /$\nDisallow: /\n"); return; }
  if (u.pathname.startsWith("/_/")) return asset(q, r, u.pathname);
  const at = repository(u.pathname);
  if (!at) return home(q, r, 404, { lost: true });
  if (at.at !== u.pathname) { r.writeHead(302, { location: at.at + u.search }).end(); return; }
  if (!allowed(q)) return home(q, r, 200, { wants: at.at });
  const who = browserOf(q) ?? randomBytes(16).toString("base64url");
  const config = { owner: at.owner, repo: at.repo, branch: at.branch, publish: !!publish, files: FILES, apps: APPS, page: entry, wisp: `/_/wisp/${passOf(who)}/`, ...(share && { share: `/_/share/${passOf(who)}/` }) };
  page(r, 200, IDE.replace("%TITLE%", () => `${escape(`${at.owner}/${at.repo}`)} · GitShort`).replace("%CONFIG%", () => json(config)), { "set-cookie": `browser=${who}; ${KEEP}` });
});

/** An app's origin: only the frame's own files. The app itself comes from the visitor's VM, by the service worker (app/sw.js). */
const SHELL = versioned(read("app/shell.html")).replace("%ORIGIN%", ORIGIN);
function appSide(q, r, pathname) {
  const own = { ...SAFE, "cross-origin-resource-policy": "cross-origin", "cross-origin-opener-policy": "unsafe-none", "cache-control": "no-cache" };
  if (q.method !== "GET" && q.method !== "HEAD") return void r.writeHead(405, own).end();
  if (pathname === "/__gitshort/") return void r.writeHead(200, { ...own, "content-type": TYPES[".html"], "content-security-policy": `default-src 'self'; style-src 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors ${ORIGIN}` }).end(SHELL);
  const name = /^\/__gitshort\/(shell|sw|page)\.js$/.exec(pathname)?.[1];
  if (!name) return void r.writeHead(404, { ...own, "content-type": TYPES[".txt"] }).end("This address works only in the browser that runs the app, while its GitShort tab is open. To show the app to someone else, use Live preview in GitShort: it gives you a link to send.");
  script(q, r, path.join(here, `app/${name}.js`), "no-cache", { ...own, "service-worker-allowed": "/" });
}

async function takeCode(q, r) {
  const ip = addressOf(q);
  if ((tries.get(ip) ?? 0) >= 20) { r.writeHead(429).end(); return; }
  let body = ""; for await (const c of q) { body += c; if (body.length > 1000) return void r.writeHead(413).end(); }
  if (q.headers.origin !== ORIGIN || !CODE || !same(body, CODE)) { tries.set(ip, (tries.get(ip) ?? 0) + 1); r.writeHead(403).end(); return; }
  r.writeHead(204, { "set-cookie": `code=${cookie()}; ${KEEP}` }).end();
}

function asset(q, r, pathname) {
  const m = /^\/_\/files\/([0-9a-f]{16})\/([\w.-]+)$/.exec(pathname);
  if (m) return FILES[m[2]] === m[1] ? file(q, r, path.join(here, "files", m[2]), "public, max-age=31536000, immutable") : lost(r);
  // One of another version, as a tab open since before an update asks for: today's, and nobody keeps it.
  const v = /^\/_\/v\/([0-9a-f]{16})(?=\/)/.exec(pathname);
  if (v) pathname = `/_${pathname.slice(v[0].length)}`;
  const root = ROOTS.find(([p]) => pathname.startsWith(p));
  if (!root) return lost(r);
  const dir = path.join(here, root[1]);
  let f; try { f = path.join(dir, path.normalize("/" + decodeURIComponent(pathname.slice(root[0].length)))); } catch { return lost(r); }
  if (!f.startsWith(dir + path.sep)) return lost(r);
  if (pathname.startsWith("/_/web/assets/") || v?.[1] === VERSION) return script(q, r, f, "public, max-age=31536000, immutable");
  script(q, r, f, v ? "no-store" : "no-cache");
}

/** A file of ours; a script or a style that names others names their version too. Banda's assets are as they were built. */
function script(q, r, f, cache, more) {
  if (!/\.(m?js|css)$/.test(f) || f.startsWith(path.join(here, "web") + path.sep) || f.startsWith(path.join(here, "node_modules") + path.sep)) return file(q, r, f, cache, more);
  let body; try { body = Buffer.from(versioned(readFileSync(f, "utf8"))); } catch { return lost(r); }
  const head = { ...SAFE, "content-type": TYPES[path.extname(f)], etag: `"${createHash("sha256").update(body).digest("hex").slice(0, 16)}"`, "cache-control": cache, ...more };
  if (q.headers["if-none-match"]?.replace(/^W\//, "") === head.etag) return void r.writeHead(304, head).end();
  r.writeHead(200, { ...head, "content-length": body.length }).end(q.method === "HEAD" ? undefined : body);
}
const lost = (r) => void r.writeHead(404, SAFE).end("not found");

function file(q, r, f, cache, more) {
  let st; try { st = statSync(f); } catch {}
  if (!st?.isFile()) return lost(r);
  const head = { ...SAFE, "content-type": TYPES[path.extname(f)] ?? "application/octet-stream", "accept-ranges": "bytes", etag: `"${st.size}-${Math.floor(st.mtimeMs)}"`, "cache-control": cache, ...more };
  const m = /^bytes=(\d+)-(\d*)$/.exec(q.headers.range ?? "");
  if (!m && q.headers["if-none-match"]?.replace(/^W\//, "") === head.etag) { r.writeHead(304, head).end(); return; }
  let start = 0, end = st.size - 1, status = 200;
  if (m) {
    start = Number(m[1]); end = Math.min(m[2] ? Number(m[2]) : end, end); status = 206;
    if (start > end) { r.writeHead(416, { ...SAFE, "content-range": `bytes */${st.size}` }).end(); return; }
    head["content-range"] = `bytes ${start}-${end}/${st.size}`;
  }
  r.writeHead(status, { ...head, "content-length": end - start + 1 });
  if (q.method === "HEAD" || !st.size) r.end(); else createReadStream(f, { start, end }).on("error", () => r.destroy()).pipe(r);
}

// ---- the VMs' internet ---------------------------------------------------------------------

// The web only (80, 443): never this server's own network, and no mail, ssh or UDP.
Object.assign(wisp.options, { port_whitelist: [80, 443], allow_loopback_ips: false, allow_private_ips: false, allow_udp_streams: false, dns_result_order: "ipv4first", stream_limit_total: 512, parse_real_ip: false });
logging.set_level(logging.ERROR);
const used = new Map(); // by address: { wisp, share: sockets now, bytes: today's }
let all = 0;
setInterval(() => { for (const [ip, one] of used) if (one.wisp || one.share) one.bytes = 0; else used.delete(ip); all = 0; }, 86400_000).unref();

s.on("upgrade", (q, sock, head) => {
  sock.on("error", () => sock.destroy());
  const preview = share && share.nameOf(q.headers.host);
  if (preview) return share.upgrade(q, sock, head, preview);
  const ip = addressOf(q), [, road, pass] = /^\/_\/(wisp|share)\/([\w.-]+)\/(?:\?|$)/.exec(q.url) ?? [];
  const refuse = (words) => sock.end(`HTTP/1.1 ${words}\r\nConnection: close\r\n\r\n`);
  if (!pass || (road === "share" && !share) || q.headers.host !== HOST || q.headers.origin !== ORIGIN || !passed(pass, browserOf(q)) || !allowed(q)) return refuse("403 Forbidden");
  const mine = used.get(ip) ?? { wisp: 0, share: 0, bytes: 0 };
  used.set(ip, mine);
  if (mine[road] >= LIMIT.sockets || mine.bytes > LIMIT.day || all > LIMIT.all) return refuse("429 Too Many Requests");
  mine[road]++;
  let seen = 0, total = 0;
  const count = () => {
    const now = sock.bytesRead + sock.bytesWritten, more = now - seen;
    seen = now; total += more; mine.bytes += more; all += more;
    if (mine.bytes > LIMIT.day || all > LIMIT.all) sock.destroy();
  };
  const timer = setInterval(count, 5000);
  sock.on("close", () => { clearInterval(timer); count(); mine[road]--; console.log(`${new Date().toISOString()} ${road === "wisp" ? "vm" : "preview"} ${ip} ${(total / 1e6).toFixed(1)} MB`); });
  if (road === "share") return share.open(q, sock, head);
  q.url = "/"; wisp.routeRequest(q, sock, head);
});

s.on("error", (e) => { console.error(e.message); process.exit(1); });
// One visitor's broken connection must not end everyone's.
process.on("uncaughtException", (e) => console.error("uncaught", e)); process.on("unhandledRejection", (e) => console.error("unhandled", e));
process.on("SIGTERM", () => process.exit(0));
s.listen(PORT, LISTEN, () => console.log(`GitShort: ${ORIGIN}/`));

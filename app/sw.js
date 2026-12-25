// Answers an app's requests from its server in the VM: its own, and those it makes to another port of localhost.
const LOCAL = /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])$/;
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url), own = url.origin === location.origin;
  if (own ? url.pathname.startsWith("/__gitshort/") : !(url.protocol === "http:" && LOCAL.test(url.hostname))) return;
  event.respondWith(fromVM(event, url, own));
});
/** The frames in the open GitShort tab, which have the VM. */
const framesOf = async () => (await self.clients.matchAll({ type: "window", includeUncontrolled: true })).filter((c) => new URL(c.url).pathname === "/__gitshort/");
// A WebSocket of an app's page in a tab of its own (page.js).
self.addEventListener("message", (event) => {
  const asked = event.data?.appSocket, port = event.ports[0];
  if (!asked || !port) return;
  event.waitUntil(framesOf().then(([frame]) => frame ? frame.postMessage({ appSocket: asked }, [port]) : port.postMessage({ close: { code: 1006, reason: "", wasClean: false }, failed: true })));
});

const escape = (s) => String(s).replace(/[&<>]/g, (c) => `&#${c.charCodeAt(0)};`);
/** Said in the frame while nothing answers: it looks again by itself, as a server may still be starting. */
const waiting = (why) => new Response(`<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="2"><title>Waiting</title><style>:root{color-scheme:light dark}body{font:15px/1.5 system-ui,sans-serif;display:grid;place-content:center;min-height:90vh;text-align:center;padding:0 24px}p{margin:4px;max-width:44ch}small{opacity:.65}</style><p>${escape(why)}</p><p><small>This page tries again every 2 seconds.</small></p>`, { status: 502, headers: { "content-type": "text/html; charset=utf-8", ...EMBED } });
// The page above is cross-origin isolated, so what it frames must say this.
const EMBED = { "cross-origin-embedder-policy": "credentialless", "cross-origin-resource-policy": "cross-origin" };

async function fromVM(event, url, own) {
  const { request } = event, page = request.mode === "navigate";
  const shells = await framesOf();
  const body = request.method === "GET" || request.method === "HEAD" ? undefined : await request.arrayBuffer();
  const cookies = (await self.cookieStore?.getAll().catch(() => []) ?? []).map((c) => [c.name, c.value]);
  const from = request.referrer.startsWith(`${location.origin}/`) && !request.referrer.includes("/__gitshort/") ? request.referrer.slice(location.origin.length) : undefined;
  const asked = { from, port: own ? undefined : Number(url.port || 80), method: request.method, path: url.pathname + url.search, headers: [...request.headers], body, cookies };
  let finish;
  event.waitUntil(new Promise((r) => { finish = r; }));
  return new Promise((resolve) => {
    let into, port;
    const no = (why) => { resolve(page ? waiting(why) : new Response(why, { status: 502, headers: EMBED })); finish(); };
    const none = setTimeout(() => no(shells.length ? "GitShort does not answer. Reload its page." : "This works while the app is open in GitShort. To show it to someone else, use Live preview there."), 5000);
    const stream = new ReadableStream({
      start: (c) => { into = c; },
      pull: () => port?.postMessage("more"),
      cancel: () => { port?.postMessage("stop"); finish(); },
    });
    const heard = (from, data) => {
      if (data.mine) { if (!port) { port = from; clearTimeout(none); } return; }
      if (from !== port) return;
      if (data.status) resolve(answerOf(data, stream, request, page)); // its cookies are in place first
      else if (data.chunk) into.enqueue(data.chunk);
      else if (data.end) { into.close(); finish(); }
      else if (data.error) { no(data.error); try { into.error(new Error(data.error)); } catch {} }
    };
    for (const shell of shells) {
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = ({ data }) => heard(port1, data);
      shell.postMessage({ appFetch: asked }, [port2]);
    }
  });
}

async function answerOf(data, stream, request, page) {
  const headers = new Headers(), kept = [];
  for (const [name, value] of data.headers) {
    if (/^(content-encoding|content-length|transfer-encoding|connection|x-frame-options|cross-origin-.*|strict-transport-security)$/i.test(name)) continue;
    if (/^set-cookie$/i.test(name)) { kept.push(keep(value)); continue; }
    if (/^content-security-policy$/i.test(name)) { const left = value.split(";").filter((rule) => !/^\s*(frame-ancestors|upgrade-insecure-requests)\b/i.test(rule)).join(";"); if (left.trim()) headers.append(name, left); continue; }
    headers.append(name, value);
  }
  for (const [name, value] of Object.entries(EMBED)) headers.set(name, value);
  await Promise.all(kept);
  const empty = [204, 205, 304].includes(data.status) || (data.status > 300 && data.status < 400) || request.method === "HEAD";
  const html = page && /^text\/html/i.test(headers.get("content-type") ?? "");
  return new Response(empty ? null : html ? stream.pipeThrough(withScript()) : stream, { status: data.status, headers });
}

/** A cookie the app's scripts may read is kept where they look for it; HttpOnly ones only by the page above. */
function keep(line) {
  if (/;\s*httponly/i.test(line)) return;
  const [pair, ...rest] = line.split(";"), eq = pair.indexOf("=");
  if (eq < 1) return;
  const said = Object.fromEntries(rest.map((r) => { const [k, ...v] = r.trim().split("="); return [k.toLowerCase(), v.join("=")]; }));
  const expires = said["max-age"] !== undefined ? Date.now() + Number(said["max-age"]) * 1000 : said.expires ? Date.parse(said.expires) : undefined;
  return self.cookieStore?.set({ name: pair.slice(0, eq).trim(), value: pair.slice(eq + 1).trim(), path: said.path || "/", ...(Number.isFinite(expires) && { expires }) }).catch(() => {});
}

/** Puts page.js first in a page's head: it takes the app's WebSockets into the VM, which no service worker sees. */
function withScript() {
  const latin = new TextDecoder("latin1"), tag = new TextEncoder().encode('<script src="/__gitshort/page.js"></script>');
  let held = new Uint8Array(0), done = false;
  const put = (out, last) => {
    const words = latin.decode(held);
    const at = /<head(\s[^>]*)?>/i.exec(words) ?? ((last || held.length > 65536) && (/<html(\s[^>]*)?>/i.exec(words) ?? /<!doctype[^>]*>/i.exec(words) ?? { index: 0, 0: "" }));
    if (!at) return;
    const cut = at.index + at[0].length;
    out.enqueue(held.slice(0, cut)); out.enqueue(tag); out.enqueue(held.slice(cut)); done = true;
  };
  return new TransformStream({
    transform(chunk, out) {
      if (done) return out.enqueue(chunk);
      const both = new Uint8Array(held.length + chunk.length); both.set(held); both.set(chunk, held.length); held = both;
      put(out);
    },
    flush(out) { if (!done && held.length) put(out, true); },
  });
}

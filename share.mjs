// Live preview: <random name>.gitshort.com is an app that runs in a visitor's VM, for as long as their tab is open.
// The tab holds one WebSocket to this server. Each request of a friend is a connection through it to the app's port,
// which the tab itself chose; the server only passes the bytes on and keeps nothing.
import http from "node:http";
import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { Duplex } from "node:stream";
import { WebSocketServer } from "ws";

// A frame: its kind, the connection's number, and what it carries. The same in vm/share.js.
const OPEN = 1, DATA = 2, END = 3, RESET = 4, MORE = 5, NAME = 6;
const WINDOW = 1 << 20, PIECE = 1 << 16; // bytes one side sends before the other has taken them
const MOST = 200; // connections at once into one tab
const FIRST = "amber brave bright calm clever cosy eager fancy gentle golden happy jolly kind lucky merry mighty misty noble polite proud quick quiet rapid shiny silver sunny swift tidy warm wild wise young".split(" ");
const SECOND = "badger beaver bison canary cobra coral crane dolphin eagle falcon ferret finch fox gecko heron koala lemur llama lynx magpie marten otter owl panda parrot puffin raven robin seal tiger walrus zebra".split(" ");
const LETTERS = "abcdefghjkmnpqrstuvwxyz23456789";
const pick = (all) => all[randomInt(all.length)];

/** One connection into the tab's VM, as a socket. */
class Pipe extends Duplex {
  room = WINDOW; held = 0; over = false;
  constructor(tab, id) { super({ readableHighWaterMark: WINDOW / 4 }); this.tab = tab; this.id = id; tab.pipes.set(id, this); tab.say(OPEN, id); }
  _write(chunk, _, done) {
    const next = () => {
      while (chunk.length && this.room > 0) {
        const part = chunk.subarray(0, Math.min(this.room, PIECE));
        this.room -= part.length; chunk = chunk.subarray(part.length); this.tab.say(DATA, this.id, part);
      }
      if (chunk.length) this.wake = next; else { this.wake = undefined; done(); }
    };
    next();
  }
  _final(done) { this.tab.say(END, this.id); done(); }
  _read() { if (this.held) { const size = Buffer.alloc(4); size.writeUInt32BE(this.held); this.held = 0; this.tab.say(MORE, this.id, size); } }
  _destroy(error, done) { this.tab.pipes.delete(this.id); if (!this.over) this.tab.say(RESET, this.id); done(error); }
  heard(kind, body) {
    if (kind === DATA) {
      this.held += body.length;
      if (this.held + this.readableLength > 2 * WINDOW) return void this.destroy(new Error("the tab sent more than was asked"));
      this.push(body);
    } else if (kind === MORE && body.length === 4) { this.room += body.readUInt32BE(0); this.wake?.(); }
    else if (kind === END) this.push(null);
    else if (kind === RESET) { this.over = true; this.destroy(new Error(String(body) || "the app closed the connection")); }
  }
  // What node's HTTP asks of a socket.
  setTimeout() { return this; } setNoDelay() { return this; } setKeepAlive() { return this; } ref() { return this; } unref() { return this; }
}

/** `domain`: what the names are under, with its port if it has one. */
export function shares({ domain, secure, secret }) {
  const live = new Map(); // name -> its tab
  const wss = new WebSocketServer({ noServer: true, perMessageDeflate: false, maxPayload: PIECE + 1024 });
  const at = `${secure ? "https" : "http"}://`;
  const keyOf = (name) => createHmac("sha256", secret).update(`share ${name}`).digest("base64url");
  const same = (a, b) => { const [x, y] = [Buffer.from(a), Buffer.from(b)]; return x.length === y.length && timingSafeEqual(x, y); };
  const NAMED = /^[a-z]+-[a-z]+-[a-z0-9]{6}$/;

  /** The name in a Host header; none when it is no preview's address. */
  const nameOf = (host = "") => { const h = host.toLowerCase(), end = `.${domain}`; if (!h.endsWith(end)) return; const name = h.slice(0, -end.length); return NAMED.test(name) ? name : undefined; };

  /** A visitor's tab begins to share, or comes back after its connection broke: by the key it was given it keeps its name. */
  function open(q, sock, head) {
    const asked = new URL(q.url, "http://x").searchParams, was = asked.get("name") ?? "", back = NAMED.test(was) && same(asked.get("key") ?? "", keyOf(was));
    const name = back ? was : `${pick(FIRST)}-${pick(SECOND)}-${Array.from({ length: 6 }, () => pick(LETTERS)).join("")}`;
    wss.handleUpgrade(q, sock, head, (ws) => {
      const tab = {
        // Which port it is: only for the Host header and redirects, as the tab itself connects.
        port: Number(asked.get("port")) || 80, pipes: new Map(), last: 0, alive: true,
        say(kind, id, body = Buffer.alloc(0)) { if (ws.readyState !== ws.OPEN) return; const top = Buffer.alloc(5); top[0] = kind; top.writeUInt32BE(id, 1); ws.send(Buffer.concat([top, body])); },
        end() { ws.terminate(); },
      };
      live.get(name)?.end();
      live.set(name, tab);
      ws.on("message", (data, binary) => { if (binary && data.length >= 5) tab.pipes.get(data.readUInt32BE(1))?.heard(data[0], data.subarray(5)); });
      ws.on("pong", () => { tab.alive = true; });
      ws.on("error", () => ws.terminate());
      // A computer that went to sleep says no goodbye.
      const beat = setInterval(() => { if (!tab.alive) return ws.terminate(); tab.alive = false; ws.ping(); }, 15_000);
      ws.on("close", () => {
        clearInterval(beat);
        if (live.get(name) === tab) live.delete(name);
        for (const pipe of [...tab.pipes.values()]) { pipe.over = true; pipe.destroy(new Error("the tab is gone")); }
      });
      tab.say(NAME, 0, Buffer.from(JSON.stringify({ name, key: keyOf(name), url: `${at}${name}.${domain}` })));
    });
  }

  const HOP = /^(connection|keep-alive|proxy-.*|te|trailer|transfer-encoding|upgrade)$/i;
  /** A friend's request as the app would get it on its own machine; who the friend is stays here. */
  function asked(q, name, upgrade) {
    const mine = `${at}${name}.${domain}`, headers = {};
    for (const [key, value] of Object.entries(q.headers)) {
      if (HOP.test(key) || /^(host|forwarded|via|true-client-ip|x-real-ip|x-forwarded-.*|cf-.*|cdn-loop)$/.test(key)) continue;
      headers[key] = value;
    }
    return (port) => {
      const local = `http://localhost:${port}`;
      headers.host = `localhost:${port}`;
      if (headers.origin === mine) headers.origin = local;
      if (headers.referer?.startsWith(`${mine}/`)) headers.referer = local + headers.referer.slice(mine.length);
      // A body whose length is not told goes on in pieces.
      if (q.headers["transfer-encoding"]) headers["transfer-encoding"] = "chunked";
      if (upgrade) { headers.connection = "Upgrade"; headers.upgrade = "websocket"; }
      return headers;
    };
  }
  /** The app's headers for the friend's browser. */
  function answered(raw, port, name, upgrade) {
    const out = [];
    let cache;
    for (let i = 0; i < raw.length; i += 2) {
      const key = raw[i]; let value = raw[i + 1];
      if ((HOP.test(key) && !(upgrade && /^(connection|upgrade)$/i.test(key))) || /^(strict-transport-security|alt-svc|cdn-cache-control|cloudflare-.*|surrogate-.*)$/i.test(key)) continue;
      if (/^cache-control$/i.test(key)) { cache = value; continue; }
      if (/^location$/i.test(key)) value = value.replace(new RegExp(`^https?://(localhost|127\\.0\\.0\\.1|0\\.0\\.0\\.0|\\[::1\\]):${port}(?=[/?#]|$)`, "i"), `${at}${name}.${domain}`);
      // Never for the whole domain: that would reach GitShort's own pages.
      if (/^set-cookie$/i.test(key)) value = value.replace(/;\s*domain=[^;]*/gi, "");
      out.push(key, value);
    }
    if (upgrade) return out;
    // The proxies between keep nothing: the app changes, and ends with the tab.
    const rules = (cache ?? "no-cache").split(",").map((r) => r.trim()).filter((r) => r && !/^(public|private|s-maxage=.*)$/i.test(r));
    out.push("cache-control", ["private", ...rules].join(", "), "x-robots-tag", "noindex");
    return out;
  }

  const words = (title, text, again) => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta http-equiv="refresh" content="${again}"><title>${title}</title><style>:root{color-scheme:light dark}body{font:16px/1.5 system-ui,sans-serif;display:grid;place-content:center;min-height:90vh;margin:0;text-align:center;padding:0 24px}h1{font-size:22px;margin:0 0 8px}p{margin:0;max-width:42ch;opacity:.75}</style><h1>${title}</h1><p>${text}</p></html>`;
  const OFFLINE = [503, words("This live preview is offline", "It works only while the person who shared it has GitShort open. Ask them to open it and send you a new link if this one does not come back.", 15)];
  const WAITING = [502, words("The app is not running right now", "The person who shared it is online, but their app does not answer. This page tries again by itself.", 3)];
  const plain = (r, [status, body]) => { if (r.headersSent) return void r.destroy(); r.writeHead(status, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex" }).end(body); };

  function pipeTo(tab) {
    if (tab.pipes.size >= MOST) return;
    tab.last = (tab.last + 1) >>> 0 || 1;
    return new Pipe(tab, tab.last);
  }

  function request(q, r, name) {
    const tab = live.get(name);
    if (!tab) return plain(r, OFFLINE);
    const pipe = pipeTo(tab);
    if (!pipe) return void r.writeHead(503, { "retry-after": "1", "cache-control": "no-store" }).end("Too many requests at once.");
    const to = http.request({ createConnection: () => pipe, method: q.method, path: q.url, headers: asked(q, name)(tab.port), setHost: false });
    to.on("response", (from) => {
      r.writeHead(from.statusCode, from.statusMessage, answered(from.rawHeaders, tab.port, name));
      from.on("error", () => r.destroy());
      from.pipe(r);
    });
    to.on("error", () => plain(r, live.has(name) ? WAITING : OFFLINE));
    r.on("close", () => pipe.destroy());
    q.pipe(to);
  }

  /** A friend's WebSocket. */
  function upgrade(q, sock, head, name) {
    const tab = live.get(name), pipe = tab && q.headers.upgrade?.toLowerCase() === "websocket" && pipeTo(tab);
    if (!pipe) return void sock.end("HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n");
    const to = http.request({ createConnection: () => pipe, method: "GET", path: q.url, headers: asked(q, name, true)(tab.port), setHost: false });
    const lines = (from, up) => { const list = answered(from.rawHeaders, tab.port, name, up); let all = `HTTP/1.1 ${from.statusCode} ${from.statusMessage}\r\n`; for (let i = 0; i < list.length; i += 2) all += `${list[i]}: ${list[i + 1]}\r\n`; return `${all}${up ? "" : "Connection: close\r\n"}\r\n`; };
    to.on("upgrade", (from, _, first) => {
      sock.write(Buffer.from(lines(from, true), "latin1"));
      if (first.length) sock.write(first);
      if (head.length) pipe.write(head);
      pipe.pipe(sock); sock.pipe(pipe);
    });
    to.on("response", (from) => { sock.write(Buffer.from(lines(from, false), "latin1")); from.pipe(sock); });
    to.on("error", () => sock.destroy());
    pipe.on("error", () => sock.destroy()); pipe.on("close", () => sock.destroy());
    sock.on("close", () => pipe.destroy());
    to.end();
  }

  return { nameOf, open, request, upgrade };
}

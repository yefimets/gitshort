// unkernel: js/core/http.ts
var HTTP_MAX_HEADER_BYTES = 64 * 1024;
var TOKEN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
var REASON = /^[\t\x20-\x7e\x80-\xff]*$/;
var EMPTY = new Uint8Array(0);
var malformed = (what) => new TypeError(`fetchOver: malformed response: ${what}`);
function latin1(b) {
  let s = "";
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
  return s;
}
function latin1Bytes(s) {
  const b = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
  return b;
}
function concat(a, b) {
  const out = new Uint8Array(a.length + b.length);
  out.set(a);
  out.set(b, a.length);
  return out;
}
var Input = class {
  #reader;
  #buf = EMPTY;
  eof = false;
  /** Bytes consumed by readLine(). */
  lineBytes = 0;
  constructor(reader) {
    this.#reader = reader;
  }
  get buffered() {
    return this.#buf.length;
  }
  /** Read one more chunk from the connection; false at EOF. */
  async more() {
    while (!this.eof) {
      const { done, value } = await this.#reader.read();
      if (done) {
        this.eof = true;
        break;
      }
      if (!value.length) continue;
      this.#buf = this.#buf.length ? concat(this.#buf, value) : value;
      return true;
    }
    return false;
  }
  /** Up to n buffered bytes. */
  take(n) {
    const b = this.#buf;
    if (n >= b.length) {
      this.#buf = EMPTY;
      return b;
    }
    this.#buf = b.subarray(n);
    return b.subarray(0, n);
  }
  /** The next line without its LF or CRLF, or null at EOF; throws past `max` bytes. */
  async readLine(max) {
    let from = 0;
    for (; ; ) {
      const i = this.#buf.indexOf(10, from);
      if (i > max || i < 0 && this.#buf.length > max) throw new TypeError(`fetchOver: response header block over ${HTTP_MAX_HEADER_BYTES} bytes, or a line too long`);
      if (i >= 0) {
        const line = this.take(i + 1);
        this.lineBytes += line.length;
        const end = line.length >= 2 && line[line.length - 2] === 13 ? line.length - 2 : line.length - 1;
        return latin1(line.subarray(0, end));
      }
      from = this.#buf.length;
      if (!await this.more()) return null;
    }
  }
};
async function readHead(input) {
  const left = () => HTTP_MAX_HEADER_BYTES - input.lineBytes;
  let line = await input.readLine(left());
  while (line === "") line = await input.readLine(left());
  if (line === null) throw new TypeError("fetchOver: the connection closed before a response");
  const m = /^HTTP\/1\.[01] ([1-9]\d\d)(?: (.*))?$/.exec(line);
  if (!m) throw malformed(`status line ${JSON.stringify(line.slice(0, 80))}`);
  const status = Number(m[1]);
  const reason = m[2] ?? "";
  const head = { status, statusText: REASON.test(reason) ? reason : "", headers: [] };
  for (; ; ) {
    line = await input.readLine(left());
    if (line === null) throw new TypeError("fetchOver: the connection closed inside the response headers");
    if (line === "") return head;
    const colon = line.indexOf(":");
    const name = colon > 0 ? line.slice(0, colon) : "";
    if (!TOKEN.test(name)) throw malformed(`header line ${JSON.stringify(line.slice(0, 80))}`);
    head.headers.push([name.toLowerCase(), line.slice(colon + 1).replace(/^[\t ]+|[\t ]+$/g, "")]);
  }
}

// unkernel: js/core/ws.ts
var GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
var SKIP_REQUEST = /* @__PURE__ */ new Set([
  "host",
  "connection",
  "upgrade",
  "content-length",
  "transfer-encoding",
  "keep-alive",
  "te",
  "sec-websocket-key",
  "sec-websocket-version",
  "sec-websocket-protocol",
  "sec-websocket-extensions",
  "sec-websocket-accept"
]);
var TOKEN2 = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
var OP_CONT = 0;
var OP_TEXT = 1;
var OP_BINARY = 2;
var OP_CLOSE = 8;
var OP_PING = 9;
var OP_PONG = 10;
var enc = new TextEncoder();
var noop = () => {
};
var b64 = (b) => btoa(String.fromCharCode(...b));
var sendableCloseCode = (code) => code === 1e3 || code >= 3e3 && code <= 4999;
var receivableCloseCode = (code) => code >= 1e3 && code <= 1014 && code !== 1004 && code !== 1005 && code !== 1006 || code >= 3e3 && code <= 4999;
var WebSocketHandshakeError = class extends Error {
  /** The response's status, or 0 if there was none. */
  status;
  constructor(message, status = 0) {
    super(message);
    this.name = "WebSocketHandshakeError";
    this.status = status;
  }
};
var Fail = class extends Error {
  code;
  constructor(code, message) {
    super(message);
    this.code = code;
  }
};
function frame(op, payload) {
  const n = payload.length;
  const ext = n < 126 ? 0 : n < 65536 ? 2 : 8;
  const out = new Uint8Array(2 + ext + 4 + n);
  out[0] = 128 | op;
  if (ext === 0) out[1] = 128 | n;
  else if (ext === 2) {
    out[1] = 128 | 126;
    out[2] = n >> 8;
    out[3] = n & 255;
  } else {
    out[1] = 128 | 127;
    const v = new DataView(out.buffer);
    v.setUint32(2, Math.floor(n / 2 ** 32));
    v.setUint32(6, n >>> 0);
  }
  const key = out.subarray(2 + ext, 6 + ext);
  crypto.getRandomValues(key);
  const p = 6 + ext;
  for (let i = 0; i < n; i++) out[p + i] = payload[i] ^ key[i & 3];
  return out;
}
function closePayload(code, reason) {
  if (code === void 0) return new Uint8Array(0);
  const r = enc.encode(reason);
  const out = new Uint8Array(2 + r.length);
  out[0] = code >> 8;
  out[1] = code & 255;
  out.set(r, 2);
  return out;
}
async function websocketOver(connect, input, opts = {}) {
  const url = new URL(input);
  if (url.protocol !== "ws:" && url.protocol !== "http:") throw new TypeError(`websocketOver: only ws: and http: URLs are supported, not ${url.protocol}`);
  if (url.hash) url.hash = "";
  const port = url.port ? Number(url.port) : 80;
  const protocols = opts.protocols === void 0 ? [] : typeof opts.protocols === "string" ? [opts.protocols] : [...opts.protocols];
  for (const p of protocols) if (!TOKEN2.test(p)) throw new SyntaxError(`websocketOver: invalid subprotocol ${JSON.stringify(p)}`);
  if (new Set(protocols).size !== protocols.length) throw new SyntaxError("websocketOver: a subprotocol is offered twice");
  const maxMessage = opts.maxMessage ?? 64 * 1024 * 1024;
  const closeTimeout = opts.closeTimeout ?? 5e3;
  const signal = opts.signal;
  signal?.throwIfAborted();
  const keyBytes = crypto.getRandomValues(new Uint8Array(16));
  const key = b64(keyBytes);
  let head = `GET ${url.pathname}${url.search} HTTP/1.1\r
Host: ${url.host}\r
Upgrade: websocket\r
Connection: Upgrade\r
Sec-WebSocket-Key: ${key}\r
Sec-WebSocket-Version: 13\r
`;
  if (protocols.length) head += `Sec-WebSocket-Protocol: ${protocols.join(", ")}\r
`;
  for (const [name, value] of new Headers(opts.headers)) if (!SKIP_REQUEST.has(name)) head += `${name}: ${value}\r
`;
  head += "\r\n";
  const expected = b64(new Uint8Array(await crypto.subtle.digest("SHA-1", enc.encode(key + GUID))));
  const duplex = await connect(port, { signal });
  const writer = duplex.writable.getWriter();
  const reader = duplex.readable.getReader();
  const input$ = new Input(reader);
  const drop = (e) => {
    writer.abort(e).catch(noop);
    reader.cancel(e).catch(noop);
  };
  const onAbort = () => drop(signal.reason);
  signal?.addEventListener("abort", onAbort, { once: true });
  let protocol = "";
  try {
    await writer.write(latin1Bytes(head));
    const res = await readHead(input$).catch((e) => {
      throw new WebSocketHandshakeError(`websocketOver: ${e.message.replace(/^fetchOver: /, "")}`);
    });
    signal?.throwIfAborted();
    const get = (n) => res.headers.filter(([k]) => k === n).map(([, v]) => v);
    const tokens = (n) => get(n).flatMap((v) => v.split(",")).map((t) => t.trim().toLowerCase()).filter(Boolean);
    if (res.status !== 101) throw new WebSocketHandshakeError(`websocketOver: the server answered ${res.status} ${res.statusText}`.trimEnd() + " instead of switching to WebSocket", res.status);
    if (!tokens("upgrade").includes("websocket")) throw new WebSocketHandshakeError("websocketOver: the 101 response has no Upgrade: websocket", 101);
    if (!tokens("connection").includes("upgrade")) throw new WebSocketHandshakeError("websocketOver: the 101 response has no Connection: upgrade", 101);
    if (get("sec-websocket-accept").join(",") !== expected) throw new WebSocketHandshakeError("websocketOver: wrong Sec-WebSocket-Accept", 101);
    if (tokens("sec-websocket-extensions").length) throw new WebSocketHandshakeError("websocketOver: the server picked an extension that was not offered", 101);
    const picked = get("sec-websocket-protocol").map((v) => v.trim());
    if (picked.length > 1 || picked.length === 1 && !protocols.includes(picked[0])) throw new WebSocketHandshakeError(`websocketOver: the server picked a subprotocol that was not offered (${picked.join(", ")})`, 101);
    protocol = picked[0] ?? "";
  } catch (e) {
    drop(e);
    throw signal?.aborted ? signal.reason : e;
  } finally {
    signal?.removeEventListener("abort", onAbort);
  }
  let state = "open";
  let resolveClosed;
  const closed = new Promise((r) => {
    resolveClosed = r;
  });
  let closeTimer;
  let ctrl = null;
  let reading = null;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const write = (op, payload) => writer.write(frame(op, payload));
  const finish = (c, clean) => {
    if (state === "closed") return;
    state = "closed";
    clearTimeout(closeTimer);
    if (clean) writer.close().catch(noop);
    else writer.abort().catch(noop);
    reader.cancel().catch(noop);
    try {
      ctrl?.close();
    } catch {
    }
    ctrl = null;
    resolveClosed(c);
  };
  const abnormal = () => finish({ code: 1006, reason: "", wasClean: false }, false);
  const fail = (code, reason) => {
    if (state === "closed") return;
    if (state === "open") write(OP_CLOSE, closePayload(code, reason.slice(0, 120))).catch(noop);
    abnormal();
  };
  async function exact(n) {
    if (input$.buffered >= n) return input$.take(n).slice();
    const out = new Uint8Array(n);
    let off = 0;
    while (off < n) {
      if (!input$.buffered && !await input$.more()) throw new Fail(1006, "eof");
      const c = input$.take(n - off);
      out.set(c, off);
      off += c.length;
    }
    return out;
  }
  async function readMessage() {
    let op = -1;
    let parts = [];
    let size = 0;
    try {
      for (; ; ) {
        if (state === "closed") return null;
        const h = await exact(2);
        const b0 = h[0], b1 = h[1];
        const fin = (b0 & 128) !== 0;
        const opcode = b0 & 15;
        if (b0 & 112) throw new Fail(1002, "reserved bits set");
        if (b1 & 128) throw new Fail(1002, "a masked frame from the server");
        let len = b1 & 127;
        if (len === 126) {
          const e = await exact(2);
          len = e[0] << 8 | e[1];
        } else if (len === 127) {
          const e = new DataView((await exact(8)).buffer);
          const hi = e.getUint32(0);
          if (hi > 2097151) throw new Fail(1009, "frame too large");
          len = hi * 2 ** 32 + e.getUint32(4);
        }
        if (opcode >= 8) {
          if (!fin || len > 125) throw new Fail(1002, "a fragmented or long control frame");
          const p = await exact(len);
          if (opcode === OP_PING) {
            if (state === "open") await write(OP_PONG, p).catch(noop);
          } else if (opcode === OP_CLOSE) {
            if (len === 1) throw new Fail(1002, "a close frame of one byte");
            const code = len >= 2 ? p[0] << 8 | p[1] : 1005;
            if (len >= 2 && !receivableCloseCode(code)) throw new Fail(1002, "an invalid close code");
            let reason;
            try {
              reason = decoder.decode(p.subarray(2));
            } catch {
              throw new Fail(1007, "a close reason that is not UTF-8");
            }
            if (state === "open") await write(OP_CLOSE, len >= 2 ? p.subarray(0, 2) : p).catch(noop);
            finish({ code, reason, wasClean: true }, true);
            return null;
          } else if (opcode !== OP_PONG) throw new Fail(1002, `unknown opcode ${opcode}`);
          continue;
        }
        if (opcode === OP_CONT) {
          if (op < 0) throw new Fail(1002, "a continuation frame with no message");
        } else if (opcode === OP_TEXT || opcode === OP_BINARY) {
          if (op >= 0) throw new Fail(1002, "a new message inside a fragmented one");
          op = opcode;
        } else throw new Fail(1002, `unknown opcode ${opcode}`);
        size += len;
        if (size > maxMessage) throw new Fail(1009, "message too large");
        if (len) parts.push(await exact(len));
        if (!fin) continue;
        const data = parts.length === 1 ? parts[0] : new Uint8Array(size);
        if (parts.length !== 1) {
          let off = 0;
          for (const p of parts) {
            data.set(p, off);
            off += p.length;
          }
        }
        const kind = op;
        op = -1;
        parts = [];
        size = 0;
        if (state !== "open") continue;
        if (kind === OP_BINARY) return data;
        try {
          return decoder.decode(data);
        } catch {
          throw new Fail(1007, "a text message that is not UTF-8");
        }
      }
    } catch (e) {
      if (e instanceof Fail && e.code !== 1006) fail(e.code, e.message);
      else abnormal();
      return null;
    }
  }
  const next = () => {
    reading ??= readMessage().finally(() => {
      reading = null;
    });
    return reading;
  };
  const messages = new ReadableStream({
    start(c) {
      ctrl = c;
    },
    async pull(c) {
      const m = await next();
      if (m === null) {
        try {
          c.close();
        } catch {
        }
        return;
      }
      c.enqueue(m);
    },
    cancel() {
      ctrl = null;
      ws.close();
    }
  }, { highWaterMark: 0 });
  const ws = {
    protocol,
    extensions: "",
    messages,
    closed,
    send(data) {
      if (state !== "open") return Promise.resolve();
      const bytes = typeof data === "string" ? enc.encode(data) : data;
      return write(typeof data === "string" ? OP_TEXT : OP_BINARY, bytes).catch(() => {
        abnormal();
      });
    },
    close(code, reason = "") {
      if (code !== void 0 && !sendableCloseCode(code)) throw new RangeError(`websocketOver: close code ${code} is not 1000 or 3000-4999`);
      if (enc.encode(reason).length > 123) throw new SyntaxError("websocketOver: close reason over 123 bytes");
      if (state !== "open") return;
      state = "closing";
      write(OP_CLOSE, closePayload(code ?? (reason ? 1e3 : void 0), reason)).catch(noop);
      closeTimer = setTimeout(abnormal, closeTimeout);
      void (async () => {
        while (await next() !== null) {
        }
      })();
    }
  };
  return ws;
}
export {
  Input,
  readHead,
  WebSocketHandshakeError,
  sendableCloseCode,
  websocketOver
};

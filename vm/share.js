// Live preview: friends open <random name>.gitshort.com, and the server (share.mjs) hands their connections to this tab,
// which takes them to one port of the VM. The link works while this tab is open.
const OPEN = 1, DATA = 2, END = 3, RESET = 4, MORE = 5, NAME = 6;
const WINDOW = 1 << 20, PIECE = 1 << 16;

/** `road` is where the server takes a tab; `connect` opens a port of the VM. */
export function sharing({ road, connect, note }) {
  const all = new Map(); // port -> { port, url, state, stop }
  const heard = new Set();
  const list = () => [...all.values()].map(({ port, url, state }) => ({ port, url, state }));
  const tell = () => { for (const one of heard) one(list()); };

  /** Shares a port; answers its link once friends can open it. */
  function start(port) {
    const had = all.get(port);
    if (had) return had.ready;
    let ws, given, timer, wait = 500, stopped = false;
    const one = { port, url: "", state: "starting" };
    all.set(port, one);
    one.ready = new Promise((resolve, reject) => {
      const dial = () => {
        const asked = new URLSearchParams({ port, ...(given && { name: given.name, key: given.key }) });
        ws = new WebSocket(`${location.origin.replace("http", "ws")}${road}?${asked}`);
        ws.binaryType = "arraybuffer";
        const pipes = new Map();
        ws.onmessage = ({ data }) => {
          const view = new DataView(data), kind = view.getUint8(0), id = view.getUint32(1), body = new Uint8Array(data, 5);
          if (kind === NAME) { given = JSON.parse(new TextDecoder().decode(body)); wait = 500; one.url = given.url; one.state = "live"; tell(); resolve(given.url); }
          else if (kind === OPEN) pipes.set(id, pipe(ws, id, port, () => pipes.delete(id)));
          else pipes.get(id)?.(kind, body);
        };
        ws.onclose = () => {
          for (const end of [...pipes.values()]) end(RESET);
          if (stopped) return;
          if (!given) { all.delete(port); tell(); return reject(new Error("The live preview could not start. Check your connection and try again.")); }
          // The same name again, so the link sent to friends goes on.
          one.state = "away"; tell();
          timer = setTimeout(dial, wait); wait = Math.min(wait * 2, 10_000);
        };
      };
      one.stop = () => { stopped = true; clearTimeout(timer); all.delete(port); ws.close(); tell(); reject(new Error("Stopped.")); };
      dial();
    });
    one.ready.catch(() => {});
    tell();
    return one.ready;
  }

  /** One friend's connection, both ways; answers what takes its frames. */
  function pipe(ws, id, port, gone) {
    const stop = new AbortController();
    let room = WINDOW, wake, over = false, sent = false, taken = false, writer;
    const say = (kind, body = new Uint8Array(0)) => {
      if (ws.readyState !== 1) return;
      const out = new Uint8Array(5 + body.length), view = new DataView(out.buffer);
      view.setUint8(0, kind); view.setUint32(1, id); out.set(body, 5); ws.send(out);
    };
    const end = (why) => {
      if (over) return;
      over = true; wake?.(); stop.abort(); gone();
      if (why !== undefined) say(RESET, new TextEncoder().encode(why));
    };
    const half = () => { if (sent && taken) end(); };
    const opened = connect(port, { signal: stop.signal });
    let last = opened.then(({ writable }) => { writer = writable.getWriter(); });
    const failed = (error) => { if (!over) note(`[preview] localhost:${port}: ${error.message}`); end(error.message); };
    last.catch(failed);
    void (async () => {
      const { readable } = await opened, reader = readable.getReader();
      stop.signal.addEventListener("abort", () => { void reader.cancel().catch(() => {}); void writer?.abort().catch(() => {}); });
      for (;;) {
        const { done, value } = await reader.read();
        if (over) return;
        if (done) break;
        for (let at = 0; at < value.length;) {
          while (room <= 0 && !over) await new Promise((r) => { wake = r; });
          if (over) return;
          const part = value.subarray(at, at + Math.min(room, PIECE));
          room -= part.length; at += part.length; say(DATA, part);
        }
      }
      say(END); sent = true; half();
    })().catch(failed);
    return (kind, body) => {
      if (kind === RESET) end();
      else if (kind === MORE) { room += new DataView(body.buffer, body.byteOffset).getUint32(0); wake?.(); }
      else if (kind === DATA) last = last.then(async () => { await writer.write(body); const size = new Uint8Array(4); new DataView(size.buffer).setUint32(0, body.length); say(MORE, size); });
      else if (kind === END) last = last.then(async () => { taken = true; half(); });
      last.catch(failed);
    };
  }

  return { start, stop: (port) => all.get(port)?.stop(), list, watch: (one) => { heard.add(one); return () => heard.delete(one); } };
}

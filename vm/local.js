// An app that runs in the VM, shown in an iframe: the pane asks for localhost:3000, and the frame gets one of the
// app origins (app1.gitshort.com, …), which is not this page's, so no app reaches the visitor's sign-in here.
// app/shell.js in the frame sends up what the app asks; it is answered here from the VM.
import { websocketOver } from "/_/vm/ws.js";

const LOCAL = /^http:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?::(\d+))?(?=[/?#]|$)/i;

export function localApps({ vm, origins, answer, closed, note }) {
  const given = new Map(); // origin -> { port, jar, at }: which port of the VM it shows
  const frames = new Map(); // a frame's window -> what is in it

  /** The origin that shows `port`: the one it has, a free one, or the one longest unused. */
  function originOf(port) {
    let origin = origins.find((o) => given.get(o)?.port === port) ?? origins.find((o) => !given.has(o));
    if (!origin) {
      const open = new Set([...frames.values()].map((f) => f.origin));
      const old = [...given].filter(([o]) => !open.has(o)).sort((a, b) => a[1].at - b[1].at)[0];
      if (!old) return;
      origin = old[0];
      given.delete(origin);
    }
    if (!given.has(origin)) given.set(origin, { port, jar: new Map() });
    given.get(origin).at = Date.now();
    return origin;
  }

  const portOf = (asked, app) => {
    const port = asked.port ?? app.port;
    if (!Number.isInteger(port) || port < 1 || port > 65535 || closed(port)) throw new Error(`localhost:${port} is not open here.`);
    return port;
  };

  async function fetched(asked, app, to) {
    let port;
    try { port = portOf(asked, app); } catch (error) { to.postMessage({ mine: true }); to.postMessage({ error: error.message }); return; }
    const at = `http://localhost:${port}`, own = `http://localhost:${app.port}`;
    const headers = asked.headers.filter(([name]) => !/^(cookie|origin|referer|user-agent|accept-encoding)$/i.test(name));
    const cookies = new Map([...asked.cookies, ...app.jar]);
    if (cookies.size) headers.push(["cookie", [...cookies].map(([k, v]) => `${k}=${v}`).join("; ")]);
    // The app's server sees the address it was started on.
    if (asked.port !== undefined || (asked.method !== "GET" && asked.method !== "HEAD")) headers.push(["origin", own]);
    if (asked.from) headers.push(["referer", own + asked.from]);
    headers.push(["user-agent", navigator.userAgent], ["accept-encoding", "identity"]);
    await answer({ ...asked, headers }, to, {
      port,
      head: (list) => list.map(([name, value]) => {
        if (/^set-cookie$/i.test(name)) keep(app.jar, value);
        if (!/^location$/i.test(name)) return [name, value];
        const to = new URL(value, at + asked.path);
        return [name, to.origin === at || (LOCAL.test(to.href) && Number(to.port || 80) === app.port) ? to.pathname + to.search + to.hash : to.href];
      }),
      failed: () => `Nothing answers on localhost:${port} yet.`,
    });
  }

  async function socket(asked, app, to) {
    const stop = new AbortController();
    let ws;
    const waiting = [];
    to.onmessage = ({ data }) => {
      if (data.close) { if (ws) ws.close(data.close.code, data.close.reason); else stop.abort(); }
      else if (ws) void ws.send(data.data); else waiting.push(data.data);
    };
    try {
      const port = portOf(asked, app);
      const cookie = [...app.jar].map(([k, v]) => `${k}=${v}`).join("; ");
      ws = await websocketOver((p, o) => vm.connect(p, o), `ws://127.0.0.1:${port}${asked.path}`, { protocols: asked.protocols, signal: stop.signal, headers: { Origin: `http://localhost:${app.port}`, ...(cookie && { Cookie: cookie }) } });
    } catch (error) {
      note(`[app socket] ${error.message}`);
      return to.postMessage({ close: { code: 1006, reason: "", wasClean: false }, failed: true });
    }
    to.postMessage({ open: true, protocol: ws.protocol });
    for (const data of waiting) void ws.send(data);
    const reader = ws.messages.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      to.postMessage({ data: value });
    }
    to.postMessage({ close: await ws.closed });
  }

  addEventListener("message", ({ data, origin, source, ports }) => {
    const frame = frames.get(source), said = data?.gitshort;
    if (!frame || frame.origin !== origin || !said) return;
    const app = given.get(origin);
    if (said.fetch && ports[0]) void fetched(said.fetch, app, ports[0]);
    else if (said.socket && ports[0]) void socket(said.socket, app, ports[0]);
    else if (said.ready) { frame.ready = true; frame.go({ open: frame.path }); }
    else if (said.failed) frame.told({ failed: `The app's frame did not start: ${said.failed}` });
    else if (said.at) frame.told({ ...said.at, url: `http://localhost:${app.port}${said.at.path}` });
  });

  /** Shows `url` in `element`; `told` hears where it goes. */
  return function show(element, url, told) {
    let iframe, frame;
    const load = (url) => {
      const [all, , port] = LOCAL.exec(url);
      const origin = originOf(Number(port ?? 80)), path = url.slice(all.length).replace(/^(?!\/)/, "/");
      if (!origin) return told({ failed: `${origins.length} apps are open already. Close one of their tabs first.` });
      if (frame?.origin === origin) { frame.path = path; if (frame.ready) frame.go({ open: path }); return; }
      close();
      iframe = document.createElement("iframe");
      iframe.title = `localhost:${port ?? 80}`;
      iframe.style.cssText = "position:absolute;inset:0;width:100%;height:100%;border:0;background:#fff";
      iframe.allow = "clipboard-read; clipboard-write; fullscreen; cross-origin-isolated";
      // The app cannot take this page elsewhere.
      iframe.sandbox = "allow-scripts allow-same-origin allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox allow-downloads";
      iframe.src = `${origin}/__gitshort/`;
      element.append(iframe);
      const { contentWindow } = iframe;
      frame = { origin, path, told, go: (act) => contentWindow.postMessage({ gitshort: act }, origin) };
      frames.set(contentWindow, frame);
      frame.gone = () => frames.delete(contentWindow);
    };
    const close = () => { frame?.gone(); iframe?.remove(); frame = iframe = undefined; };
    load(url);
    return { load, close, go: (act) => frame?.go(act) };
  };
}

/** Keeps what a Set-Cookie line says for the app's next requests. */
function keep(jar, line) {
  const [pair, ...rest] = line.split(";"), eq = pair.indexOf("=");
  if (eq < 1) return;
  const name = pair.slice(0, eq).trim(), said = rest.join(";");
  const age = /max-age\s*=\s*(-?\d+)/i.exec(said), until = /expires\s*=\s*([^;]+)/i.exec(said);
  if (age ? Number(age[1]) <= 0 : until && Date.parse(until[1]) <= Date.now()) jar.delete(name);
  else if (/httponly/i.test(said)) jar.set(name, pair.slice(eq + 1).trim());
}

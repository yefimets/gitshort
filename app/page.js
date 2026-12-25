// First in every page of an app: its WebSockets to its own server, as a dev server's reloads, open in the VM.
{
  const Native = window.WebSocket, LOCAL = /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])$/;
  /** The frame around the app (shell.js), however deep this page is in it. */
  const shell = () => { for (let w = window; ; w = w.parent) { try { if (w.gitshortSocket) return w; } catch { return; } if (w === w.parent) return; } };
  /** In a tab of its own there is no frame around: the service worker hands the socket to the one in the open GitShort tab. */
  const worker = () => { const it = navigator.serviceWorker?.controller; return it && { gitshortSocket: (asked, port) => it.postMessage({ appSocket: asked }, [port]) }; };
  class VMSocket extends EventTarget {
    static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3;
    CONNECTING = 0; OPEN = 1; CLOSING = 2; CLOSED = 3;
    readyState = 0; bufferedAmount = 0; protocol = ""; extensions = ""; binaryType = "blob";
    onopen = null; onmessage = null; onerror = null; onclose = null;
    #port;
    constructor(url, protocols) {
      const at = new URL(url, location.href);
      at.protocol = at.protocol.replace("http", "ws");
      const own = at.host === location.host, frame = (own || LOCAL.test(at.hostname)) && (shell() ?? worker());
      if (!frame) return protocols === undefined ? new Native(url) : new Native(url, protocols);
      super();
      this.url = at.href;
      for (const type of ["open", "message", "error", "close"]) this.addEventListener(type, (e) => this[`on${type}`]?.(e));
      const { port1, port2 } = new MessageChannel();
      this.#port = port1;
      port1.onmessage = ({ data }) => {
        if (this.readyState === 3) return;
        if (data.open) { this.protocol = data.protocol; this.readyState = 1; this.dispatchEvent(new Event("open")); }
        else if (data.close) { this.readyState = 3; if (data.failed) this.dispatchEvent(new Event("error")); this.dispatchEvent(new CloseEvent("close", data.close)); port1.close(); }
        else this.dispatchEvent(new MessageEvent("message", { data: typeof data.data === "string" ? data.data : this.binaryType === "blob" ? new Blob([data.data]) : data.data.slice().buffer, origin: at.origin }));
      };
      frame.gitshortSocket({ port: own ? undefined : Number(at.port || 80), path: at.pathname + at.search, protocols: protocols === undefined ? undefined : [].concat(protocols) }, port2);
    }
    send(data) {
      if (this.readyState === 0) throw new DOMException("Still in CONNECTING state.", "InvalidStateError");
      if (this.readyState !== 1) return;
      if (data instanceof Blob) return void data.arrayBuffer().then((all) => this.send(all));
      if (data instanceof ArrayBuffer) data = new Uint8Array(data.slice(0));
      else if (ArrayBuffer.isView(data)) data = new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice();
      this.#port.postMessage({ data });
    }
    close(code, reason) {
      if (this.readyState >= 2) return;
      this.readyState = 2;
      this.#port.postMessage({ close: { code, reason } });
    }
  }
  window.WebSocket = VMSocket;
}

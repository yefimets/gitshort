// Banda's own worker (pushes), and the road of the engine's files into the VM:
// /b (bytes), /p (pages) and /u (uploads) are answered by the tab that runs it.
importScripts("/_/web/banda-sw.js");
const ROADS = /^\/[bpu]\/[0-9a-f]{64}(\/|$)/; // a token of the engine's, never a repository
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (url.origin === location.origin && ROADS.test(url.pathname)) event.respondWith(intoVM(event, url.pathname + url.search));
});
async function intoVM(event, path) {
  const { request } = event;
  const tabs = (await self.clients.matchAll({ type: "window", includeUncontrolled: true })).filter((c) => c.frameType !== "nested");
  const body = request.method === "GET" || request.method === "HEAD" ? undefined : await request.arrayBuffer();
  let finish;
  event.waitUntil(new Promise((r) => { finish = r; }));
  return new Promise((resolve) => {
    let into, port;
    const none = setTimeout(() => { resolve(new Response("No open tab runs this.", { status: 502 })); finish(); }, 3000);
    const stream = new ReadableStream({
      start: (c) => { into = c; },
      pull: () => port?.postMessage("more"),
      cancel: () => { port?.postMessage("stop"); finish(); },
    });
    const heard = (from, data) => {
      if (data.mine) { if (!port) { port = from; clearTimeout(none); } return; }
      if (from !== port) return;
      if (data.status) {
        const headers = new Headers(data.headers);
        headers.delete("content-encoding");
        headers.set("cross-origin-embedder-policy", "require-corp");
        headers.set("cross-origin-resource-policy", "same-origin");
        const empty = [204, 205, 304].includes(data.status) || request.method === "HEAD";
        resolve(new Response(empty ? null : stream, { status: data.status, headers }));
      } else if (data.chunk) into.enqueue(data.chunk);
      else if (data.end) { into.close(); finish(); }
      else if (data.error) { resolve(new Response(data.error, { status: 502 })); try { into.error(new Error(data.error)); } catch {} finish(); }
    };
    for (const tab of tabs) {
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = ({ data }) => heard(port1, data);
      tab.postMessage({ bandaFetch: { method: request.method, path, headers: [...request.headers], body } }, [port2]);
    }
  });
}

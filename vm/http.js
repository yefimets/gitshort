// One HTTP/1.1 request over a connection into the VM. vm.fetch() goes through the browser's own Request and Response,
// which drop Cookie, Origin and Set-Cookie: an app's sign-in needs all three.
import { Input, readHead } from "/_/vm/ws.js";

const HOP = /^(host|connection|keep-alive|te|transfer-encoding|content-length|upgrade|expect)$/i;

/** Answers { status, headers: [name, value][], body: ReadableStream | null }. */
export async function httpOver(connect, port, { method, path, headers, body, signal }) {
  const { readable, writable } = await connect(port, { signal });
  const reader = readable.getReader(), writer = writable.getWriter();
  const end = () => { void reader.cancel().catch(() => {}); void writer.abort().catch(() => {}); };
  signal?.addEventListener("abort", end, { once: true });
  try {
    const bytes = body && new Uint8Array(body);
    const lines = [`${method} ${path} HTTP/1.1`, `host: localhost:${port}`, "connection: close"];
    for (const [name, value] of headers) if (!HOP.test(name)) lines.push(`${name}: ${String(value).replace(/[\r\n]+/g, " ")}`);
    if (bytes || !/^(GET|HEAD)$/.test(method)) lines.push(`content-length: ${bytes?.length ?? 0}`);
    // Not awaited: a server may answer before it has read all of a big body.
    const sent = (async () => { await writer.write(new TextEncoder().encode(`${lines.join("\r\n")}\r\n\r\n`)); for (let i = 0; bytes && i < bytes.length; i += 65536) await writer.write(bytes.subarray(i, i + 65536)); })();
    sent.catch(() => {});
    const input = new Input(reader);
    let head = await readHead(input);
    while (head.status < 200) head = await readHead(input); // 103 and the like
    const get = (name) => head.headers.find(([n]) => n === name)?.[1];
    if (method === "HEAD" || head.status === 204 || head.status === 304) { end(); return { ...head, body: null }; }
    const chunked = /chunked/i.test(get("transfer-encoding") ?? ""), length = get("content-length");
    let left = chunked ? 0 : length === undefined ? Infinity : Number(length), first = true;
    const stream = new ReadableStream({
      async pull(out) {
        try {
          if (chunked && !left) {
            if (!first) await input.readLine(16);
            first = false;
            left = parseInt(await input.readLine(4096), 16);
            if (!(left > 0)) { if (left !== 0) throw new Error("the answer broke off"); out.close(); return end(); }
          }
          if (!left) { out.close(); return end(); }
          if (!input.buffered && !(await input.more())) {
            if (left !== Infinity) throw new Error("the answer broke off");
            out.close(); return end();
          }
          const part = input.take(Math.min(left, 65536));
          left -= part.length;
          out.enqueue(part.slice()); // its own bytes: they are sent on to another thread
        } catch (error) { end(); out.error(error); }
      },
      cancel: end,
    });
    return { ...head, body: stream };
  } catch (error) { end(); throw error; }
}

// The frame around an app that runs in the VM, on an origin of its own (app1.gitshort.com): it hands the app's requests,
// which sw.js catches, to the GitShort page above, which has the VM. The app is the frame in it, on the same origin.
const HOME = document.querySelector('meta[name="gitshort"]').content;
const app = document.getElementById("app");
const up = (data, move = []) => parent.postMessage({ gitshort: data }, HOME, move);

// From sw.js, and from page.js in the app: each brings the port its answer goes to.
navigator.serviceWorker.addEventListener("message", ({ data, ports }) => { if (data?.appFetch) up({ fetch: data.appFetch }, [ports[0]]); else if (data?.appSocket) up({ socket: data.appSocket }, [ports[0]]); });
navigator.serviceWorker.startMessages();
window.gitshortSocket = (asked, port) => up({ socket: asked }, [port]);

let was = "";
/** Where the app is, for the pane's address and buttons. */
function tell(loading = false) {
  let at; try { at = app.contentWindow.location; if (at.origin !== location.origin) return; } catch { return; }
  const nav = app.contentWindow.navigation;
  const now = { path: at.pathname + at.search + at.hash, title: app.contentDocument.title, back: !!nav?.canGoBack, forward: !!nav?.canGoForward, loading };
  if (JSON.stringify(now) !== was) { was = JSON.stringify(now); up({ at: now }); }
}
app.addEventListener("load", () => tell());
setInterval(tell, 500);

addEventListener("message", ({ data, origin, source }) => {
  if (origin !== HOME || source !== parent) return;
  const win = app.contentWindow, act = data?.gitshort;
  if (act?.open) app.src = act.open;
  // By the frame's own history: history.back() could take the whole page away.
  else if (act === "back" && win.navigation?.canGoBack) win.navigation.back();
  else if (act === "forward" && win.navigation?.canGoForward) win.navigation.forward();
  else if (act === "reload") win.location.reload();
});

try {
  await navigator.serviceWorker.register("/__gitshort/sw.js", { scope: "/" });
  await navigator.serviceWorker.ready;
  up({ ready: true });
} catch (error) { up({ failed: error.message }); }

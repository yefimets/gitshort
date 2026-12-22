// The end of the GitHub sign-in window: tells the IDE's tab, then closes.
const room = new BroadcastChannel("gitshort-github");
room.postMessage("changed");
setTimeout(() => window.close(), 300);

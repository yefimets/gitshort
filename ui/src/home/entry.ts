import { Effect } from 'effect';
import { Runtime } from 'foldkit';
import '@fontsource-variable/inter/opsz.css';
import '../fluid/tailwind.css';
import './home.css';
import { Flags, Model, init, update, view, type Flags as Told } from './main';
import { pathOf } from './repo';

/** What the server, the address and this browser say as the page opens. */
function told(): Told {
  const config: { code?: boolean; wants?: string; lost?: boolean } = JSON.parse(document.getElementById('config')?.textContent ?? '{}');
  const note = { text: '', status: 'info' as 'info' | 'warning' };
  const moved = new URLSearchParams(location.search).get('moved');
  if (moved) { note.text = `${moved.slice(0, 120)} is open in your other tab now.`; history.replaceState(null, '', '/'); }
  else if (config.lost) note.text = 'That address is not a GitHub repository. It should look like gitshort.com/owner/repo.';
  const repo = config.wants?.slice(1) ?? '';
  if (repo) note.text = `Enter the access code to open ${repo}.`;
  const cannot = !window.crossOriginIsolated || typeof WebAssembly !== 'object' || typeof (WebAssembly as { Suspending?: unknown }).Suspending !== 'function';
  if (/Mobi|Android|iPhone|iPad/.test(navigator.userAgent)) Object.assign(note, { text: 'GitShort needs a computer: the Linux machine it starts is too big for a phone.', status: 'warning' });
  else if (cannot) Object.assign(note, { text: 'This browser cannot run the Linux machine. Use a current Chrome or Edge.', status: 'warning' });
  let recent: string[] = [];
  try { recent = (JSON.parse(localStorage.getItem('repos') ?? '[]') as unknown[]).filter((name): name is string => typeof name === 'string' && !!pathOf(name)); } catch {}
  return { code: !!config.code, repo, note, recent };
}

Runtime.run(Runtime.makeApplication({ Model, Flags, container: document.getElementById('app'), init, update, view }), { flags: Effect.sync(told) });

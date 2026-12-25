// What GitShort draws on the IDE's page, for vm/host.js.
import '../fluid/tailwind.css';
import './ide.css';
import { boot as drawBoot } from './boot';
import { corner as drawCorner, type Deps } from './corner';

const root = (id: string, cls: string) => {
  const outer = document.createElement('div'), inner = document.createElement('div');
  outer.className = `gs-ui ${cls}`;
  inner.id = id;
  outer.append(inner);
  document.body.append(outer);
  return inner;
};
/** Always dark: Banda's own theme is not known yet. */
export const boot = (onAct: () => void) => drawBoot(root('gs-boot', 'dark'), onAct);
export const corner = (deps: Deps) => drawCorner(root('gs-corner', ''), deps);

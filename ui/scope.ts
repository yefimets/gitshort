// The IDE's page is Banda's, whose theme has the same names as Fluid's (--background, --border, .dark). So all of
// Fluid's CSS there is put under .gs-ui, the root of what GitShort draws, and none of it reaches Banda.
import postcss, { type Rule } from 'postcss';

const ROOT = '.gs-ui';

function under(selector: string): string[] {
  const s = selector.trim();
  // The page's own state, which nothing here sets.
  if (/^(html|body|:root)\[/.test(s) || /^html\.transitioning/.test(s)) return [];
  if ([':root', ':host', '.light', 'html', 'body'].includes(s)) return [ROOT];
  if (s === '.dark') return [`.dark ${ROOT}`, `${ROOT}.dark`];
  if (s === '*') return [ROOT, `${ROOT} *`];
  if (/^::?(before|after|backdrop|selection|-webkit-scrollbar|file-selector-button)/.test(s)) return [`${ROOT} ${s}`];
  return [`${ROOT} ${s}`];
}

export function scope(css: string): string {
  const root = postcss.parse(css);
  root.walkAtRules('font-face', (at) => void at.remove());
  // Banda says what is dark by a class; the system's own setting would fight it.
  root.walkAtRules('media', (at) => { if (/prefers-color-scheme/.test(at.params)) at.remove(); });
  root.walkRules((rule: Rule) => {
    const parent = rule.parent;
    if (parent?.type === 'atrule' && /keyframes$/.test((parent as postcss.AtRule).name)) return;
    if (parent?.type === 'rule') return; // nested: under its parent already
    const selectors = [...new Set(rule.selectors.flatMap(under))];
    if (selectors.length) rule.selectors = selectors; else rule.remove();
  });
  return root.toString();
}

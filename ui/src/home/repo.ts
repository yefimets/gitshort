/** owner/repo, and a branch, of whatever was pasted: a link, an ssh address or the name alone. */
export function pathOf(typed: string): string | undefined {
  const bare = typed.trim().replace(/^git\+/, '').replace(/^(https?|ssh|git):\/+/, '').replace(/^git@/, '').replace(/^(www\.)?(github|gitshort)\.com[/:]/, '').replace(/^\/+/, '').replace(/[?#].*$/, '');
  const m = /^([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([\w.-]{1,100}?)(?:\.git)?(?:\/(.*))?$/.exec(bare);
  if (!m) return;
  const branch = /^tree\/([\w][\w./+-]*?)\/?$/.exec(m[3] ?? '')?.[1];
  return `/${m[1]}/${m[2]}${branch ? `/tree/${branch}` : ''}`;
}

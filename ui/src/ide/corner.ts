// The end of the window's top bar: who works on the repository, what is new in it, Live preview, Invite and Publish.
// Live preview shows the running app to friends (vm/share.js) and needs no sign-in. The rest is GitHub's own: people,
// invitations, commits, pull requests and who sees the repository. GitShort keeps none of it.
import { Effect, Queue, Schema, Stream } from 'effect';
import { Command, Mount, Runtime, type Update } from 'foldkit';
import type { Html, HtmlBuilder } from 'foldkit/html';
import { defineMessageUnion } from 'foldkit/message';
import * as Button from '../fluid/components/button';
import * as Checkbox from '../fluid/components/checkbox';
import * as Field from '../fluid/components/field';
import * as Input from '../fluid/components/input';
import * as Tabs from '../fluid/components/tabs';
import { mountHover } from '../fluid/fluid-hover/engine';
import { Access, App, Shared, Changed, Look, Me, News, Problem, Target, ago, problem, type Need, type Person } from './data';

type Git = Readonly<{
  look: () => Promise<Look>;
  hidden: () => Promise<boolean>;
  target: (hidden: boolean, workflows: boolean) => Promise<Target>;
  commit: (me: Me, name: string, message: string, paths: readonly string[]) => Promise<unknown>;
  push: (to: Target, name: string, base: string) => Promise<void>;
}>;
export type Deps = Readonly<{
  owner: string; repo: string;
  note: (line: string) => void;
  get: (path: string) => Promise<unknown>;
  post: (path: string, body: unknown) => Promise<unknown>;
  publishing: Git;
  preview?: Readonly<{
    running: () => Promise<readonly App[]>;
    start: (port: number) => Promise<string>;
    stop: (port: number) => void;
    list: () => readonly Shared[];
    watch: (heard: (all: readonly Shared[]) => void) => () => void;
  }> | undefined;
}>;

const EVERY = 120_000; // how often updates are asked for, while the page is looked at

const Panel = Schema.Literals(['updates', 'preview', 'share', 'publish']);
type Panel = typeof Panel.Type;
const Said = Schema.Struct({ text: Schema.String, wrong: Schema.Boolean });
/** Where publishing is: the panel shows one of these. */
const Step = Schema.Literals(['menu', 'looking', 'form', 'target', 'commit', 'push', 'done', 'failed']);

const Model = Schema.Struct({
  me: Me,
  known: Schema.Boolean, // whether GitHub's sign-in was asked for yet
  open: Schema.NullOr(Panel),
  signing: Schema.NullOr(Schema.Struct({ panel: Panel, needs: Schema.String, blocked: Schema.Boolean })),
  problem: Schema.NullOr(Schema.Struct({ panel: Panel, error: Problem })),
  news: Schema.NullOr(News),
  seen: Schema.String, // commits up to here are not new
  since: Schema.String, // what was new as the panel opened
  replying: Schema.Boolean,
  apps: Schema.NullOr(Schema.Array(App)), // what runs in the VM; none before it was looked at
  round: Schema.Number, // which opening of the panel looks for them
  shared: Schema.Array(Shared), // what friends can open now
  copied: Schema.Number, // the port whose link was just copied
  access: Schema.NullOr(Access),
  asked: Schema.Boolean, // access was answered, if only that nothing is shared
  changing: Schema.Boolean,
  said: Schema.NullOr(Said),
  login: Schema.String,
  role: Schema.String,
  roles: Tabs.Model,
  sees: Tabs.Model,
  wants: Schema.NullOr(Schema.Boolean), // private or not, before it is confirmed
  sure: Schema.String, // who a second click removes
  step: Step,
  look: Schema.NullOr(Look),
  hidden: Schema.Boolean, // to a private copy, not the public fork
  hiding: Tabs.Model,
  files: Schema.Array(Changed),
  branch: Schema.String,
  message: Schema.String,
  target: Schema.NullOr(Target),
});
type Model = typeof Model.Type;

const Message = defineMessageUnion({
  Toggled: { panel: Panel },
  Closed: { refocus: Schema.Boolean },
  Done: {},
  // the sign-in
  Known: { me: Me, changed: Schema.Boolean },
  SignIn: { panel: Panel, needs: Schema.String },
  Signing: { blocked: Schema.Boolean },
  SignOut: {},
  Again: { panel: Panel },
  Failed: { panel: Panel, error: Problem },
  // updates
  Due: {},
  GotNews: { news: News },
  Replied: { invitation: Schema.Number, yes: Schema.Boolean },
  // live preview
  GotApps: { round: Schema.Number, apps: Schema.Array(App) },
  SharedNow: { shared: Schema.Array(Shared) },
  Start: { port: Schema.Number },
  Started: {},
  Stop: { port: Schema.Number },
  Copy: { port: Schema.Number },
  Copied: { port: Schema.Number },
  // share
  GotAccess: { access: Schema.NullOr(Access), said: Schema.String },
  LoginTyped: { value: Schema.String },
  Roles: { message: Tabs.Message },
  Invited: {},
  Asked: { key: Schema.String },
  Removed: { login: Schema.String, invitation: Schema.optional(Schema.Number) },
  Sees: { message: Tabs.Message },
  Unwanted: {},
  Confirmed: {},
  // publish
  GotLook: { look: Look },
  BranchTyped: { value: Schema.String },
  MessageTyped: { value: Schema.String },
  Ticked: { path: Schema.String, on: Schema.Boolean },
  Hiding: { message: Tabs.Message },
  Submitted: {},
  Targeted: { target: Target },
  Committed: {},
  Pushed: {},
});
type Message = typeof Message.Type;

const NEED = { invite: 'invited you to', review: 'asks for your review:', assigned: 'Assigned to you:', merge: 'wants to merge:' };
const ROLE: Record<string, string> = { admin: 'Admin', maintain: 'Can edit', push: 'Can edit', write: 'Can edit', triage: 'Can view', pull: 'Can view', read: 'Can view' };
const BUTTON: Record<Panel, string> = { updates: 'gs-bell', preview: 'gs-preview', share: 'gs-share', publish: 'gs-publish' };
const PUBLIC = 'public', PRIVATE = 'private';

export function corner(container: HTMLElement, deps: Deps) {
  const { owner, repo, note, publishing, preview } = deps;
  const here = `owner=${encodeURIComponent(owner)}&repo=${encodeURIComponent(repo)}`;
  const SEEN = `gitshort-seen ${owner}/${repo}`.toLowerCase();
  // Of this browser. The first look starts it, so old commits never count.
  const seenBefore = () => { try { const at = localStorage.getItem(SEEN) ?? new Date().toISOString(); localStorage.setItem(SEEN, at); return at; } catch { return ''; } };
  let asked = 0; // when updates were asked for last

  // ---- commands ---------------------------------------------------------------------------

  /** Asks something for a panel; what goes wrong is shown there. */
  const trying = <A>(panel: Panel, run: () => Promise<A>) => Effect.promise(() => run().catch((error: unknown) => {
    const what = problem(error);
    note(`[${panel}] ${what.message}`);
    return Message.Failed({ panel, error: what });
  }));
  const access = async () => { const it = (await deps.get(`access?${here}${(await publishing.hidden().catch(() => false)) ? '&private' : ''}`)) as Partial<Access>; return it.repo ? (it as Access) : null; };
  const news = async () => {
    asked = Date.now();
    const got = (await deps.get(`updates?${here}`)) as News;
    // Git lets a commit have no date; one such must not cost the whole list.
    const dated = <T extends { at?: string }>(all: readonly T[]) => all.map((one) => ({ ...one, at: one.at ?? '' }));
    return Message.GotNews({ news: { needs: dated(got.needs), commits: dated(got.commits) } });
  };

  const Who = Command.define('Who', { args: { changed: Schema.Boolean, me: Me }, messages: [Message.Known], execute: ({ changed, me }) => Effect.promise(async () => Message.Known({ me: ((await deps.get('me').catch(() => me)) ?? {}) as Me, changed })) });
  const LoadNews = Command.define('LoadNews', { args: { force: Schema.Boolean }, messages: [Message.GotNews, Message.Failed, Message.Done], execute: ({ force }) => trying('updates', async () => (!force && Date.now() - asked < 15_000 ? Message.Done() : news())) });
  const LoadIfDue = Command.define('LoadIfDue', { messages: [Message.GotNews, Message.Failed, Message.Done], execute: Effect.suspend(() => trying('updates', async () => (document.hidden || Date.now() - asked < EVERY ? Message.Done() : news()))) });
  const Seen = Command.define('Seen', { args: { at: Schema.String }, messages: [Message.Done], execute: ({ at }) => Effect.sync(() => { try { localStorage.setItem(SEEN, at); } catch {} return Message.Done(); }) });
  const Reply = Command.define('Reply', { args: { invitation: Schema.Number, yes: Schema.Boolean }, messages: [Message.GotNews, Message.Failed], execute: (body) => trying('updates', async () => { await deps.post('reply', body); return news(); }) });
  const FindApps = Command.define('FindApps', { args: { round: Schema.Number, wait: Schema.Number }, messages: [Message.GotApps, Message.Failed], execute: ({ round, wait }) => trying('preview', async () => { await new Promise((done) => setTimeout(done, wait)); return Message.GotApps({ round, apps: (await preview?.running()) ?? [] }); }) });
  const StartPreview = Command.define('StartPreview', { args: { port: Schema.Number }, messages: [Message.Started, Message.Failed], execute: ({ port }) => trying('preview', async () => { await preview?.start(port); return Message.Started(); }) });
  const StopPreview = Command.define('StopPreview', { args: { port: Schema.Number }, messages: [Message.Done], execute: ({ port }) => Effect.sync(() => { preview?.stop(port); return Message.Done(); }) });
  const CopyLink = Command.define('CopyLink', { args: { port: Schema.Number, url: Schema.String }, messages: [Message.Copied, Message.Done], execute: ({ port, url }) => Effect.promise(async () => {
    try { await navigator.clipboard.writeText(url); return Message.Copied({ port }); }
    catch { const field = document.getElementById(`gs-link-${port}`); if (field instanceof HTMLInputElement) { field.focus(); field.select(); } return Message.Done(); }
  }) });
  const LoadAccess = Command.define('LoadAccess', { messages: [Message.GotAccess, Message.Failed], execute: Effect.suspend(() => trying('share', async () => Message.GotAccess({ access: await access(), said: '' }))) });
  const Change = Command.define('Change', {
    args: { path: Schema.String, body: Schema.Unknown, said: Schema.String, waits: Schema.String },
    messages: [Message.GotAccess, Message.Failed],
    execute: ({ path, body, said, waits }) => trying('share', async () => {
      const got = (await deps.post(path, body)) as { waits?: boolean };
      return Message.GotAccess({ access: await access(), said: got.waits ? waits : said });
    }),
  });
  const SignInWindow = Command.define('SignInWindow', { args: { needs: Schema.String }, messages: [Message.Signing], execute: ({ needs }) => Effect.sync(() => {
    // A window of its own: leaving this page would stop the VM.
    return Message.Signing({ blocked: !window.open(`/_/github/login${needs ? `?${needs}` : ''}`, '_blank', 'popup,width=620,height=760') });
  }) });
  const Logout = Command.define('Logout', { messages: [Message.Known], execute: Effect.promise(async () => { await deps.post('logout', {}).catch(() => {}); return Message.Known({ me: {}, changed: true }); }) });
  const LookAt = Command.define('LookAt', { messages: [Message.GotLook, Message.Failed], execute: Effect.suspend(() => trying('publish', async () => Message.GotLook({ look: await publishing.look() }))) });
  const FindTarget = Command.define('FindTarget', { args: { hidden: Schema.Boolean, workflows: Schema.Boolean }, messages: [Message.Targeted, Message.Failed], execute: ({ hidden, workflows }) => trying('publish', async () => {
    const target = await publishing.target(hidden, workflows);
    // Never sent where others see it when private was asked.
    if (hidden && !target.private) throw new Error('GitHub gave no private repository, so nothing was sent.');
    return Message.Targeted({ target });
  }) });
  const Save = Command.define('Save', { args: { me: Me, name: Schema.String, message: Schema.String, paths: Schema.Array(Schema.String) }, messages: [Message.Committed, Message.Failed], execute: ({ me, name, message, paths }) => trying('publish', async () => { await publishing.commit(me, name, message, paths); return Message.Committed(); }) });
  const Push = Command.define('Push', { args: { target: Target, name: Schema.String, base: Schema.String }, messages: [Message.Pushed, Message.Failed], execute: ({ target, name, base }) => trying('publish', async () => { await publishing.push(target, name, base); return Message.Pushed(); }) });
  const Focus = Command.define('Focus', { args: { id: Schema.String }, messages: [Message.Done], execute: ({ id }) => Effect.promise(async () => {
    // What is focused may only be drawn by the next frame.
    await new Promise((done) => { requestAnimationFrame(() => requestAnimationFrame(done)); setTimeout(done, 100); });
    document.getElementById(id)?.focus();
    return Message.Done();
  }) });

  // ---- mounts -----------------------------------------------------------------------------

  const listening = (listen: (tell: (message: Message) => void, element: HTMLElement, signal: AbortSignal) => void) => (element: Element) =>
    Stream.callback<Message>((queue) => Effect.acquireRelease(
      Effect.sync(() => { const stop = new AbortController(); listen((message) => void Queue.offerUnsafe(queue, message), element as HTMLElement, stop.signal); return stop; }),
      (stop) => Effect.sync(() => stop.abort()),
    ));
  /** While the corner is there: the bar makes room for it, updates are asked for, and the sign-in window is heard. */
  const Bar = Mount.defineStream('Bar', { messages: [Message.Due, Message.Known, Message.SharedNow, Message.Done], execute: ({ element }) => listening((tell, bar, signal) => {
    const size = new ResizeObserver(() => document.documentElement.style.setProperty('--gs-bar', `${bar.offsetWidth + 14}px`));
    size.observe(bar);
    const every = setInterval(() => tell(Message.Due()), 15_000);
    document.addEventListener('visibilitychange', () => tell(Message.Due()), { signal });
    const room = new BroadcastChannel('gitshort-github');
    room.onmessage = async () => tell(Message.Known({ me: ((await deps.get('me').catch(() => ({}))) ?? {}) as Me, changed: true }));
    const unwatch = preview?.watch((shared) => tell(Message.SharedNow({ shared })));
    signal.addEventListener('abort', () => { unwatch?.(); size.disconnect(); clearInterval(every); room.close(); });
  })(element) as Stream.Stream<typeof Message.Due.Type | typeof Message.Known.Type | typeof Message.SharedNow.Type | typeof Message.Done.Type> });
  /** While a panel is open: it has the focus, and a click elsewhere or Escape closes it. */
  const Opened = Mount.defineStream('Opened', { messages: [Message.Closed, Message.Done], execute: ({ element }) => listening((tell, panel, signal) => {
    panel.focus();
    document.addEventListener('pointerdown', (event) => { if (!(event.target instanceof Element && event.target.closest('#gs-panel,#gs-bar'))) tell(Message.Closed({ refocus: false })); }, { signal, capture: true });
    // A panel drawn anew can lose the focus to the page; Escape closes it still.
    document.addEventListener('keydown', (event) => {
      const at = document.activeElement;
      if (event.key !== 'Escape' || !(at === document.body || at?.closest('#gs-panel,#gs-bar'))) return;
      event.stopPropagation(); tell(Message.Closed({ refocus: true }));
    }, { signal, capture: true });
    // The window's own shortcuts do not take what is typed here.
    for (const type of ['keydown', 'keyup', 'keypress']) panel.addEventListener(type, (event) => event.stopPropagation(), { signal });
  })(element) as Stream.Stream<typeof Message.Closed.Type | typeof Message.Done.Type> });
  const Hover = Mount.define('Hover', { messages: [Message.Done], execute: ({ element }) => Effect.acquireRelease(
    Effect.sync(() => mountHover(element as HTMLElement, { itemSelector: '[data-item]', axis: 'y' })), (hover) => Effect.sync(() => hover.dispose())).pipe(Effect.as(Message.Done())) });

  // ---- update -----------------------------------------------------------------------------

  type Next = Update.Return<Model, Message>;
  const own = (m: Model) => m.me.login?.toLowerCase() === owner.toLowerCase();
  const sending = (m: Model) => m.step === 'target' || m.step === 'commit' || m.step === 'push';
  const newest = (m: Model) => m.news?.commits.reduce((at, c) => (c.at > at ? c.at : at), m.seen) ?? m.seen;
  /** What is on screen is no longer new. */
  const looked = (m: Model): Next => { const at = newest(m); return m.open === 'updates' && at > m.seen ? { model: { ...m, seen: at }, commands: [Seen({ at })] } : { model: m }; };

  /** Draws a panel from its start, as it opens or is tried again. */
  function enter(model: Model, panel: Panel): Next {
    const m: Model = { ...model, open: panel, problem: null, signing: null, said: null, sure: '', wants: null };
    if (panel === 'preview') return { model: { ...m, copied: 0, round: m.round + 1 }, commands: [FindApps({ round: m.round + 1, wait: 0 })] };
    if (!m.me.login) return { model: { ...m, step: sending(m) ? m.step : 'menu' }, commands: [Who({ changed: false, me: m.me })] };
    if (panel === 'updates') { const l = looked({ ...m, since: m.seen }); return { model: l.model, commands: [...(l.commands ?? []), LoadNews({ force: !m.news })] }; }
    if (panel === 'share') return { model: m, commands: [LoadAccess()] };
    return { model: sending(m) ? m : { ...m, step: 'menu' } };
  }
  const form = (m: Model): Next => ({ model: { ...m, open: 'publish', problem: null, signing: null, step: 'looking' }, commands: [LookAt()] });
  const change = (m: Model, path: string, body: object, said: string, waits = ''): Next =>
    m.access ? { model: { ...m, changing: true, said: null, sure: '' }, commands: [Change({ path, body: { owner: m.access.owner, repo: m.access.repo, ...body }, said, waits })] } : { model: m };
  const mapped = <M, C>(commands: readonly C[] | undefined, wrap: (message: M) => Message) => (commands ?? []).map((c) => Command.mapMessage(c as never, wrap as never)) as never[];

  function update(m: Model, message: Message): Next {
    switch (message._tag) {
      case 'Done': return { model: m };
      case 'Toggled': return m.open === message.panel ? { model: { ...m, open: null } } : enter(m, message.panel);
      case 'Closed': return { model: { ...m, open: null }, commands: message.refocus && m.open ? [Focus({ id: BUTTON[m.open] })] : [] };

      case 'Known': {
        const { me } = message, same = me.login === m.me.login && !message.changed;
        const next: Model = { ...m, me, known: true };
        if (same) return { model: next };
        const fresh: Model = { ...next, news: null, access: null, asked: false, since: m.seen };
        if (!me.login) return { model: { ...fresh, step: sending(m) ? m.step : 'menu' } };
        const load = [LoadNews({ force: true }), LoadAccess()];
        if (!m.signing || !m.open) return { model: { ...fresh, signing: null }, commands: load };
        // The sign-in was asked in the middle of something: that goes on.
        if (m.signing.panel === 'publish') { const f = form(fresh); return { model: f.model, commands: [...load, ...(f.commands ?? [])] }; }
        return { model: { ...fresh, signing: null, problem: null }, commands: load };
      }
      case 'SignIn': return { model: { ...m, problem: null, signing: { panel: message.panel, needs: message.needs, blocked: false } }, commands: [SignInWindow({ needs: message.needs })] };
      case 'Signing': return { model: { ...m, signing: m.signing && { ...m.signing, blocked: message.blocked } } };
      case 'SignOut': return { model: { ...m, step: 'menu' }, commands: [Logout()] };
      case 'Again': return message.panel === 'publish' && m.me.login ? form(m) : enter(m, message.panel);
      case 'Failed': {
        const { panel, error } = message, out = error.status === 401;
        const next: Model = { ...m, changing: false, replying: false, ...(out ? { me: {}, news: null, access: null, asked: false } : {}) };
        // What the panel already shows stays, with the reason beside it.
        if (panel === 'share' && m.changing && !out && !error.needs) return { model: { ...next, said: { text: error.message, wrong: true } } };
        if (panel === 'publish') return { model: { ...next, open: 'publish', step: 'failed', problem: { panel, error } } };
        return { model: m.open === panel ? { ...next, problem: { panel, error } } : next };
      }

      case 'Due': return { model: m, commands: m.me.login ? [LoadIfDue()] : [] };
      case 'GotNews': {
        if (!m.me.login) return { model: m };
        const l = looked({ ...m, news: message.news, replying: false, problem: m.problem?.panel === 'updates' ? null : m.problem });
        // An invitation taken can change who has access here.
        return m.replying ? { model: l.model, commands: [...(l.commands ?? []), LoadAccess()] } : l;
      }
      case 'Replied': return { model: { ...m, replying: true }, commands: [Reply({ invitation: message.invitation, yes: message.yes })] };

      // While the panel is open it looks on: an app may still be starting.
      case 'GotApps': return message.round !== m.round ? { model: m } : { model: { ...m, apps: message.apps }, commands: m.open === 'preview' ? [FindApps({ round: m.round, wait: 2500 })] : [] };
      case 'SharedNow': return { model: { ...m, shared: message.shared } };
      case 'Start': return { model: { ...m, problem: null, copied: 0 }, commands: [StartPreview({ port: message.port })] };
      case 'Started': return { model: m };
      case 'Stop': return { model: { ...m, copied: 0 }, commands: [StopPreview({ port: message.port })] };
      case 'Copy': { const it = m.shared.find((s) => s.port === message.port); return { model: m, commands: it?.url ? [CopyLink({ port: it.port, url: it.url })] : [] }; }
      case 'Copied': return { model: { ...m, copied: message.port } };

      case 'GotAccess': {
        if (!m.me.login) return { model: m };
        const { access, said } = message;
        return { model: { ...m, access, asked: true, changing: said ? false : m.changing, problem: m.problem?.panel === 'share' ? null : m.problem, ...(said ? { said: { text: said, wrong: false }, login: '', wants: null } : {}) } };
      }
      case 'LoginTyped': return { model: { ...m, login: message.value } };
      case 'Roles': { const r = Tabs.update(m.roles, message.message); return { model: { ...m, roles: r.model, role: r.outMessage?.value ?? m.role }, commands: mapped(r.commands, (message: Tabs.Message) => Message.Roles({ message })) }; }
      case 'Invited': {
        const login = m.login.trim().replace(/^@|^https:\/\/github\.com\//, '');
        if (!login || m.changing) return { model: m };
        return change(m, 'invite', { login, ...(m.access?.org ? { role: m.role } : {}) }, `${login} has access now.`, `${login} is invited. GitHub sends them an email to accept it.`);
      }
      case 'Asked': return { model: { ...m, sure: message.key } };
      case 'Removed': return message.invitation === undefined
        ? change(m, 'remove', { login: message.login }, `${message.login} has no access now.`)
        : change(m, 'remove', { invitation: message.invitation }, `The invitation to ${message.login} is cancelled.`);
      case 'Sees': {
        const r = Tabs.update(m.sees, message.message), to = r.outMessage?.value;
        return { model: { ...m, sees: r.model, wants: to === undefined ? m.wants : (to === PRIVATE) === m.access?.private ? null : to === PRIVATE }, commands: mapped(r.commands, (message: Tabs.Message) => Message.Sees({ message })) };
      }
      case 'Unwanted': return { model: { ...m, wants: null } };
      case 'Confirmed': return m.wants === null ? { model: m } : change(m, 'visibility', { private: m.wants }, `The repository is ${m.wants ? 'private' : 'public'} now.`);

      case 'GotLook': return m.step !== 'looking' ? { model: m } : {
        model: { ...m, step: 'form', look: message.look, hidden: !own(m) && (m.hidden || message.look.private), files: message.look.files, branch: message.look.name, message: `Update ${repo}` },
        commands: m.open === 'publish' ? [Focus({ id: 'gs-branch' })] : [],
      };
      case 'BranchTyped': return { model: { ...m, branch: message.value } };
      case 'MessageTyped': return { model: { ...m, message: message.value } };
      case 'Ticked': return { model: { ...m, files: m.files.map((f) => (f.path === message.path ? { ...f, on: message.on } : f)) } };
      case 'Hiding': { const r = Tabs.update(m.hiding, message.message), to = r.outMessage?.value; return { model: { ...m, hiding: r.model, hidden: to === undefined ? m.hidden : to === PRIVATE }, commands: mapped(r.commands, (message: Tabs.Message) => Message.Hiding({ message })) }; }
      case 'Submitted': {
        const any = m.files.some((f) => f.on);
        if (m.step !== 'form' || !m.branch.trim() || (any && !m.message.trim()) || (!any && !m.look?.ahead)) return { model: m };
        return { model: { ...m, step: 'target', target: null }, commands: [FindTarget({ hidden: m.hidden && !own(m), workflows: !!m.look?.workflows })] };
      }
      case 'Targeted': return { model: { ...m, step: 'commit', target: message.target }, commands: [Save({ me: m.me, name: m.branch.trim(), message: m.message.trim(), paths: m.files.filter((f) => f.on).map((f) => f.path) })] };
      case 'Committed': return m.target ? { model: { ...m, step: 'push' }, commands: [Push({ target: m.target, name: m.branch.trim(), base: m.look?.base ?? '' })] } : { model: m };
      case 'Pushed': return { model: { ...m, step: 'done', open: 'publish', problem: null, signing: null }, commands: [LoadAccess()] };
    }
  }

  // ---- view -------------------------------------------------------------------------------

  type H = HtmlBuilder<Message>;
  const words = (h: H, text: string) => h.p([h.Class('m-0 text-body text-muted-foreground whitespace-pre-line [overflow-wrap:anywhere]')], [text]);
  const small = (h: H, text: string) => h.h3([h.Class('m-0 text-caption font-medium text-muted-foreground')], [text]);
  const acts = (h: H, ...kids: (Html | null)[]) => h.div([h.Class('flex flex-wrap gap-2')], kids);
  const act = (h: H, text: string, onClick: Message, more: Partial<Button.Props<Message>> = {}) => Button.view({ size: 'compact', children: [text], onClick, ...more }, h);
  /** A link with a compact button's look: it opens GitHub beside this window. */
  const out = (h: H, text: string, href: string, main: boolean) => h.a([h.Href(href), h.Target('_blank'), h.Rel('noopener'),
    h.Class(`inline-flex h-7 items-center rounded-lg px-3 text-caption no-underline transition-opacity duration-80 hover:opacity-90 outline-none focus-visible:ring-1 focus-visible:ring-[color:var(--focus-ring)] ${main ? 'bg-foreground text-background' : 'bg-accent text-foreground'}`)], [text]);
  const face = (h: H, { login, avatar }: Person | { login?: string; avatar?: string }) => h.span([
    h.Class('relative inline-grid size-[22px] shrink-0 place-items-center overflow-hidden rounded-full bg-accent text-[10px] font-semibold text-foreground'), h.AriaHidden(true),
  ], [(login ?? '?')[0]!.toUpperCase(), avatar ? h.img([h.Src(`${avatar}${avatar.includes('?') ? '&' : '?'}s=48`), h.Alt(''), h.Attribute('crossorigin', 'anonymous'), h.Class('absolute inset-0 size-full')]) : null]);
  const what = (h: H, top: (Html | string)[], under: string) => h.div([h.Class('min-w-0 flex-1')], [
    h.div([h.Class('line-clamp-2 text-body text-foreground [overflow-wrap:anywhere]')], top), h.div([h.Class('truncate text-caption text-muted-foreground')], [under])]);

  function signingIn(m: Model, h: H, { panel, needs, blocked }: NonNullable<Model['signing']>) {
    return [words(h, blocked ? 'Your browser blocked the GitHub window. Allow pop-ups for this site, then try again.' : 'Finish in the GitHub window. This continues by itself.'),
      acts(h, act(h, blocked ? 'Try again' : 'Open it again', Message.SignIn({ panel, needs })))];
  }
  function oops(h: H, panel: Panel, error: Problem) {
    const sign = error.status === 401 || !!error.needs;
    return [h.p([h.Role('alert'), h.Class('m-0 text-body text-foreground whitespace-pre-line [overflow-wrap:anywhere]')], [error.message]),
      acts(h, sign ? act(h, error.needs ? 'Allow it on GitHub' : 'Sign in with GitHub', Message.SignIn({ panel, needs: error.needs ?? '' })) : act(h, panel === 'publish' ? 'Back' : 'Try again', Message.Again({ panel })))];
  }
  /** What a panel shows before its own: that GitHub is asked, or that a sign-in is. */
  function before(m: Model, h: H, panel: Panel, ask: string): (Html | null)[] | undefined {
    if (m.signing?.panel === panel) return signingIn(m, h, m.signing);
    if (m.problem?.panel === panel) return oops(h, panel, m.problem.error);
    if (!m.me.login) return m.known ? [words(h, ask), acts(h, act(h, 'Sign in with GitHub', Message.SignIn({ panel, needs: '' })))] : [words(h, 'Asking GitHub…')];
    return;
  }

  function need(m: Model, h: H, n: Need) {
    const link = h.a([h.Href(n.url), h.Target('_blank'), h.Rel('noopener'), h.Class('text-foreground underline decoration-border underline-offset-2 hover:decoration-current')], [n.text]);
    const id = n.id;
    return h.div([h.Key(`${n.kind} ${n.url}`), h.Class('flex items-center gap-2.5 py-1.5')], [
      face(h, n as Person), what(h, [...(n.kind === 'assigned' ? [] : [h.b([h.Class('font-semibold')], [n.login ?? 'Someone'])]), ` ${NEED[n.kind]} `, link], ago(n.at)),
      ...(n.kind === 'invite' && id !== undefined ? [act(h, 'Accept', Message.Replied({ invitation: id, yes: true }), { disabled: m.replying }), act(h, 'Decline', Message.Replied({ invitation: id, yes: false }), { variant: 'ghost', disabled: m.replying })] : []),
    ]);
  }
  function updates(m: Model, h: H): (Html | null)[] {
    const first = before(m, h, 'updates', 'Sign in to see commits from others and what waits for you.');
    if (first) return first;
    if (!m.news) return [words(h, 'Asking GitHub…')];
    const { needs, commits } = m.news;
    if (!needs.length && !commits.length) return [words(h, 'Nothing yet. Commits from others and what waits for you show here.')];
    return [
      needs.length ? h.section([h.Class('flex flex-col gap-1')], [small(h, 'Needs you'), ...needs.map((n) => need(m, h, n))]) : null,
      commits.length ? h.section([h.Class('flex flex-col gap-1')], [small(h, 'Commits from others'), h.div([h.Class('relative isolate -mx-2 flex flex-col'), h.OnMount(Hover())], commits.map((c) =>
        h.a([h.Key(c.url), h.DataAttribute('item', ''), h.Href(c.url), h.Target('_blank'), h.Rel('noopener'), h.Class('relative z-1 flex items-center gap-2.5 rounded-lg px-2 py-1.5 no-underline outline-none focus-visible:ring-1 focus-visible:ring-[color:var(--focus-ring)]')], [
          face(h, c as Person), what(h, [c.text], `${c.login ?? 'Someone'} · ${c.branch} · ${ago(c.at)}`),
          c.at > m.since ? h.span([h.Class('size-1.5 shrink-0 rounded-full bg-[color:var(--fluid-accent)]'), h.Role('img'), h.AriaLabel('New')], []) : null,
        ])))]) : null,
    ];
  }

  const STATE = { starting: 'Making a link…', live: 'Live now', away: 'Connection lost. Trying again…' };
  function previews(m: Model, h: H): (Html | null)[] {
    if (m.problem?.panel === 'preview') return oops(h, 'preview', m.problem.error);
    const found = m.apps ?? [];
    // One that is shared stays in the list when its app stops: its link still has to be stopped.
    const apps = [...m.shared.filter((s) => !found.some((a) => a.port === s.port)).map((s): App => ({ port: s.port, title: '' })), ...found];
    const one = (a: App) => {
      const it = m.shared.find((s) => s.port === a.port), name = a.title || `localhost:${a.port}`;
      const end = !it ? act(h, 'Create link', Message.Start({ port: a.port }), { label: `Create a link to ${name}` }) : act(h, 'Stop', Message.Stop({ port: a.port }), { variant: 'ghost', label: `Stop sharing ${name}` });
      return h.section([h.Key(`app ${a.port}`), h.Class('flex flex-col gap-2')], [
        h.div([h.Class('flex items-center gap-2.5')], [
          it ? h.span([h.Class(`size-2 shrink-0 rounded-full ${it.state === 'live' ? 'bg-[#30a46c]' : 'bg-[color:var(--fluid-accent)]'}`), h.AriaHidden(true)], []) : null,
          what(h, [name], it ? `${STATE[it.state]}${a.title ? ` · localhost:${a.port}` : ''}` : a.title ? `localhost:${a.port}` : 'Only you can see it'), end]),
        it?.url ? Input.view({ id: `gs-link-${a.port}`, size: 'compact', value: it.url, readOnly: true, ariaLabel: `Link to ${name}` }, h) : null,
        it?.url ? acts(h, act(h, m.copied === a.port ? 'Copied' : 'Copy link', Message.Copy({ port: a.port })), out(h, 'Open', it.url, false)) : null,
      ]);
    };
    return [
      words(h, 'Let friends try your running app. They open a link in their browser, with no account and nothing to install.'),
      ...apps.map(one),
      m.apps === null ? words(h, 'Looking for running apps…') : apps.length ? null : words(h, 'No app is running yet. Start yours, or ask your agent to, and it shows here.'),
      apps.length ? words(h, 'The link works only while this GitShort tab is open and you are online. Anyone who has it can use the app.') : null,
      h.div([h.Class('flex items-center justify-between gap-2 border-0 border-t border-solid border-border pt-3')], [
        h.span([h.Class('text-caption text-muted-foreground')], ['Want someone to change the code with you?']), act(h, 'Invite', Message.Toggled({ panel: 'share' }), { variant: 'ghost' })]),
    ];
  }

  function share(m: Model, h: H): (Html | null)[] {
    const first = before(m, h, 'share', 'Invite people to work on the code with you. Sign in to choose who has access and who sees the repository.');
    if (first) return first;
    if (!m.asked) return [words(h, 'Asking GitHub…')];
    const it = m.access;
    if (!it) return [words(h, `${owner}/${repo} is not yours, so only its owners can invite people to it. Publish your changes first: that makes your own copy, which you can invite people to.`)];
    const me = m.me.login!.toLowerCase(), off = m.changing;
    const sure = (key: string, text: string, message: Message) => act(h, m.sure === key ? `${text}?` : text, m.sure === key ? message : Message.Asked({ key }), { variant: m.sure === key ? 'destructive' : 'ghost', disabled: off });
    const row = (key: string, p: Person, role: string, end: Html | null) => h.div([h.Key(key), h.Class('flex items-center gap-2.5 py-1')], [face(h, p), what(h, [p.login ?? 'Someone'], role), end]);
    const locked = !it.admin || (it.fork && !it.private), hidden = m.wants ?? it.private;
    return [
      it.copy ? words(h, `This is your copy of ${owner}/${repo}.`) : null,
      it.admin ? h.div([h.Class('flex flex-col gap-2')], [
        h.form([h.Class('flex items-center gap-2'), h.OnSubmit(Message.Invited())], [
          h.div([h.Class('min-w-0 flex-1')], [Input.view({ id: 'gs-login', size: 'compact', value: m.login, placeholder: 'GitHub username', ariaLabel: 'GitHub username', autoComplete: 'off', maxLength: 60, disabled: off, onInput: (value) => Message.LoginTyped({ value }), attributes: [h.Attribute('autocapitalize', 'none'), h.Attribute('spellcheck', 'false')] }, h)]),
          Button.view({ type: 'submit', size: 'compact', children: ['Invite'], disabled: off }, h),
        ]),
        // Outside the form: a tab is a button, which would send it.
        it.org ? h.submodel({ slotId: 'roles', model: m.roles, view: Tabs.view, toParentMessage: (message) => Message.Roles({ message }), viewInputs: { label: 'What they can do', size: 'compact', value: m.role, items: [{ value: 'push', label: 'Can edit', disabled: off }, { value: 'pull', label: 'Can view', disabled: off }] } }) : null,
      ]) : words(h, 'Only an admin of the repository can invite people or change who sees it.'),
      m.said ? h.p([h.Role(m.said.wrong ? 'alert' : 'status'), h.Class(`m-0 text-body [overflow-wrap:anywhere] ${m.said.wrong ? 'text-destructive' : 'text-foreground'}`)], [m.said.text]) : null,
      h.section([h.Class('flex flex-col gap-1')], [small(h, 'Who has access'), h.div([h.Class('max-h-[220px] overflow-auto')], [
        ...it.people.map((p) => {
          const login = p.login ?? '', mine = login.toLowerCase() === me, owns = login.toLowerCase() === it.owner.toLowerCase();
          return row(`p ${login}`, p, `${owns ? 'Owner' : (ROLE[p.role ?? ''] ?? p.role ?? '')}${mine ? ' · you' : ''}`, it.admin && !mine && !owns ? sure(`p ${login}`, 'Remove', Message.Removed({ login })) : null);
        }),
        ...it.invited.map((p) => row(`i ${p.id}`, p, `${ROLE[p.role ?? ''] ?? p.role ?? ''} · has not accepted yet`, sure(`i ${p.id}`, 'Cancel', Message.Removed({ login: p.login ?? 'them', ...(p.id === undefined ? {} : { invitation: p.id }) })))),
      ])]),
      h.section([h.Class('flex flex-col gap-2')], [
        small(h, 'Who sees it'),
        h.submodel({ slotId: 'sees', model: m.sees, view: Tabs.view, toParentMessage: (message) => Message.Sees({ message }), viewInputs: { label: 'Who sees the repository', size: 'compact', value: hidden ? PRIVATE : PUBLIC, items: [{ value: PUBLIC, label: 'Public', disabled: locked || off }, { value: PRIVATE, label: 'Private', disabled: locked || off }] } }),
        words(h, m.wants === null
          ? it.fork && !it.private ? 'Anyone can see it. GitHub keeps a copy of a public repository public.' : it.private ? 'Only people with access can see it.' : 'Anyone can see it. Only people with access can edit.'
          : m.wants ? 'GitHub erases its stars and watchers, and existing forks stay public. A free plan also takes its GitHub Pages site down. GitShort keeps opening it in this browser, but cannot open private repositories in a new one yet.'
            : 'Everyone will see all its code, its whole history and its Actions logs. GitHub also erases its stars and watchers.'),
        m.wants === null ? null : acts(h, act(h, m.wants ? 'Make private' : 'Make public', Message.Confirmed(), { variant: 'destructive', disabled: off }), act(h, 'Cancel', Message.Unwanted(), { variant: 'ghost', disabled: off })),
      ]),
    ];
  }

  function publish(m: Model, h: H): (Html | null)[] {
    const mine = own(m);
    if (m.signing?.panel === 'publish') return signingIn(m, h, m.signing);
    if (m.problem?.panel === 'publish') return oops(h, 'publish', m.problem.error);
    if (m.step === 'menu' || m.step === 'failed') return [
      words(h, m.me.login ? `Your changes go to a branch of ${mine ? 'your repository' : 'your own copy'}, as ${m.me.login}.` : 'Sign in, and your changes go to your own copy.'),
      acts(h, act(h, 'Publish to GitHub', m.me.login ? Message.Again({ panel: 'publish' }) : Message.SignIn({ panel: 'publish', needs: '' }))),
    ];
    if (m.step === 'looking') return [words(h, 'Looking at your changes…')];
    const to = m.target, name = m.branch.trim();
    if (sending(m)) return [h.p([h.Role('status'), h.Class('m-0 text-body text-muted-foreground [overflow-wrap:anywhere]')], [m.step === 'target' ? 'Finding your repository on GitHub…' : m.step === 'commit' ? 'Saving your changes…' : `Sending them to ${to?.owner}/${to?.repo}…`])];
    if (m.step === 'done' && to) {
      const path = (b: string) => b.split('/').map(encodeURIComponent).join('/'), base = m.look?.base ?? '';
      const compare = `https://github.com/${owner}/${repo}/compare/${path(base)}...${to.fork ? `${to.owner}:${to.repo}:` : ''}${path(name)}?expand=1`;
      return [words(h, `Your changes are on the branch "${name}" of ${to.owner}/${to.repo}.${to.private ? ' Only you and people you invite can see it.' : ''}`),
        acts(h, out(h, 'Open on GitHub', `https://github.com/${to.owner}/${to.repo}/tree/${path(name)}`, true), !to.private && (name !== base || to.fork) ? out(h, 'Propose them (pull request)', compare, false) : null)];
    }
    const { files } = m, ahead = m.look?.ahead ?? 0, on = files.filter((f) => f.on).length;
    const who = h.div([h.Class('flex items-center justify-between gap-2 text-caption text-muted-foreground')], [h.span([], [`Signed in as ${m.me.login}`]), act(h, 'Sign out', Message.SignOut(), { variant: 'ghost' })]);
    if (!files.length && !ahead) return [words(h, 'There is nothing to publish yet. Change something first, or ask your agent to.'), who];
    return [who, h.form([h.Class('flex flex-col gap-4'), h.OnSubmit(Message.Submitted())], [
      Field.view({ size: 'compact', children: [Field.label({ size: 'compact', htmlFor: 'gs-branch', children: ['Branch'] }, h), Input.view({ id: 'gs-branch', size: 'compact', value: m.branch, required: true, autoComplete: 'off', maxLength: 200, onInput: (value) => Message.BranchTyped({ value }), attributes: [h.Attribute('spellcheck', 'false')] }, h)] }, h),
      files.length ? Field.view({ size: 'compact', children: [Field.label({ size: 'compact', htmlFor: 'gs-message', children: ['What changed'] }, h), Input.view({ id: 'gs-message', size: 'compact', value: m.message, required: true, maxLength: 500, disabled: !on, onInput: (value) => Message.MessageTyped({ value }) }, h)] }, h) : null,
      files.length ? h.div([h.Role('group'), h.AriaLabel('Files'), h.Class('flex flex-col gap-1.5')], [
        h.span([h.Class('text-caption text-muted-foreground tabular-nums')], [`Files (${on} of ${files.length})`]),
        h.div([h.Class('max-h-[190px] overflow-auto rounded-xl border border-solid border-border p-1')], files.map((f, i) => h.div([h.Key(f.path), h.Title(f.path), h.Class('flex items-center gap-2 pr-2')], [
          h.div([h.Class('min-w-0 flex-1 [&_button]:max-w-full [&_[data-slot=checkbox-label]]:min-w-0 [&_[data-slot=checkbox-label]>*]:truncate [&_[data-slot=checkbox-label]>*]:-my-1 [&_[data-slot=checkbox-label]>*]:py-1')], [Checkbox.view({ id: `gs-file-${i}`, label: f.path, checked: f.on, size: 'compact', onToggle: (on) => Message.Ticked({ path: f.path, on }) }, h)]),
          h.span([h.Class('text-caption text-muted-foreground')], [f.how]),
        ]))),
      ]) : null,
      ahead ? words(h, `${ahead} ${ahead === 1 ? 'commit' : 'commits'} already made here ${ahead === 1 ? 'goes' : 'go'} too.`) : null,
      mine ? null : h.section([h.Class('flex flex-col gap-2')], [
        small(h, 'Who sees it'),
        h.submodel({ slotId: 'hiding', model: m.hiding, view: Tabs.view, toParentMessage: (message) => Message.Hiding({ message }), viewInputs: { label: 'Who sees what you publish', size: 'compact', value: m.hidden ? PRIVATE : PUBLIC, items: [{ value: PUBLIC, label: 'Public' }, { value: PRIVATE, label: 'Private' }] } }),
      ]),
      words(h, mine ? `Goes to ${owner}/${repo}. Anyone who can see it there can see these files. Installed packages and caches stay here.`
        : m.hidden ? `Goes to a private copy of ${owner}/${repo} in your account. Only you and people you invite can see it. It has the files and your commits, not the older history, and you cannot open a pull request from it.`
          : `Goes to your fork of ${owner}/${repo}. Anyone can see it, and you can propose your changes to the original. Installed packages and caches stay here.`),
      acts(h, Button.view({ type: 'submit', size: 'compact', children: ['Publish'], disabled: !on && !ahead }, h)),
    ])];
  }

  function title(m: Model, panel: Panel) {
    if (m.signing?.panel === panel) return 'Sign in with GitHub';
    if (panel === 'updates') return 'Updates';
    if (panel === 'preview') return 'Live preview';
    if (panel === 'share') return m.access && !m.problem ? `Invite to ${m.access.owner}/${m.access.repo}` : 'Invite people';
    return m.problem?.panel === 'publish' ? 'Not published' : sending(m) ? 'Publishing…' : m.step === 'done' ? 'Published' : 'Publish to GitHub';
  }

  function view(m: Model, h: H) {
    const count = m.news ? m.news.needs.length + m.news.commits.filter((c) => c.at > m.seen).length : 0, people = m.access?.people ?? [];
    const opener = (panel: Panel) => ({ 'aria-expanded': m.open === panel, 'aria-haspopup': 'dialog', active: m.open === panel, onClick: Message.Toggled({ panel }), attributes: [h.Id(BUTTON[panel]), h.Attribute('aria-controls', 'gs-panel')] }) as const;
    return h.div([], [
      h.div([h.Id('gs-bar'), h.Class('fixed top-1 right-2 z-40 flex items-center gap-1.5'), h.OnMount(Bar())], [
        people.length > 1 ? h.button([h.Key('faces'), h.Type('button'), h.AriaLabel('Who has access'), h.Title('Who has access'), h.OnClick(Message.Toggled({ panel: 'share' })), h.Class('flex cursor-pointer items-center border-0 bg-transparent p-0.5 -space-x-1.5 outline-none rounded-full focus-visible:ring-1 focus-visible:ring-[color:var(--focus-ring)] [&>span]:ring-2 [&>span]:ring-background')], [
          ...people.slice(0, 3).map((p) => face(h, p)), people.length > 3 ? h.span([h.Class('relative inline-grid size-[22px] place-items-center rounded-full bg-accent text-[10px] font-semibold text-foreground')], [`+${people.length - 3}`]) : null]) : null,
        h.div([h.Key('bell'), h.Class('relative')], [
          Button.view({ ...opener('updates'), variant: 'ghost', size: 'icon-compact', label: count ? `Updates, ${count} new` : 'Updates', children: [
            h.svg([h.ViewBox('0 0 24 24'), h.Fill('none'), h.Stroke('currentColor'), h.StrokeWidth('2'), h.StrokeLinecap('round'), h.StrokeLinejoin('round'), h.AriaHidden(true)], [h.path([h.D('M10.3 21a1.9 1.9 0 0 0 3.4 0M3.3 15.3A1 1 0 0 0 4 17h16a1 1 0 0 0 .7-1.7C19.4 14 18 12.5 18 8A6 6 0 0 0 6 8c0 4.5-1.4 6-2.7 7.3')], [])]),
          ] }, h),
          count ? h.span([h.Class('pointer-events-none absolute top-1 right-1 size-1.5 rounded-full bg-[#e5484d]'), h.AriaHidden(true)], []) : null,
        ]),
        preview ? h.div([h.Key('preview')], [Button.view({ ...opener('preview'), variant: 'secondary', size: 'compact', children: [
          m.shared.length ? h.span([h.Class(`mr-1.5 inline-block size-1.5 rounded-full ${m.shared.some((s) => s.state === 'live') ? 'bg-[#30a46c]' : 'bg-[color:var(--fluid-accent)]'}`), h.AriaHidden(true)], []) : null,
          m.shared.some((s) => s.state === 'live') ? 'Preview is live' : 'Live preview'] }, h)]) : null,
        h.div([h.Key('share')], [Button.view({ ...opener('share'), variant: 'secondary', size: 'compact', children: ['Invite'] }, h)]),
        h.div([h.Key('publish')], [Button.view({ ...opener('publish'), size: 'compact', children: [sending(m) ? 'Publishing…' : 'Publish'] }, h)]),
      ]),
      m.open ? h.div([
        h.Key(m.open), h.Id('gs-panel'), h.Role('dialog'), h.AriaLabel(title(m, m.open)), h.Tabindex(-1), h.OnMount(Opened()),
        h.Class('gs-in fixed top-10 right-2 z-41 flex max-h-[calc(100vh-56px)] w-[min(360px,calc(100vw-16px))] flex-col gap-4 overflow-auto rounded-2xl bg-surface-5 p-4 text-foreground shadow-surface-5 outline-none'),
      ], [h.h2([h.Class('m-0 text-subtitle font-semibold [overflow-wrap:anywhere]')], [title(m, m.open)]), ...(m.open === 'updates' ? updates(m, h) : m.open === 'preview' ? previews(m, h) : m.open === 'share' ? share(m, h) : publish(m, h))]) : null,
    ]);
  }

  document.documentElement.dataset.publish = '';
  Runtime.embed(Runtime.makeElement({
    Model, container, update, view,
    init: (): Next => ({
      model: {
        me: {}, known: false, open: null, signing: null, problem: null, news: null, seen: seenBefore(), since: '', replying: false, apps: null, round: 0, shared: preview?.list() ?? [], copied: 0, access: null, asked: false, changing: false, said: null,
        login: '', role: 'push', roles: Tabs.init({ id: 'gs-roles' }), sees: Tabs.init({ id: 'gs-sees' }), wants: null, sure: '', step: 'menu', look: null, hidden: false, hiding: Tabs.init({ id: 'gs-hiding' }), files: [], branch: '', message: '', target: null,
      },
      commands: [Who({ changed: false, me: {} })],
    }),
  }));
}

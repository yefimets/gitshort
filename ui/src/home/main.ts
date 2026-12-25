// The start page: which repository to open, in which IDE, and the access code while there is one.
import { Effect, Schema } from 'effect';
import { Command, Mount, type Update } from 'foldkit';
import type { Html, HtmlBuilder } from 'foldkit/html';
import { defineMessageUnion } from 'foldkit/message';
import * as Badge from '../fluid/components/badge';
import * as Banner from '../fluid/components/banner';
import * as Button from '../fluid/components/button';
import * as Field from '../fluid/components/field';
import * as Input from '../fluid/components/input';
import * as RadioGroup from '../fluid/components/radio-group';
import { mountHover } from '../fluid/fluid-hover/engine';
import { pathOf } from './repo';

export const Flags = Schema.Struct({
  code: Schema.Boolean, // the access code is asked
  repo: Schema.String,
  note: Schema.Struct({ text: Schema.String, status: Schema.Literals(['info', 'warning']) }),
  recent: Schema.Array(Schema.String),
});
export type Flags = typeof Flags.Type;

export const Model = Schema.Struct({
  asksCode: Schema.Boolean,
  repo: Schema.String,
  code: Schema.String,
  wrong: Schema.Struct({ at: Schema.Literals(['repo', 'code']), text: Schema.String }),
  opening: Schema.Boolean,
  ide: Schema.String,
  ides: RadioGroup.Model,
  note: Flags.fields.note,
  banner: Banner.Model,
  recent: Schema.Array(Schema.String),
});
export type Model = typeof Model.Type;

export const Message = defineMessageUnion({
  RepoTyped: { value: Schema.String },
  CodeTyped: { value: Schema.String },
  Ides: { message: RadioGroup.Message },
  Noted: { message: Banner.Message },
  Submitted: {},
  Refused: { at: Schema.Literals(['repo', 'code']), text: Schema.String },
  Left: {},
  Done: {},
});
export type Message = typeof Message.Type;

const Focus = Command.define('Focus', {
  args: { id: Schema.String },
  messages: [Message.Done],
  execute: ({ id }) => Effect.sync(() => { document.getElementById(id)?.focus(); return Message.Done(); }),
});

const Open = Command.define('Open', {
  args: { path: Schema.String, code: Schema.String, asksCode: Schema.Boolean },
  messages: [Message.Left, Message.Refused],
  execute: ({ path, code, asksCode }) => Effect.promise(async () => {
    try {
      if (asksCode) {
        const res = await fetch('/_/code', { method: 'POST', body: code });
        if (!res.ok) return Message.Refused({ at: 'code', text: res.status === 429 ? 'Too many tries. Wait an hour, then try again.' : 'That access code is not right.' });
      }
    } catch { return Message.Refused({ at: 'code', text: 'GitShort did not answer. Try again.' }); }
    const [, owner, repo] = path.split('/');
    // Only a plain "no" stops it: GitHub answers a few of these an hour for each address.
    const res = await fetch(`https://api.github.com/repos/${owner}/${repo}`, { signal: AbortSignal.timeout(5000) }).catch(() => undefined);
    if (res?.status === 404) return Message.Refused({ at: 'repo', text: `GitHub has no public repository ${owner}/${repo}. Private ones do not open here yet.` });
    location.href = path;
    return Message.Left();
  }),
});

const Hover = Mount.define('Hover', {
  messages: [Message.Done],
  execute: ({ element }) => Effect.acquireRelease(
    Effect.sync(() => mountHover(element as HTMLElement, { itemSelector: '[data-item]', axis: 'y' })),
    (hover) => Effect.sync(() => hover.dispose()),
  ).pipe(Effect.as(Message.Done())),
});

export const init = (flags: Flags): Update.Return<Model, Message> => ({
  model: {
    asksCode: flags.code, repo: flags.repo, code: '', wrong: { at: 'repo', text: '' }, opening: false,
    ide: 'banda', ides: RadioGroup.init({ id: 'ide' }), note: flags.note,
    banner: Banner.init({ id: 'note', open: !!flags.note.text }), recent: flags.recent,
  },
  commands: [Focus({ id: flags.code && flags.repo ? 'code' : 'repo' })],
});

export function update(model: Model, message: Message): Update.Return<Model, Message> {
  switch (message._tag) {
    case 'RepoTyped': return { model: { ...model, repo: message.value, wrong: { at: 'repo', text: '' } } };
    case 'CodeTyped': return { model: { ...model, code: message.value, wrong: { at: 'code', text: '' } } };
    case 'Ides': {
      const r = RadioGroup.update(model.ides, message.message);
      return { model: { ...model, ides: r.model, ide: r.outMessage?.value ?? model.ide }, commands: (r.commands ?? []).map((c) => Command.mapMessage(c, (message) => Message.Ides({ message }))) };
    }
    case 'Noted': {
      const r = Banner.update(model.banner, message.message);
      return { model: { ...model, banner: r.model }, commands: (r.commands ?? []).map((c) => Command.mapMessage(c, (message) => Message.Noted({ message }))) };
    }
    case 'Submitted': {
      if (model.opening) return { model };
      const path = pathOf(model.repo);
      if (!path) return { model: { ...model, wrong: { at: 'repo', text: model.repo.trim() ? 'That is not a GitHub repository. Paste a link like github.com/owner/repository.' : 'Paste a link to a GitHub repository first.' } }, commands: [Focus({ id: 'repo' })] };
      return { model: { ...model, opening: true, wrong: { at: 'repo', text: '' } }, commands: [Open({ path, code: model.code, asksCode: model.asksCode })] };
    }
    case 'Refused': return { model: { ...model, opening: false, wrong: { at: message.at, text: message.text } }, commands: [Focus({ id: message.at })] };
    case 'Left': return { model: { ...model, opening: false } };
    case 'Done': return { model };
  }
}

const IDES = [
  { value: 'banda', label: 'Banda' },
  { value: 'vscode', label: 'VS Code (not ready yet)', disabled: true },
  { value: 'terminal', label: 'Terminal only (not ready yet)', disabled: true },
];
const FACTS = [
  ['It runs on your computer', "The Linux machine, your code and your Claude sign-in stay in this browser's storage. Our server sends the files and carries the machine's encrypted web traffic."],
  ['You bring the agent', 'Sign in with your own Claude or ChatGPT account inside the IDE, once. A setup message is ready to send when the repo opens.'],
  ['The first start is the slow one', 'It downloads about 1\u00a0GB, then later starts take seconds. Use Chrome or Edge on a computer with 8\u00a0GB of memory or more.'],
] as const;

export function view(model: Model, h: HtmlBuilder<Message>) {
  const { at, text } = model.wrong;
  const error = (id: 'repo' | 'code') => Field.error({ id: `${id}-error`, errors: at === id && text ? [{ message: text }] : [] }, h);
  const bad = (id: 'repo' | 'code') => at === id && !!text;
  const heading = (words: string): Html => h.h2([h.Class('m-0 text-subtitle font-semibold')], [words]);

  const form = h.form([h.OnSubmit(Message.Submitted()), h.Attribute('novalidate', ''), h.Class('flex flex-col gap-6')], [
    Field.view({ invalid: bad('repo'), children: [
      Field.label({ htmlFor: 'repo', children: ['GitHub repository'] }, h),
      h.div([h.Class('flex gap-2')], [
        h.div([h.Class('min-w-0 flex-1')], [Input.view({
          id: 'repo', name: 'repo', value: model.repo, placeholder: 'github.com/owner/repository', autoComplete: 'off', invalid: bad('repo'),
          ...(bad('repo') ? { describedBy: 'repo-error' } : {}), onInput: (value) => Message.RepoTyped({ value }),
          attributes: [h.Attribute('inputmode', 'url'), h.Attribute('autocapitalize', 'off'), h.Attribute('spellcheck', 'false')],
        }, h)]),
        Button.view({ type: 'submit', loading: model.opening, children: ['Open'] }, h),
      ]),
      error('repo'),
    ] }, h),
    model.asksCode ? Field.view({ invalid: bad('code'), children: [
      Field.label({ htmlFor: 'code', children: ['Access code'] }, h),
      Input.view({ id: 'code', type: 'password', value: model.code, placeholder: 'GitShort is in private testing', autoComplete: 'current-password', invalid: bad('code'), ...(bad('code') ? { describedBy: 'code-error' } : {}), onInput: (value) => Message.CodeTyped({ value }) }, h),
      error('code'),
    ] }, h) : null,
    Field.set({ children: [
      Field.legend({ variant: 'label', children: ['IDE'] }, h),
      h.submodel({ slotId: 'ide', model: model.ides, view: RadioGroup.view, toParentMessage: (message) => Message.Ides({ message }), viewInputs: { items: IDES, label: 'IDE', value: model.ide, name: 'ide' } }),
      Field.description({ id: 'ide-about', children: ['Banda shows agents, terminal, browser, diff and files side by side.'] }, h),
    ] }, h),
  ]);

  const recent = model.recent.length ? h.section([h.Class('flex flex-col gap-2')], [
    heading('Open again'),
    h.div([h.Class('relative isolate -mx-3 flex flex-col'), h.OnMount(Hover())], model.recent.map((name) =>
      h.a([h.Key(name), h.DataAttribute('item', ''), h.Href(`/${name}`), h.Class('relative z-1 rounded-lg px-3 py-2 text-body text-muted-foreground no-underline transition-colors duration-80 hover:text-foreground outline-none focus-visible:ring-1 focus-visible:ring-[color:var(--focus-ring)] break-all')], [name]))),
  ]) : null;

  return {
    title: 'GitShort: open a GitHub repository and run it in your browser',
    body: h.div([h.Class('flex min-h-screen flex-col')], [
      h.header([h.Class('flex items-center gap-3 px-7 py-5')], [
        h.a([h.Href('/'), h.Class('inline-flex items-center gap-2.5 text-title font-semibold text-foreground no-underline')], [h.img([h.Src('/_/site/icon.svg'), h.Alt(''), h.Width('26'), h.Height('26')]), 'GitShort']),
        model.asksCode ? Badge.view({ size: 'compact', children: ['Private testing'] }, h) : null,
      ]),
      h.main([h.Class('mx-auto flex w-[min(600px,100%-40px)] flex-1 flex-col gap-9 pt-[clamp(20px,8vh,88px)] pb-16')], [
        h.div([h.Class('flex flex-col gap-4')], [
          h.h1([h.Class('m-0 text-[clamp(34px,6vw,48px)] leading-[1.08] font-semibold tracking-[-0.03em]')], ['Open a GitHub repo.', h.br([]), 'Run it right here.']),
          h.p([h.Class('m-0 max-w-[56ch] text-[15px] leading-6 text-muted-foreground')], ['Your repository opens in an IDE on a Linux machine inside this browser tab. Your own Claude or Codex sets the app up, runs it, and changes it with you.']),
        ]),
        model.note.text ? h.submodel({ slotId: 'note', model: model.banner, view: Banner.view, toParentMessage: (message) => Message.Noted({ message }), viewInputs: { title: model.note.text, status: model.note.status, role: 'status', dismissible: model.note.status === 'info' } }) : null,
        form,
        recent,
        h.p([h.Class('m-0 text-body text-muted-foreground')], [
          h.span([h.Class('text-foreground')], ['Already on GitHub?']), ' Change ',
          h.code([], [h.s([h.Class('text-muted-foreground')], ['github']), '.com/owner/repo']), ' to ',
          h.code([], [h.span([h.Class('text-[color:var(--fluid-accent)]')], ['gitshort']), '.com/owner/repo']),
        ]),
        h.section([h.Class('grid gap-6 border-0 border-t border-solid border-border pt-8 sm:grid-cols-3')], FACTS.map(([name, words]) =>
          h.div([h.Class('flex flex-col gap-1.5')], [heading(name), h.p([h.Class('m-0 text-body text-muted-foreground')], [words])]))),
      ]),
      h.footer([h.Class('px-7 pt-5 pb-7 text-center text-caption text-muted-foreground')], [
        "Open a repository only if you trust it: its code runs next to your agent's sign-in. ",
        h.a([h.Href('/_/site/notices.txt'), h.Class('text-foreground underline underline-offset-2')], ['Open-source notices']),
      ]),
    ]),
  };
}

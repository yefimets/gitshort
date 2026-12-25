// What is seen while the VM starts, why it did not, and what still installs behind the open window.
// vm/host.js says all of it through one port and hears the button through another.
import { Effect, Schema } from 'effect';
import { Command, Port, Runtime, Subscription, type Update } from 'foldkit';
import type { HtmlBuilder } from 'foldkit/html';
import { defineMessageUnion } from 'foldkit/message';
import * as Button from '../fluid/components/button';

const Failure = Schema.Struct({ message: Schema.String, log: Schema.String, act: Schema.String });
const Model = Schema.Struct({
  open: Schema.Boolean,
  name: Schema.String,
  about: Schema.String,
  text: Schema.String,
  share: Schema.Number,
  failed: Schema.NullOr(Failure),
  chip: Schema.String,
});
type Model = typeof Model.Type;
const Said = Schema.Struct({
  open: Schema.optional(Schema.Boolean), name: Schema.optional(Schema.String), about: Schema.optional(Schema.String), text: Schema.optional(Schema.String),
  share: Schema.optional(Schema.Number), failed: Schema.optional(Schema.NullOr(Failure)), chip: Schema.optional(Schema.String),
});
export type Said = typeof Said.Type;

const Message = defineMessageUnion({ Heard: { said: Said }, Acted: {}, Done: {} });
type Message = typeof Message.Type;

const ports = { inbound: { said: Port.inbound(Said) }, outbound: { acted: Port.outbound(Schema.Boolean) } };
const Act = Command.define('Act', { messages: [Message.Done], execute: Port.emit(ports.outbound.acted, true).pipe(Effect.as(Message.Done())) });

function update(model: Model, message: Message): Update.Return<Model, Message> {
  switch (message._tag) {
    case 'Heard': return { model: { ...model, ...message.said } };
    case 'Acted': return { model, commands: [Act()] };
    case 'Done': return { model };
  }
}

function view(model: Model, h: HtmlBuilder<Message>) {
  const { failed } = model, percent = Math.round(model.share * 100);
  if (!model.open) {
    return h.div([], [model.chip
      ? h.div([h.Role('status'), h.Class('gs-in pointer-events-none fixed top-13 right-5 z-40 max-w-80 rounded-xl bg-surface-5 px-3 py-1.5 text-caption text-foreground shadow-surface-5')], [model.chip])
      : null]);
  }
  return h.div([h.Class('fixed inset-0 z-[9999] grid place-items-center overflow-auto bg-background text-center text-body text-muted-foreground')], [
    h.div([h.Class('flex w-[min(420px,86vw)] flex-col items-center pt-6 pb-[8vh]')], [
      h.img([h.Src('/_/site/icon.svg'), h.Alt(''), h.Width('52'), h.Height('52'), h.Class('mb-5')]),
      h.h1([h.Class('m-0 text-[20px] leading-7 font-semibold tracking-[-0.01em] text-foreground [overflow-wrap:anywhere]')], [model.name]),
      model.about ? h.p([h.Class('m-0 mt-1')], [model.about]) : null,
      failed ? null : h.div([
        h.Role('progressbar'), h.AriaLabel('Starting'), h.Attribute('aria-valuemin', '0'), h.Attribute('aria-valuemax', '100'), h.Attribute('aria-valuenow', String(percent)),
        h.Class('mt-7 h-1 w-full overflow-hidden rounded-full bg-surface-4'),
      ], [h.div([h.Class('h-full w-full origin-left rounded-full bg-[color:var(--fluid-accent)] transition-transform duration-240 ease-out motion-reduce:transition-none'), h.Style({ transform: `scaleX(${model.share})` })], [])]),
      h.p([h.Role(failed ? 'alert' : 'status'), h.Class(failed ? 'm-0 mt-6 text-[15px] leading-6 whitespace-pre-line text-foreground [overflow-wrap:anywhere]' : 'm-0 mt-3 tabular-nums')], [failed ? failed.message : model.text]),
      failed?.log ? h.pre([h.Tabindex(0), h.Class('m-0 mt-4 max-h-[24vh] w-full overflow-auto rounded-xl bg-surface-2 p-3 text-left font-mono text-[11px] leading-4 whitespace-pre-wrap')], [failed.log]) : null,
      failed ? h.div([h.Class('mt-6 flex flex-wrap items-center justify-center gap-2')], [
        failed.act ? Button.view({ children: [failed.act], onClick: Message.Acted() }, h) : null,
        // A button's look on a link: it leaves the page.
        h.a([h.Href('/'), h.Class('inline-flex h-9 items-center rounded-[10px] bg-surface-4 px-4 text-body text-foreground no-underline transition-colors duration-80 hover:bg-surface-6 outline-none focus-visible:ring-1 focus-visible:ring-[color:var(--focus-ring)]')], ['Open another repository']),
      ]) : null,
    ]),
  ]);
}

/** Draws it in `container`. `say` changes what is shown; `onAct` hears the button beside a failure. */
export function boot(container: HTMLElement, onAct: () => void) {
  const shown = Runtime.embed(Runtime.makeElement({
    Model, container, ports, update, view,
    init: () => ({ model: { open: true, name: '', about: '', text: 'Starting…', share: 0.02, failed: null, chip: '' } }),
    subscriptions: Subscription.make<Model, Message>()(() => ({ said: Port.subscriptionEntry(ports.inbound.said, (said) => Message.Heard({ said })) })),
  }));
  shown.ports.acted.subscribe(onAct);
  return { say: (said: Said) => void shown.ports.said.send(said) };
}

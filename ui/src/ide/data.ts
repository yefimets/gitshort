// What GitShort's server (github.mjs) and git in the VM (vm/publish.js) answer.
import { Schema } from 'effect';

const Who = { login: Schema.optional(Schema.NullOr(Schema.String)), avatar: Schema.optional(Schema.NullOr(Schema.String)) };
export const Me = Schema.Struct({ login: Schema.optional(Schema.String), id: Schema.optional(Schema.Number) });
export type Me = typeof Me.Type;

export const Need = Schema.Struct({ kind: Schema.Literals(['invite', 'review', 'assigned', 'merge']), id: Schema.optional(Schema.Number), ...Who, text: Schema.String, url: Schema.String, at: Schema.String });
export type Need = typeof Need.Type;
export const Commit = Schema.Struct({ ...Who, text: Schema.String, url: Schema.String, at: Schema.String, branch: Schema.String });
export const News = Schema.Struct({ needs: Schema.Array(Need), commits: Schema.Array(Commit) });
export type News = typeof News.Type;

export const Person = Schema.Struct({ ...Who, id: Schema.optional(Schema.Number), role: Schema.optional(Schema.String) });
export type Person = typeof Person.Type;
/** None of it but the empty lists when nothing here is the visitor's to share. */
export const Access = Schema.Struct({
  owner: Schema.String, repo: Schema.String, private: Schema.Boolean, admin: Schema.Boolean, org: Schema.Boolean, copy: Schema.Boolean, fork: Schema.Boolean,
  people: Schema.Array(Person), invited: Schema.Array(Person),
});
export type Access = typeof Access.Type;

/** An app that runs in the VM, and one that friends can open by a link (vm/share.js). */
export const App = Schema.Struct({ port: Schema.Number, title: Schema.String });
export type App = typeof App.Type;
export const Shared = Schema.Struct({ port: Schema.Number, url: Schema.String, state: Schema.Literals(['starting', 'live', 'away']) });
export type Shared = typeof Shared.Type;

export const Changed = Schema.Struct({ path: Schema.String, how: Schema.String, on: Schema.Boolean });
export const Look = Schema.Struct({ base: Schema.String, name: Schema.String, ahead: Schema.Number, workflows: Schema.Boolean, private: Schema.Boolean, files: Schema.Array(Changed) });
export type Look = typeof Look.Type;
export const Target = Schema.Struct({ owner: Schema.String, repo: Schema.String, fork: Schema.Boolean, private: Schema.Boolean });
export type Target = typeof Target.Type;

export const Problem = Schema.Struct({ message: Schema.String, status: Schema.optional(Schema.Number), needs: Schema.optional(Schema.String) });
export type Problem = typeof Problem.Type;
export const problem = (error: unknown): Problem => {
  const e = error as { message?: string; status?: number; needs?: string };
  return { message: e?.message ?? String(error), ...(e?.status ? { status: e.status } : {}), ...(e?.needs ? { needs: e.needs } : {}) };
};

export function ago(at: string): string {
  if (!at) return 'no date';
  const s = Math.max(0, (Date.now() - Date.parse(at)) / 1000), f = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
  if (!(s >= 60)) return 'just now';
  return s < 3600 ? f.format(-Math.floor(s / 60), 'minute') : s < 86400 ? f.format(-Math.floor(s / 3600), 'hour') : s < 30 * 86400 ? f.format(-Math.floor(s / 86400), 'day') : new Date(at).toLocaleDateString('en', { day: 'numeric', month: 'short', year: 'numeric' });
}

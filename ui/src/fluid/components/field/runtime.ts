import { defineSilentMount } from '../silent-mount';
import { Effect } from 'effect';
import { linkDescriptions } from './behaviour';
export { linkDescriptions };
export const Mounted = defineSilentMount('Field.Descriptions', {
  execute: ({ element }) =>
    Effect.acquireRelease(
      Effect.sync(() => (element instanceof HTMLElement ? linkDescriptions(element) : () => {})),
      (cleanup) => Effect.sync(cleanup),
    ).pipe(Effect.andThen(Effect.never)),
});

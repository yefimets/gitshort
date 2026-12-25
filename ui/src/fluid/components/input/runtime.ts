import { defineSilentMount } from '../silent-mount';
import { Effect } from 'effect';
import { mountInputEnhancements, stepInput } from './behaviour';
export { stepInput };
export const Mounted = defineSilentMount('Input.NativeEnhancements', {
  execute: ({ element }) =>
    Effect.acquireRelease(
      Effect.sync(() =>
        element instanceof HTMLElement ? mountInputEnhancements(element) : () => {},
      ),
      (cleanup) => Effect.sync(cleanup),
    ).pipe(Effect.andThen(Effect.never)),
});

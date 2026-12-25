import { defineSilentMount } from '../silent-mount';
import { Effect } from 'effect';
import { mountControlKeys } from './keys';
export const Mounted = defineSilentMount('Checkbox.ControlKeys', {
  execute: ({ element }) =>
    Effect.acquireRelease(
      Effect.sync(() =>
        element instanceof HTMLButtonElement ? mountControlKeys(element) : () => {},
      ),
      (cleanup) => Effect.sync(cleanup),
    ).pipe(Effect.andThen(Effect.never)),
});

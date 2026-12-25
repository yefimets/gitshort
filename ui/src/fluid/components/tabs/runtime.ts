import { defineSilentMount } from '../silent-mount';
import { Effect } from 'effect';
import { mountTabs } from './behaviour';

export const Mounted = defineSilentMount('Tabs.Visuals', {
  execute: ({ element }) =>
    Effect.acquireRelease(
      Effect.sync(() => (element instanceof HTMLElement ? mountTabs(element) : () => {})),
      (dispose) => Effect.sync(dispose),
    ).pipe(Effect.andThen(Effect.never)),
});

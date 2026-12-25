import { defineSilentMount } from '../silent-mount';
import { Effect } from 'effect';
import { mountRadioGroup } from './behaviour';

export const Mounted = defineSilentMount('RadioGroup.Mount', {
  execute: ({ element }) =>
    Effect.acquireRelease(
      Effect.sync(() =>
        element instanceof HTMLElement
          ? mountRadioGroup(element, { horizontalKeys: true })
          : () => {},
      ),
      (dispose) => Effect.sync(dispose),
    ).pipe(Effect.andThen(Effect.never)),
});

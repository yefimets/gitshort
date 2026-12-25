import { Animation } from '@foldkit/ui';
import { Effect, Queue, Schema, Stream } from 'effect';
import { Mount } from 'foldkit';
import { MotionConfig, defaultMotion, mountBanner } from './behaviour';
export { MotionConfig, defaultMotion };
import { Message } from './state';
export const Mounted = Mount.defineStream('Banner.Motion', {
  args: { config: MotionConfig, fixed: Schema.Boolean },
  messages: [Message.Animation],
  execute: ({ element, config, fixed }) =>
    Stream.callback<typeof Message.Animation.Type>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() =>
          element instanceof HTMLElement
            ? mountBanner(element, { config, fixed }, (generation) =>
                Queue.offerUnsafe(
                  queue,
                  Message.Animation({ message: Animation.Message.EndedAnimation({ generation }) }),
                ),
              )
            : () => {},
        ),
        (cleanup) => Effect.sync(cleanup),
      ),
    ),
});

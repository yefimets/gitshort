import * as classes from './classes';
import { Checkbox as Primitive } from '@foldkit/ui';
import type { Html, HtmlBuilder } from 'foldkit/html';
import { Mount } from 'foldkit';
import { Effect, Queue, Schema, Stream } from 'effect';
import { defineMessageUnion } from 'foldkit/message';

export interface Props<Message> {
  readonly id: string;
  readonly label: string;
  readonly checked?: boolean;
  readonly defaultChecked?: boolean;
  readonly indeterminate?: boolean;
  readonly onToggle: (checked: boolean) => Message;
  readonly disabled?: boolean;
  readonly readOnly?: boolean;
  readonly name?: string;
  readonly value?: string;
  readonly size?: 'default' | 'compact';
  readonly radius?: 'rounded' | 'pill' | 'sharp';
}
const NativeMessage = defineMessageUnion({ Changed: { checked: Schema.Boolean } });
export const NativeCheckbox = Mount.defineStream('Checkbox.Native', {
  messages: [NativeMessage.Changed],
  execute: ({ element }) =>
    Stream.callback<typeof NativeMessage.Changed.Type>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          if (!(element instanceof HTMLInputElement)) return () => {};
          const change = () =>
            Queue.offerUnsafe(queue, NativeMessage.Changed({ checked: element.checked }));
          const click = (event: Event) => {
            if (element.getAttribute('aria-readonly') === 'true') event.preventDefault();
          };
          element.addEventListener('change', change);
          element.addEventListener('click', click);
          return () => {
            element.removeEventListener('change', change);
            element.removeEventListener('click', click);
          };
        }),
        (cleanup) => Effect.sync(cleanup),
      ),
    ),
});

function nativeView<Message>(props: Props<Message>, h: HtmlBuilder<Message>): Html {
  const look = { ...props, checked: false };
  return h.label(
    [h.Class(classes.nativeRow(look, props.disabled)), h.DataAttribute('slot', 'checkbox-row')],
    [
      h.input([
        h.Id(props.id),
        h.Type('checkbox'),
        h.Class(classes.nativeInput),
        h.Disabled(!!props.disabled),
        ...(props.name === undefined ? [] : [h.Name(props.name)]),
        h.Attribute('value', props.value ?? 'on'),
        ...(props.defaultChecked ? [h.Attribute('checked', '')] : []),
        ...(props.readOnly ? [h.Attribute('aria-readonly', 'true')] : []),
        h.OnMount(Mount.mapMessage(NativeCheckbox(), ({ checked }) => props.onToggle(checked))),
      ]),
      h.span(
        [h.Class(classes.glyph(look) + ' ' + classes.nativeGlyph), h.AriaHidden(true)],
        [
          h.span([h.Class(classes.border(look)), h.DataAttribute('slot', 'checkbox-border')], []),
          h.svg(
            [
              h.Class(classes.check(look)),
              h.ViewBox('0 0 24 24'),
              h.Fill('none'),
              h.Stroke('currentColor'),
              h.StrokeWidth('2'),
              h.StrokeLinecap('round'),
              h.StrokeLinejoin('round'),
            ],
            [h.path([h.D('M6 12L10 16L18 8'), h.PathLength('1')], [])],
          ),
        ],
      ),
      h.span(
        [h.Class(classes.label(look) + ' ' + classes.nativeLabel + ' text-site-body')],
        [props.label],
      ),
    ],
  );
}

export function view<Message>(props: Props<Message>, h: HtmlBuilder<Message>): Html {
  if (props.checked === undefined) return nativeView(props, h);
  return controlled({ ...props, checked: props.checked }, h);
}

function controlled<Message>(
  props: Props<Message> & { readonly checked: boolean },
  h: HtmlBuilder<Message>,
): Html {
  return Primitive.view(
    {
      id: props.id,
      isChecked: props.checked,
      isIndeterminate: props.indeterminate,
      onToggle: props.onToggle,
      isDisabled: props.disabled,
      isReadOnly: props.readOnly,
      name: props.name,
      value: props.value,
      toView: ({ checkbox, hiddenInput }) =>
        h.div(
          [h.DataAttribute('slot', 'checkbox-item')],
          [
            h.button(
              [
                ...checkbox,
                h.Id(props.id),
                h.Disabled(!!props.disabled),
                h.Class(classes.row(props)),
                h.DataAttribute('slot', 'checkbox-row'),
                ...(props.size ? [h.DataAttribute('size', props.size)] : []),
                ...(props.radius ? [h.DataAttribute('radius', props.radius)] : []),
              ],
              [
                h.span(
                  [
                    h.Class(classes.glyph(props)),
                    h.DataAttribute('slot', 'checkbox-glyph'),
                    h.AriaHidden(true),
                  ],
                  [
                    h.span(
                      [h.Class(classes.border(props)), h.DataAttribute('slot', 'checkbox-border')],
                      [],
                    ),
                    h.svg(
                      [
                        h.Class(classes.check(props)),
                        h.DataAttribute('slot', 'checkbox-check'),
                        h.ViewBox('0 0 24 24'),
                        h.Fill('none'),
                        h.Stroke('currentColor'),
                        h.StrokeWidth('2'),
                        h.StrokeLinecap('round'),
                        h.StrokeLinejoin('round'),
                      ],
                      [
                        h.path(
                          [
                            h.D(props.indeterminate ? 'M7 12H17' : 'M6 12L10 16L18 8'),
                            h.PathLength('1'),
                          ],
                          [],
                        ),
                      ],
                    ),
                  ],
                ),
                h.span(
                  [
                    h.Id(Primitive.labelId(props.id)),
                    h.Class(classes.label(props)),
                    h.DataAttribute('slot', 'checkbox-label'),
                  ],
                  [
                    h.span(
                      [
                        h.Class(classes.sizer),
                        h.DataAttribute('slot', 'checkbox-sizer'),
                        h.Style({ 'font-variation-settings': classes.semibold }),
                        h.AriaHidden(true),
                      ],
                      [props.label],
                    ),
                    h.span(
                      [
                        h.Class(classes.text(props)),
                        h.DataAttribute('slot', 'checkbox-text'),
                        h.Style({ 'font-variation-settings': classes.weight(props) }),
                      ],
                      [props.label],
                    ),
                  ],
                ),
              ],
            ),
            props.name
              ? h.input([...hiddenInput, h.Disabled(!!props.disabled || !props.checked)])
              : null,
          ],
        ),
    },
    h,
  );
}

export * as Control from './control';

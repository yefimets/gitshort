import { RadioGroup as Primitive } from '@foldkit/ui';
import { Option } from 'effect';
import { Submodel } from 'foldkit';
import { Mounted } from './runtime';
import * as classes from './classes';

const behavior = Primitive.create();
export const Model = Primitive.Model;
export type Model = Primitive.Model;
export const Message = Primitive.Message;
export type Message = Primitive.Message;
export const init = Primitive.init;
export const update = behavior.update;
export type OutMessage = Primitive.OutMessage;
export interface Item {
  readonly value: string;
  readonly label: string;
  readonly disabled?: boolean;
  readonly className?: string;
  readonly attributes?: Readonly<Record<string, string>>;
}
export interface Props {
  readonly items: readonly Item[];
  readonly value?: string;
  readonly label: string;
  readonly size?: 'default' | 'compact';
  readonly radius?: 'rounded' | 'pill' | 'sharp';
  readonly disabled?: boolean;
  readonly name?: string;
}
export const view = Submodel.defineView<Model, Message, Props>((model, props, h) =>
  h.submodel({
    slotId: 'behavior',
    model,
    view: behavior.view,
    toParentMessage: (message) => message,
    viewInputs: {
      options: props.items.map((item) => item.value),
      selectedValue: Option.fromUndefinedOr(props.value),
      ariaLabel: props.label,
      orientation: 'Vertical',
      name: props.name,
      isDisabled: props.disabled,
      isOptionDisabled: (_, index) => !!props.items[index]?.disabled,
      toView: ({ group, options, hiddenInput }) =>
        h.div(
          [
            ...group,
            h.Class(classes.groupClass),
            h.DataAttribute('size', props.size ?? 'default'),
            h.DataAttribute('radius', props.radius ?? 'rounded'),
            h.OnMount(Mounted()),
          ],
          [
            ...options.map((option, index) =>
              h.button(
                [
                  ...Object.entries(props.items[index]?.attributes ?? {}).map(([name, value]) =>
                    h.Attribute(name, value),
                  ),
                  ...option.option,
                  h.Class(classes.row(props, props.items[index]?.className)),
                  h.Disabled(option.isDisabled),
                ],
                [
                  h.span(
                    [h.Class(classes.glyph(props)), h.AriaHidden(true)],
                    [
                      h.span([h.Class(classes.border(option.value === props.value))], []),
                      h.span(
                        [h.Class(classes.dot), h.DataAttribute('slot', 'radio-dot')],
                        [h.span([h.Class(classes.dotFill(props))], [])],
                      ),
                    ],
                  ),
                  h.span(
                    [...option.label, h.Class(classes.label(props))],
                    [
                      h.span(
                        [
                          h.Class(classes.sizer),
                          h.Style({ 'font-variation-settings': classes.semibold }),
                          h.AriaHidden(true),
                        ],
                        [props.items[option.index]?.label ?? option.value],
                      ),
                      h.span(
                        [
                          h.Class(classes.text(option.value === props.value)),
                          h.Style({
                            'font-variation-settings': classes.weight(option.value === props.value),
                          }),
                        ],
                        [props.items[option.index]?.label ?? option.value],
                      ),
                    ],
                  ),
                ],
              ),
            ),
            props.name ? h.input(hiddenInput) : null,
          ],
        ),
    },
  }),
);

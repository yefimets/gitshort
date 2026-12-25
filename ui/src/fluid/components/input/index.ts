import { Input as Primitive } from '@foldkit/ui';
import type { Attribute, ChildAttribute, Html, HtmlBuilder } from 'foldkit/html';
import { icon } from '../icons';
import { Mounted } from './runtime';
import * as classes from './classes';
export interface Props<Message> {
  readonly id: string;
  readonly value?: string;
  readonly defaultValue?: string;
  readonly onInput?: (value: string) => Message;
  readonly onFiles?: (files: readonly File[]) => Message;
  readonly type?: string;
  readonly placeholder?: string;
  readonly name?: string;
  readonly ariaLabel?: string;
  readonly describedBy?: string;
  readonly disabled?: boolean;
  readonly readOnly?: boolean;
  readonly invalid?: boolean;
  readonly required?: boolean;
  readonly min?: number;
  readonly max?: number;
  readonly step?: number | 'any';
  readonly maxLength?: number;
  readonly autoComplete?: string;
  readonly accept?: string;
  readonly multiple?: boolean;
  readonly size?: 'default' | 'compact';
  readonly radius?: 'rounded' | 'pill' | 'sharp';
  readonly icons?: string;
  readonly attributes?: readonly (Attribute<Message> | ChildAttribute)[];
}
export function view<Message>(props: Props<Message>, h: HtmlBuilder<Message>): Html {
  const type = props.type ?? 'text';
  return Primitive.view(
    {
      id: props.id,
      type,
      value: type === 'file' ? undefined : props.value,
      onInput: type === 'file' ? undefined : props.onInput,
      placeholder: props.placeholder,
      name: props.name,
      isDisabled: props.disabled,
      isReadOnly: props.readOnly,
      isInvalid: props.invalid,
      toView: ({ input }) => {
        const control = h.input([
          ...input,
          ...(type !== 'file' && props.value === undefined && props.defaultValue !== undefined
            ? [h.Attribute('value', props.defaultValue)]
            : []),
          h.Class(classes.field(props)),
          h.Style({ 'font-variation-settings': classes.weight }),
          h.DataAttribute('slot', 'input'),
          h.DataAttribute('size', props.size ?? 'default'),
          h.DataAttribute('radius', props.radius ?? 'rounded'),
          ...(props.ariaLabel ? [h.AriaLabel(props.ariaLabel)] : []),
          ...(props.describedBy ? [h.AriaDescribedBy(props.describedBy)] : []),
          ...(props.required ? [h.Required(true)] : []),
          ...(props.min !== undefined ? [h.Min(String(props.min))] : []),
          ...(props.max !== undefined ? [h.Max(String(props.max))] : []),
          ...(props.step !== undefined ? [h.Step(String(props.step))] : []),
          ...(props.maxLength !== undefined ? [h.Maxlength(props.maxLength)] : []),
          ...(props.autoComplete ? [h.Autocomplete(props.autoComplete)] : []),
          ...(props.accept ? [h.Accept(props.accept)] : []),
          ...(props.multiple ? [h.Multiple(true)] : []),
          ...(props.onFiles ? [h.OnFileChange(props.onFiles)] : []),
          ...(props.attributes ?? []),
        ]);
        if (type !== 'file' && type !== 'number') return control;
        return h.span(
          [
            h.Class(classes.wrapper),
            h.DataAttribute('slot', `input-${type}`),
            h.DataAttribute('kind', type),
            h.DataAttribute('size', props.size ?? 'default'),
            h.DataAttribute('radius', props.radius ?? 'rounded'),
            h.OnMount(Mounted()),
          ],
          [
            type === 'file'
              ? h.span(
                  [
                    h.Class(classes.fileIcon(props)),
                    h.DataAttribute('slot', 'input-file-icon'),
                    h.AriaHidden(true),
                  ],
                  [icon('file', props.icons, h)],
                )
              : null,
            control,
            type === 'number'
              ? h.span(
                  [
                    h.Class(classes.steps),
                    h.DataAttribute('slot', 'input-steps'),
                    h.Style({ right: classes.inset(props) + 'px' }),
                  ],
                  ([-1, 1] as const).map((direction) =>
                    h.button(
                      [
                        h.Type('button'),
                        h.Tabindex(-1),
                        h.Class(classes.step(props)),
                        h.DataAttribute('slot', 'input-step'),
                        h.Style({ 'border-radius': classes.stepRadius(props) }),
                        h.DataAttribute('input-step', String(direction)),
                        h.AriaLabel(direction === 1 ? 'Increase' : 'Decrease'),
                        h.Disabled(!!props.disabled || !!props.readOnly),
                      ],
                      [icon(direction === 1 ? 'plus' : 'minus', props.icons, h)],
                    ),
                  ),
                )
              : null,
          ],
        );
      },
    },
    h,
  );
}

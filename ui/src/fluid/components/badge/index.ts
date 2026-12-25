import type { Attribute, Html, HtmlBuilder } from 'foldkit/html';
import { colors, type Color } from './colors';
import { badgeClass, dotClass, labelClass, dotStyle, solidStyle } from './classes';

export { colors, type Color };
export type Size = 'default' | 'compact' | 'sm' | 'md' | 'lg';
export interface Props<Message> {
  readonly children: readonly (Html | string)[];
  readonly color?: Color;
  readonly variant?: 'solid' | 'dot' | 'ghost';
  readonly size?: Size;
  readonly radius?: 'rounded' | 'pill' | 'sharp';
  readonly className?: string;
  readonly attributes?: readonly Attribute<Message>[];
}
export function view<Message>(props: Props<Message>, h: HtmlBuilder<Message>): Html {
  const color = props.color ?? 'gray',
    variant = props.variant ?? 'solid';
  const size = props.size === 'sm' || props.size === 'compact' ? 'compact' : 'default';
  return h.span(
    [
      h.Class(badgeClass(variant, size, props.radius, props.className)),
      h.DataAttribute('size', size),
      h.DataAttribute('radius', props.radius ?? 'rounded'),
      h.DataAttribute('variant', variant),
      h.DataAttribute('color', color),
      ...(variant === 'solid' ? [h.Style(solidStyle(color))] : []),
      ...(props.attributes ?? []),
    ],
    [
      variant === 'dot' || variant === 'ghost'
        ? h.span([h.Class(dotClass), h.Style(dotStyle(color, size)), h.AriaHidden(true)], [])
        : null,
      h.span([h.Class(labelClass)], props.children),
    ],
  );
}

import * as KeyCap from '../key-cap';
import { ariaKeyShortcuts } from '../key-cap/keys';
import { Button as Primitive } from '@foldkit/ui';
import type { Attribute, ChildAttribute, Html, HtmlBuilder } from 'foldkit/html';
import {
  buttonClass,
  buttonSize,
  buttonActive,
  type PopupType,
  surfaceClass,
  contentClass,
  reservedClass,
  spinnerClass,
  turnClass,
  breatheClass,
  renderedIconClass,
  iconOnlyClass,
  labelClass,
  type Variant,
  type Size,
} from './classes';
export { buttonClass, type Variant, type Size } from './classes';
export interface Props<Message> {
  readonly children: readonly (Html | string)[];
  readonly onClick?: Message;
  readonly variant?: Variant;
  readonly size?: Size;
  readonly radius?: 'rounded' | 'pill' | 'sharp';
  readonly disabled?: boolean;
  readonly loading?: boolean;
  readonly active?: boolean;
  readonly 'aria-expanded'?: boolean | 'true' | 'false';
  readonly 'aria-haspopup'?: PopupType;
  readonly type?: 'button' | 'submit' | 'reset';
  readonly label?: string;
  readonly leadingIcon?: Html;
  readonly trailingIcon?: Html;
  readonly shortcut?: string | readonly string[];
  readonly className?: string;
  readonly attributes?: readonly (Attribute<Message> | ChildAttribute)[];
}
/** Fluid visuals for a button whose interaction may be owned by another
 * Foldkit UI primitive, such as Menu. The caller supplies the native element. */
export function decoration<Message>(props: Props<Message>, h: HtmlBuilder<Message>) {
  const size = buttonSize(props.size);
  const iconOnly = size === 'icon' || size === 'icon-compact';
  const iconSize = size === 'compact' || size === 'icon-compact' ? '14' : '16';
  const expanded = props['aria-expanded'];
  const popup = props['aria-haspopup'];
  const attribute = (name: string) =>
    [...(props.attributes ?? [])]
      .reverse()
      .map((entry) =>
        '__childAttribute' in entry ? (entry.attribute as Attribute<Message>) : entry,
      )
      .find(
        (attr) =>
          (attr._tag === 'Attribute' && attr.key === name) ||
          (name === 'aria-expanded' && attr._tag === 'AriaExpanded'),
      );
  const expandedAttr = attribute('aria-expanded');
  const popupAttr = attribute('aria-haspopup');
  const active = buttonActive(
    props.active,
    expanded ??
      (expandedAttr && 'value' in expandedAttr
        ? (expandedAttr.value as Props<Message>['aria-expanded'])
        : undefined),
    popup ?? (popupAttr && 'value' in popupAttr ? (popupAttr.value as PopupType) : undefined),
  );
  const content = iconOnly
    ? props.children
    : [
        props.leadingIcon
          ? h.span(
              [h.Class(renderedIconClass(iconSize === '14', !!props.loading))],
              [props.leadingIcon],
            )
          : null,
        h.span([h.Class(labelClass)], props.children),
        props.trailingIcon
          ? h.span(
              [h.Class(renderedIconClass(iconSize === '14', !!props.loading))],
              [props.trailingIcon],
            )
          : null,
        props.shortcut?.length
          ? KeyCap.keys(
              {
                keys: props.shortcut,
                tone: (props.variant ?? 'primary') === 'primary' ? 'inverted' : 'default',
                attributes: [h.AriaHidden(true)],
              },
              h,
            )
          : null,
      ];
  return {
    attributes: [
      h.Disabled(!!props.disabled || !!props.loading),
      h.Class(buttonClass(props)),
      h.DataAttribute('variant', props.variant ?? 'primary'),
      h.DataAttribute('size', size),
      h.DataAttribute('radius', props.radius ?? 'rounded'),
      h.DataAttribute('active', String(active)),
      ...(expanded !== undefined ? [h.Attribute('aria-expanded', String(expanded))] : []),
      ...(popup !== undefined ? [h.Attribute('aria-haspopup', String(popup))] : []),
      h.DataAttribute('loading', String(!!props.loading)),
      ...(props.loading ? [h.Attribute('aria-busy', 'true')] : []),
      ...(!iconOnly && props.shortcut?.length
        ? [h.Attribute('aria-keyshortcuts', ariaKeyShortcuts(props.shortcut))]
        : []),
      ...(props.label ? [h.AriaLabel(props.label)] : []),
      ...(!iconOnly && props.leadingIcon ? [h.DataAttribute('leading', '')] : []),
      ...(!iconOnly && props.trailingIcon ? [h.DataAttribute('trailing', '')] : []),
      ...(props.attributes ?? []),
    ],
    children: [
      h.span([h.Class(surfaceClass({ ...props, active })), h.AriaHidden(true)], []),
      h.span(
        [h.Class(contentClass)],
        [
          ...(props.loading
            ? [h.span([h.Class(reservedClass)], content)]
            : iconOnly
              ? [h.span([h.Class(iconOnlyClass)], content)]
              : content),
          props.loading
            ? h.span(
                [h.Class(spinnerClass), h.AriaHidden(true)],
                [
                  h.svg(
                    [h.Width(iconSize), h.Height(iconSize), h.ViewBox('0 0 16 16'), h.Fill('none')],
                    [
                      h.g(
                        [h.Class(turnClass)],
                        [
                          h.circle(
                            [
                              h.Cx('8'),
                              h.Cy('8'),
                              h.R('6.25'),
                              h.Stroke('currentColor'),
                              h.StrokeWidth('1.5'),
                              h.StrokeLinecap('round'),
                              h.Attribute('pathLength', '100'),
                              h.Attribute('transform', 'rotate(-90 8 8)'),
                              h.Class(breatheClass),
                            ],
                            [],
                          ),
                        ],
                      ),
                    ],
                  ),
                ],
              )
            : null,
        ],
      ),
    ],
  };
}
export function view<Message>(props: Props<Message>, h: HtmlBuilder<Message>): Html {
  const visual = decoration(props, h);
  return Primitive.view(
    {
      onClick: props.onClick,
      isDisabled: !!props.disabled || !!props.loading,
      type: props.type ?? 'button',
      toView: ({ button }) => h.button([...button, ...visual.attributes], visual.children),
    },
    h,
  );
}

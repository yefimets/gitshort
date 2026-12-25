import type { Attribute, Html, HtmlBuilder } from 'foldkit/html';
import { iconDefinitions, iconLibraries, type IconName } from './catalog';
import { lucide } from './data';
export { iconDefinitions, iconLibraries };
export type { IconName } from './data';
/** Licensed source glyphs rendered directly by Foldkit. */
export function icon<Message>(
  name: IconName,
  set: string | undefined,
  h: HtmlBuilder<Message>,
  options: {
    readonly className?: string;
    readonly attributes?: readonly Attribute<Message>[];
  } = {},
): Html {
  const definitions = iconDefinitions[set ?? 'Lucide'] ?? lucide;
  const factories = {
    path: h.path,
    circle: h.circle,
    rect: h.rect,
    line: h.line,
    polyline: h.polyline,
    polygon: h.polygon,
    ellipse: h.ellipse,
  };
  return h.svg(
    [
      h.Attribute('viewBox', '0 0 24 24'),
      h.Class(options.className ?? ''),
      h.Attribute('fill', 'none'),
      h.Attribute('stroke', 'currentColor'),
      h.Attribute('stroke-width', '1.5'),
      h.Attribute('stroke-linecap', 'round'),
      h.Attribute('stroke-linejoin', 'round'),
      h.AriaHidden(true),
      ...(options.attributes ?? []),
    ],
    definitions[name].map(([tag, attrs]) =>
          factories[tag](
            Object.entries(attrs).map(([key, value]) => h.Attribute(key, value)),
            [],
          ),
        ),
  );
}

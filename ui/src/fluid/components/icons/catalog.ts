// GitShort's edit: Lucide only, and it is the default. Untitled UI, the default as installed, does not allow its icons to
// be passed on, which this repository and its site would do; the other sets were 140 KB that nothing here draws.
// An update of Fluid brings them back: take them out again.
import { lucide, type Definitions } from './data';
export const iconLibraries = ['Lucide'] as const;
export type IconLibrary = (typeof iconLibraries)[number];
export const iconDefinitions: Readonly<Record<string, Definitions>> = { Lucide: lucide };
export type { IconName } from './data';

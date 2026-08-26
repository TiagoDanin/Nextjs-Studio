/**
 * @context  UI lib helper at src/cli/ui/lib/entry-href.ts
 * @does     Builds the URL of a single-entry edit screen, carrying the locale being edited
 * @depends  @/lib/locale for the default-locale label
 * @do       Extend here when the entry screen grows more query params
 * @dont     Add fetching or state logic — this is a pure string helper
 */

import { DEFAULT_LOCALE_LABEL } from "@/lib/locale";

/**
 * The default locale is the absence of a `locale` param, matching how the entry
 * page resolves an unsuffixed file.
 */
export function entryHref(
  collectionName: string,
  slug: string,
  locale?: string | null,
): string {
  const base = `/collection/${collectionName}/${encodeURIComponent(slug)}`;
  if (!locale || locale === DEFAULT_LOCALE_LABEL) return base;
  return `${base}?locale=${encodeURIComponent(locale)}`;
}

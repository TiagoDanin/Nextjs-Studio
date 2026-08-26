/**
 * @context  UI lib helper at src/cli/ui/lib/locale.ts
 * @does     Shared vocabulary for locale variants in the UI: the default-locale label and its mapping
 * @depends  nothing — plain constants so both server and client modules can import it
 * @do       Add locale display helpers (flags, names) here
 * @dont     Add "use client" — server components import this too, and a client
 *           module's plain exports cannot be read during server rendering
 */

/** Label used for the entry that carries no locale suffix. */
export const DEFAULT_LOCALE_LABEL = "default";

/** `undefined` means "no locale suffix"; tabs and links need a string to key on. */
export function localeLabel(locale: string | undefined): string {
  return locale ?? DEFAULT_LOCALE_LABEL;
}

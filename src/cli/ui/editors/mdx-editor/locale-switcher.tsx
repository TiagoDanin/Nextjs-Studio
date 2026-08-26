"use client";

/**
 * @context  UI editor — MDX locale switcher at src/cli/ui/editors/mdx-editor/locale-switcher.tsx
 * @does     Binds the shared locale switcher to MDX entries: switching navigates, creating writes a variant file
 * @depends  next/navigation, @/components/locale-switcher, @/lib/locale, @/actions/collections
 * @do       Add locale deletion or duplication actions here
 * @dont     Put locale detection logic here — that belongs in locale-parser.ts
 */

import { useRouter } from "next/navigation";
import { LocaleSwitcher as BaseLocaleSwitcher } from "@/components/locale-switcher";
import { DEFAULT_LOCALE_LABEL } from "@/lib/locale";
import { createLocaleVariant } from "@/actions/collections";

interface Props {
  collectionName: string;
  slug: string;
  currentLocale: string;
  locales: { locale: string; slug: string }[];
}

export function LocaleSwitcher({ collectionName, slug, currentLocale, locales }: Props) {
  const router = useRouter();

  const go = (locale: string) => {
    const params = locale === DEFAULT_LOCALE_LABEL ? "" : `?locale=${locale}`;
    router.push(`/collection/${collectionName}/${slug}${params}`);
  };

  return (
    <BaseLocaleSwitcher
      locales={locales.map((l) => l.locale)}
      current={currentLocale}
      onSelect={go}
      onCreate={(locale) => createLocaleVariant(collectionName, slug, locale)}
      onCreated={(locale) => {
        go(locale);
        router.refresh();
      }}
    />
  );
}

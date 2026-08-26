"use client";

/**
 * @context  UI editor — JSON sheet view at src/cli/ui/editors/json-sheet/json-sheet-editor.tsx
 * @does     Initializes the editor store and composes the sheet toolbar with the data table
 * @depends  @/stores/editor-store, ./sheet-toolbar, ./sheet-table
 * @do       Add sheet-level features (column visibility, filters) here
 * @dont     Put table rendering logic here — that belongs in sheet-table.tsx
 */

import { useEffect, useState, useMemo } from "react";
import { useRouter } from "next/navigation";
import { useEditorStore } from "@/stores/editor-store";
import { SheetToolbar } from "./sheet-toolbar";
import { SheetTable } from "./sheet-table";
import { MediaPicker } from "@/editors/media-picker/media-picker";
import { localeLabel as toLabel } from "@/lib/locale";
import { createJsonLocaleVariant } from "@/actions/collections";
import type { CollectionSummary, LocaleFile, SerializableEntry } from "@/actions/collections";

interface Props {
  collection: CollectionSummary;
  entries: SerializableEntry[];
  filePath: string;
  hasSync?: boolean;
  /** JSON files of the collection paired with their locale; empty for MDX. */
  localeFiles?: LocaleFile[];
  defaultLocale?: string;
}

export function JsonSheetEditor({
  collection,
  entries,
  filePath,
  hasSync,
  localeFiles,
  defaultLocale,
}: Props) {
  const initSheet = useEditorStore((s) => s.initSheet);
  const router = useRouter();
  const isJson = collection.type !== "mdx";

  // JSON locales come from the files on disk, so a variant that is still empty
  // is offered too. MDX has no per-collection files, so its locales are read
  // off the entries.
  const availableLocales = useMemo(() => {
    const source = isJson && localeFiles?.length
      ? localeFiles.map((file) => file.locale)
      : entries.map((entry) => entry.locale);
    const seen = new Set<string>();
    const locales: string[] = [];
    for (const locale of source) {
      const label = toLabel(locale);
      if (seen.has(label)) continue;
      seen.add(label);
      locales.push(label);
    }
    return locales;
  }, [entries, isJson, localeFiles]);

  const hasI18n = availableLocales.length > 1;
  const initialLocale = toLabel(defaultLocale);
  const [selectedLocale, setSelectedLocale] = useState(
    availableLocales.includes(initialLocale) ? initialLocale : availableLocales[0] ?? initialLocale,
  );

  // A variant created from the toolbar arrives on the next render; keep the
  // selection valid when the available locales change under it.
  useEffect(() => {
    if (!availableLocales.includes(selectedLocale)) {
      setSelectedLocale(availableLocales[0] ?? initialLocale);
    }
  }, [availableLocales, selectedLocale, initialLocale]);

  const filteredEntries = useMemo(() => {
    if (!hasI18n) return entries;
    return entries.filter((entry) => toLabel(entry.locale) === selectedLocale);
  }, [entries, selectedLocale, hasI18n]);

  // Rows of a translated file must be written back to that file, not to the
  // default-locale one the page handed down.
  const activeFilePath = useMemo(() => {
    if (!isJson) return filePath;
    const match = localeFiles?.find((file) => toLabel(file.locale) === selectedLocale);
    return match?.filePath ?? filePath;
  }, [isJson, localeFiles, selectedLocale, filePath]);

  useEffect(() => {
    const rows = filteredEntries.map((e) => e.data);
    const mdxSources =
      collection.type === "mdx"
        ? filteredEntries.map((e) => ({ slug: e.slug, filePath: e.filePath, body: e.body ?? "" }))
        : undefined;
    // JSON arrays expose row slugs so each row can be opened on its own edit screen.
    const slugs =
      collection.type === "json-array" ? filteredEntries.map((e) => e.slug) : undefined;
    // Rows opened on their own screen must carry the locale, otherwise the row
    // form would load — and save — the default-locale file.
    const rowLocale = hasI18n ? selectedLocale : undefined;
    initSheet(collection.name, activeFilePath, rows, mdxSources, collection.fields, slugs, rowLocale);
  }, [
    collection.name,
    collection.type,
    collection.fields,
    activeFilePath,
    filteredEntries,
    hasI18n,
    selectedLocale,
    initSheet,
  ]);

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <SheetToolbar
        collectionName={collection.name}
        hasSync={hasSync}
        locales={availableLocales}
        selectedLocale={selectedLocale}
        onLocaleChange={setSelectedLocale}
        // MDX variants are per entry, created from the entry's own editor.
        onCreateLocale={
          isJson ? (locale) => createJsonLocaleVariant(collection.name, locale) : undefined
        }
        onLocaleCreated={(locale) => {
          setSelectedLocale(locale);
          router.refresh();
        }}
      />
      <div className="studio-canvas overflow-y-auto px-4 py-4 md:px-6">
        <div className="overflow-hidden rounded-xl border bg-card">
          <SheetTable />
        </div>
      </div>
      <MediaPicker />
    </div>
  );
}

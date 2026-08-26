/**
 * @context  Collection detail page in the studio UI (cli/ui/app/collection/[name]).
 * @does     Fetches a collection's entries and renders the appropriate editor (sheet for arrays/mdx, form for objects).
 * @depends  actions/collections for data loading, editors/json-sheet and editors/json-form editors.
 * @do       Add new editor types (e.g. YAML) by branching on collection.type here.
 * @dont     Never embed editor logic directly — delegate to the dedicated editor components.
 */

import { AppSidebar } from "@/components/app-sidebar";
import { getCollections, getCollectionEntries, getCollectionScripts } from "@/actions/collections";
import { JsonSheetEditor } from "@/editors/json-sheet/json-sheet-editor";
import { JsonFormEditor } from "@/editors/json-form/json-form-editor";
import { notFound } from "next/navigation";

export const dynamic = "force-dynamic";

export default async function CollectionPage({
  params,
}: {
  params: Promise<{ name: string }>;
}) {
  const { name } = await params;
  const [collections, result, scripts] = await Promise.all([
    getCollections(),
    getCollectionEntries(name),
    getCollectionScripts(name),
  ]);

  if (!result) notFound();

  const { collection, entries, filePath, localeFiles, defaultLocale } = result;

  // Group entries by base slug — prefer the default locale entry as the
  // sidebar representative, and collect all available locale variants.
  const sidebarEntries = (() => {
    const seen = new Map<string, { entry: typeof entries[0]; locales: Set<string> }>();
    for (const e of entries) {
      const existing = seen.get(e.slug);
      if (!existing) {
        seen.set(e.slug, { entry: e, locales: new Set([e.locale ?? "default"]) });
      } else {
        existing.locales.add(e.locale ?? "default");
        if (e.locale === undefined) existing.entry = e;
      }
    }
    return Array.from(seen.values()).sort((a, b) => {
      const da = String(a.entry.data.date ?? "");
      const db = String(b.entry.data.date ?? "");
      if (da === db) return 0;
      if (!da) return 1;
      if (!db) return -1;
      return db.localeCompare(da); // newest first
    });
  })();

  const collectionsWithEntries = collections.map((collection) =>
    collection.name === name && collection.type === "mdx"
      ? {
          ...collection,
          sectionCount: sidebarEntries.length,
          entries: sidebarEntries.map(({ entry, locales }) => ({
            slug: entry.slug,
            title: String(entry.data.title ?? entry.slug),
            locales: locales.size > 1 ? Array.from(locales).sort() : undefined,
          })),
        }
      : collection,
  );

  return (
    <>
      <AppSidebar collections={collectionsWithEntries} activeCollection={name} />
      <main className="studio-main">
        {(collection.type === "json-array" || collection.type === "mdx") && (
          <JsonSheetEditor
            collection={collection}
            entries={entries}
            filePath={filePath}
            hasSync={!!scripts.sync}
            localeFiles={localeFiles}
            defaultLocale={defaultLocale}
          />
        )}
        {collection.type === "json-object" && (
          <JsonFormEditor
            collection={collection}
            data={entries[0]?.data ?? {}}
            filePath={filePath}
            hasSync={!!scripts.sync}
            // One entry per locale file: `index.json` and every `index.<locale>.json`.
            localeVariants={entries.map((entry) => ({
              ...(entry.locale ? { locale: entry.locale } : {}),
              filePath: entry.filePath || filePath,
              data: entry.data,
            }))}
            defaultLocale={defaultLocale}
          />
        )}
      </main>
    </>
  );
}

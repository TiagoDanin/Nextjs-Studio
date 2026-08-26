"use server";

/**
 * @context  Server actions for the UI layer (cli/ui/actions), executed on the Next.js server side.
 * @does     Loads, queries, and persists content collections by delegating to the core content engine.
 * @depends  @core/content-store, @core/content-writer, @core/schema-inferrer, @cli/adapters/fs-adapter, lib/env.
 * @do       Add new server actions that read or write content through the core API.
 * @dont     Never import client components or use browser APIs here — this is server-only code.
 */

import { ensureContentLoaded } from "@core/content-store";
import { getWatcher } from "@cli/adapters/watcher";
import { installContentWatcherBridge } from "@cli/adapters/content-watcher-bridge";
import { loadConfigFromPath } from "@core/config-loader";
import { loadComponentRegistry } from "@core/component-registry";
import { writeJsonFile, writeMdxEntries } from "@core/content-writer.js";
import { parseLocaleFromFilename } from "@core/locale-parser";
import { inferSchema } from "@core/schema-inferrer.js";
import { fieldLabel } from "@shared/field-utils.js";
import { FsAdapter } from "@core/fs-adapter";
import { getContentsDir, getConfigPath } from "../lib/env";
import type { ContentEntry, StudioConfig } from "@shared/types";
import type { FieldDefinition } from "@shared/fields";

async function loadConfigForUI(): Promise<StudioConfig> {
  const configPath = getConfigPath();
  if (!configPath) return {};
  return loadConfigFromPath(configPath);
}

export interface CollectionSummary {
  name: string;
  type: "mdx" | "json-array" | "json-object";
  count: number;
  /** Number of form sections — only set for json-object collections. */
  sectionCount?: number;
  basePath: string;
  /** Schema field definitions, populated when entry data is loaded. */
  fields?: FieldDefinition[];
}

function countFormSections(data: Record<string, unknown>): number {
  let hasFlatEntries = false;
  let objectCount = 0;
  for (const value of Object.values(data)) {
    if (typeof value === "object" && value !== null && !Array.isArray(value)) {
      objectCount++;
    } else {
      hasFlatEntries = true;
    }
  }
  return (hasFlatEntries ? 1 : 0) + objectCount;
}

/**
 * Pairs each `.json` file of a collection with the locale it carries.
 * `index.pt.json` reads its locale from the suffix; `index.json` takes the
 * configured default, matching how the indexer stamps entries.
 */
function mapJsonFilesToLocales(files: string[], defaultLocale?: string): LocaleFile[] {
  return files
    .filter((file) => file.endsWith(".json"))
    .map((filePath) => {
      const locale = parseLocaleFromFilename(filePath) ?? defaultLocale;
      return locale ? { locale, filePath } : { filePath };
    })
    .sort((a, b) => {
      // The default locale leads, the rest alphabetically, so the UI tab order
      // is stable regardless of how the filesystem listed the directory.
      if (a.locale === defaultLocale) return -1;
      if (b.locale === defaultLocale) return 1;
      return (a.locale ?? "").localeCompare(b.locale ?? "");
    });
}

export interface CollectionEntriesResult {
  collection: CollectionSummary;
  entries: SerializableEntry[];
  rawJson: string;
  /** File backing the default locale — kept for callers that ignore i18n. */
  filePath: string;
  /**
   * Every JSON file of the collection paired with the locale it carries.
   * `index.json` + `index.pt.json` yields two entries; a save must target the
   * file of the locale being edited, never `filePath`.
   */
  localeFiles: LocaleFile[];
  /** `defaultLocale` from studio.config.ts, when set. */
  defaultLocale?: string;
}

export interface LocaleFile {
  /** Undefined when the file has no suffix and no `defaultLocale` is configured. */
  locale?: string;
  filePath: string;
}

export interface SerializableEntry {
  collection: string;
  slug: string;
  path: string;
  filePath: string;
  body?: string;
  data: Record<string, unknown>;
  locale?: string;
}

export async function getCollections(): Promise<CollectionSummary[]> {
  try {
    const contentsDir = getContentsDir();
    const config = await loadConfigForUI();
    const store = await ensureContentLoaded(new FsAdapter(contentsDir), config);
    const watcher = getWatcher(contentsDir);
    if (!watcher.isRunning()) await watcher.start();
    installContentWatcherBridge(watcher, store);

    return store.getCollections().map((collection) => {
      const base = { name: collection.name, type: collection.type, count: collection.count, basePath: collection.basePath };
      if (collection.type === "json-object") {
        const data = store.getCollection(collection.name)[0]?.data ?? {};
        return { ...base, sectionCount: countFormSections(data) };
      }
      return base;
    });
  } catch {
    return [];
  }
}

export async function getCollectionEntries(
  name: string,
): Promise<CollectionEntriesResult | null> {
  try {
    const contentsDir = getContentsDir();
    const config = await loadConfigForUI();
    const store = await ensureContentLoaded(new FsAdapter(contentsDir), config);
    const watcher = getWatcher(contentsDir);
    if (!watcher.isRunning()) await watcher.start();
    installContentWatcherBridge(watcher, store);
    const collections = store.getCollections();
    const col = collections.find((collection) => collection.name === name);

    if (!col) return null;

    const entries: ContentEntry[] = store.getCollection(name);

    const fs = new FsAdapter(contentsDir);
    const files = await fs.listFiles(col.basePath);
    const localeFiles = mapJsonFilesToLocales(files, config.defaultLocale);
    // The default-locale file, falling back to the first one so single-file
    // collections keep working when no `defaultLocale` is configured.
    const jsonFile =
      localeFiles.find((file) => file.locale === config.defaultLocale)?.filePath ??
      localeFiles[0]?.filePath;

    let rawJson = "";
    let filePath = "";
    if (jsonFile) {
      rawJson = await fs.readFile(jsonFile);
      filePath = jsonFile;
    }

    // Use the manual schema from studio.config.ts when available, falling back to inference.
    // Translated variants are excluded from inference: they would widen every
    // inferred `select` with the same option spelled in another language.
    const schemaSource = config.defaultLocale
      ? entries.filter((e) => e.locale === config.defaultLocale)
      : entries;
    const schema =
      col.schema ?? inferSchema(schemaSource.length > 0 ? schemaSource : entries, col.name);
    // Ensure every field has a resolved label so consumers never need to compute it.
    const fields: FieldDefinition[] = schema.fields.map((field) => ({
      ...field,
      label: fieldLabel(field),
    }));

    return {
      collection: {
        name: col.name,
        type: col.type,
        count: col.count,
        basePath: col.basePath,
        fields,
      },
      entries: entries.map((entry) => ({
        collection: entry.collection,
        slug: entry.slug,
        path: entry.path,
        filePath: col.type === "mdx"
          ? fs.join(col.basePath, entry.locale ? `${entry.slug}.${entry.locale}.mdx` : `${entry.slug}.mdx`)
          : (localeFiles.find((file) => file.locale === entry.locale)?.filePath ?? filePath),
        body: entry.body,
        data: entry.data,
        locale: entry.locale,
      })),
      rawJson,
      filePath,
      localeFiles,
      ...(config.defaultLocale ? { defaultLocale: config.defaultLocale } : {}),
    };
  } catch {
    return null;
  }
}

export async function getMdxEntry(
  collectionName: string,
  slug: string,
  locale?: string,
): Promise<{ filePath: string; frontmatter: Record<string, unknown>; body: string } | null> {
  try {
    const contentsDir = getContentsDir();
    const config = await loadConfigForUI();
    const store = await ensureContentLoaded(new FsAdapter(contentsDir), config);
    const watcher = getWatcher(contentsDir);
    if (!watcher.isRunning()) await watcher.start();
    installContentWatcherBridge(watcher, store);
    const entries: ContentEntry[] = store.getCollection(collectionName);

    // When locale is specified, match it exactly; otherwise prefer the default (no locale) entry,
    // falling back to the first available entry for this slug.
    const candidates = entries.filter((e) => e.slug === slug);
    const entry = locale
      ? (candidates.find((e) => e.locale === locale) ?? candidates[0])
      : (candidates.find((e) => e.locale === undefined) ?? candidates[0]);

    if (!entry) return null;

    const collections = store.getCollections();
    const col = collections.find((collection) => collection.name === collectionName);
    if (!col) return null;

    const fs = new FsAdapter(contentsDir);
    // Build the correct filename including the locale suffix when present
    const fileName = entry.locale ? `${slug}.${entry.locale}.mdx` : `${slug}.mdx`;
    const filePath = fs.join(col.basePath, fileName);

    return {
      filePath,
      frontmatter: entry.data,
      body: entry.body ?? "",
    };
  } catch {
    return null;
  }
}

export async function saveCollectionJson(
  filePath: string,
  content: string,
): Promise<{ success: boolean; error?: string }> {
  try {
    const fs = new FsAdapter(getContentsDir());
    await writeJsonFile(fs, filePath, content);
    return { success: true };
  } catch (error) {
    return { success: false, error: String(error) };
  }
}

export async function saveMdxFrontmatter(
  sources: {
    filePath: string;
    frontmatter: Record<string, unknown>;
    body: string;
  }[],
): Promise<{ success: boolean; error?: string }> {
  try {
    const fs = new FsAdapter(getContentsDir());
    await writeMdxEntries(fs, sources);
    return { success: true };
  } catch (error) {
    return { success: false, error: String(error) };
  }
}

/**
 * Creates an empty MDX file for a new locale variant of an existing slug.
 * Inherits frontmatter from the default-locale entry when available.
 */
export async function createLocaleVariant(
  collectionName: string,
  slug: string,
  locale: string,
): Promise<{ success: boolean; error?: string; filePath?: string }> {
  try {
    const contentsDir = getContentsDir();
    const config = await loadConfigForUI();
    const store = await ensureContentLoaded(new FsAdapter(contentsDir), config);
    const collections = store.getCollections();
    const col = collections.find((c) => c.name === collectionName);
    if (!col) return { success: false, error: "Collection not found" };

    const fs = new FsAdapter(contentsDir);
    const fileName = `${slug}.${locale}.mdx`;
    const filePath = fs.join(col.basePath, fileName);

    if (await fs.exists(filePath)) {
      return { success: false, error: "Variant already exists" };
    }

    // Inherit frontmatter from the default-locale entry; fall back to any sibling.
    const candidates = store.getCollection(collectionName).filter((e) => e.slug === slug);
    const seed = candidates.find((e) => e.locale === undefined) ?? candidates[0];
    const frontmatter = seed ? { ...seed.data } : {};

    await writeMdxEntries(fs, [{ filePath, frontmatter, body: "" }]);
    await store.reindexFile(filePath);
    return { success: true, filePath };
  } catch (error) {
    return { success: false, error: String(error) };
  }
}

/**
 * Creates a JSON locale variant of a collection by copying the default-locale
 * file to `<name>.<locale>.json`.
 *
 * The content is seeded rather than emptied: a translator edits values in place,
 * and an array variant only pairs with the base entries when the rows line up.
 */
export async function createJsonLocaleVariant(
  collectionName: string,
  locale: string,
): Promise<{ success: boolean; error?: string; filePath?: string }> {
  try {
    const contentsDir = getContentsDir();
    const config = await loadConfigForUI();
    const store = await ensureContentLoaded(new FsAdapter(contentsDir), config);
    const col = store.getCollections().find((c) => c.name === collectionName);
    if (!col) return { success: false, error: "Collection not found" };
    if (col.type === "mdx") {
      return { success: false, error: "MDX variants are created per entry" };
    }

    const fs = new FsAdapter(contentsDir);
    const localeFiles = mapJsonFilesToLocales(
      await fs.listFiles(col.basePath),
      config.defaultLocale,
    );
    if (localeFiles.some((file) => file.locale === locale)) {
      return { success: false, error: "Variant already exists" };
    }

    const seed =
      localeFiles.find((file) => file.locale === config.defaultLocale) ?? localeFiles[0];
    if (!seed) return { success: false, error: "No JSON file to copy from" };

    // Strip the seed's own locale suffix before appending the new one, so
    // `index.pt.json` seeds `index.es.json` and not `index.pt.es.json`.
    const seedLocale = parseLocaleFromFilename(seed.filePath);
    const suffix = seedLocale ? `.${seedLocale}.json` : ".json";
    const base = seed.filePath.slice(0, seed.filePath.length - suffix.length);
    const filePath = `${base}.${locale}.json`;

    if (await fs.exists(filePath)) {
      return { success: false, error: "Variant already exists" };
    }

    await writeJsonFile(fs, filePath, (await fs.readFile(seed.filePath)).trimEnd());
    await store.reindexFile(filePath);
    return { success: true, filePath };
  } catch (error) {
    return { success: false, error: String(error) };
  }
}

export async function getCollectionScripts(
  name: string,
): Promise<{ sync?: string }> {
  try {
    const config = await loadConfigForUI();
    return config.collections?.[name]?.scripts ?? {};
  } catch {
    return {};
  }
}


export async function getComponentRegistry() {
  const config = await loadConfigForUI();
  return loadComponentRegistry(config);
}

/**
 * @context  Core layer — content indexer at src/core/indexer.ts
 * @does     Scans the contents directory, parses MDX/JSON files, and builds an in-memory index
 * @depends  src/shared/types.ts, src/shared/constants.ts, src/shared/fs-adapter.interface.ts, src/core/parsers/, src/core/schema-inferrer.ts
 * @do       Add new file type handling here; extend indexCollection for new collection behaviors
 * @dont     Import from CLI or UI; instantiate FsAdapter; access the filesystem directly
 */

import slugify from "@sindresorhus/slugify";
import type { CollectionSchema } from "../shared/fields.js";
import type { ContentEntry, Collection, StudioConfig } from "../shared/types.js";
import type { IFsAdapter } from "../shared/fs-adapter.interface.js";
import { COLLECTION_ORDER_FILE } from "../shared/constants.js";
import { parseMdx } from "./parsers/parser-mdx.js";
import { parseJson } from "./parsers/parser-json.js";
import { inferSchema } from "./schema-inferrer.js";
import { parseLocaleFromFilename, stripLocaleFromSlug } from "./locale-parser.js";

export class ContentIndex {
  private readonly entries = new Map<string, ContentEntry[]>();
  private readonly collections = new Map<string, Collection>();
  private readonly fs: IFsAdapter;
  private defaultLocale: string | undefined;

  constructor(fsAdapter: IFsAdapter) {
    this.fs = fsAdapter;
  }

  /** Locale stamped on files without a suffix. Undefined when unconfigured. */
  getDefaultLocale(): string | undefined {
    return this.defaultLocale;
  }

  async build(config?: StudioConfig): Promise<void> {
    this.clear();
    this.defaultLocale = config?.defaultLocale;
    const dirs = await this.fs.listDirectories(".");

    for (const dir of dirs) {
      const dirName = this.fs.basename(dir);
      const collectionName = slugify(dirName);
      const collectionConfig = config?.collections?.[collectionName];
      await this.indexCollection(dirName, collectionName, collectionConfig?.schema);
    }
  }

  buildSync(config?: StudioConfig): void {
    this.clear();
    this.defaultLocale = config?.defaultLocale;
    const dirs = this.fs.listDirectoriesSync(".");

    for (const dir of dirs) {
      const dirName = this.fs.basename(dir);
      const collectionName = slugify(dirName);
      const collectionConfig = config?.collections?.[collectionName];
      this.indexCollectionSync(dirName, collectionName, collectionConfig?.schema);
    }
  }

  getCollection(name: string): ContentEntry[] {
    return this.entries.get(name) ?? [];
  }

  getCollections(): Collection[] {
    return Array.from(this.collections.values());
  }

  clear(): void {
    this.entries.clear();
    this.collections.clear();
  }

  updateEntry(collectionName: string, entry: ContentEntry): void {
    const entries = this.entries.get(collectionName) ?? [];
    const idx = entries.findIndex(
      (e) => e.slug === entry.slug && e.locale === entry.locale,
    );
    if (idx >= 0) {
      entries[idx] = entry;
    } else {
      entries.push(entry);
    }
    this.entries.set(collectionName, entries);
    this.updateCollectionMeta(collectionName);
  }

  /**
   * Re-parses a single file and updates the in-memory index in place.
   * Used by the watcher for hot reload — avoids rebuilding the entire index.
   *
   * @param relativeFilePath path relative to the contents dir (e.g. "blog/post.mdx")
   */
  async reindexFile(relativeFilePath: string): Promise<void> {
    const ext = this.fs.extname(relativeFilePath);
    if (ext !== ".mdx" && ext !== ".json") return;

    const parts = relativeFilePath.split(/[\\/]/);
    if (parts.length < 2) return;
    const dirName = parts[0];
    const collectionName = slugify(dirName);

    if (!(await this.fs.exists(relativeFilePath))) {
      this.removeEntryByPath(collectionName, dirName, relativeFilePath);
      return;
    }

    const fileName = this.fs.basename(relativeFilePath);
    const content = await this.fs.readFile(relativeFilePath);
    const relativePath = this.fs.relative(dirName, relativeFilePath);
    const slug = this.fs
      .normalizeSlug(relativePath, ext)
      .split("/")
      .map((segment) => slugify(segment))
      .join("/");

    if (ext === ".mdx") {
      const entry = this.buildMdxEntry(collectionName, slug, fileName, content);
      this.updateEntry(collectionName, entry);
    } else {
      const newEntries = this.buildJsonEntries(collectionName, slug, fileName, content);
      const locale = this.resolveLocale(fileName);
      const baseSlug = stripLocaleFromSlug(slug, parseLocaleFromFilename(fileName));
      const existing = this.entries.get(collectionName) ?? [];
      // Scoped to this file's locale: without it, saving index.pt.json drops
      // every entry that came from index.json.
      const filtered = existing.filter(
        (e) =>
          e.locale !== locale ||
          (!e.slug.startsWith(baseSlug + "/") && e.slug !== baseSlug),
      );
      this.entries.set(collectionName, [...filtered, ...newEntries]);
      this.updateCollectionMeta(collectionName);
    }
  }

  private removeEntryByPath(collectionName: string, dirName: string, relativeFilePath: string): void {
    const ext = this.fs.extname(relativeFilePath);
    const fileName = this.fs.basename(relativeFilePath);
    const relativePath = this.fs.relative(dirName, relativeFilePath);
    const baseSlug = this.fs
      .normalizeSlug(relativePath, ext)
      .split("/")
      .map((segment) => slugify(segment))
      .join("/");

    if (ext === ".mdx") {
      const locale = parseLocaleFromFilename(fileName);
      const slug = stripLocaleFromSlug(baseSlug, locale);
      const existing = this.entries.get(collectionName) ?? [];
      const filtered = existing.filter(
        (e) => !(e.slug === slug && e.locale === locale),
      );
      this.entries.set(collectionName, filtered);
      this.updateCollectionMeta(collectionName);
    } else {
      const locale = this.resolveLocale(fileName);
      const jsonSlug = stripLocaleFromSlug(baseSlug, parseLocaleFromFilename(fileName));
      const existing = this.entries.get(collectionName) ?? [];
      const filtered = existing.filter(
        (e) =>
          e.locale !== locale ||
          (!e.slug.startsWith(jsonSlug + "/") && e.slug !== jsonSlug),
      );
      this.entries.set(collectionName, filtered);
      this.updateCollectionMeta(collectionName);
    }
  }

  removeEntry(collectionName: string, slug: string): void {
    const entries = this.entries.get(collectionName);
    if (!entries) return;
    const filtered = entries.filter((e) => e.slug !== slug);
    this.entries.set(collectionName, filtered);
    this.updateCollectionMeta(collectionName);
  }

  private updateCollectionMeta(collectionName: string): void {
    const col = this.collections.get(collectionName);
    const entries = this.entries.get(collectionName) ?? [];
    if (col) {
      this.collections.set(collectionName, {
        ...col,
        count: entries.length,
        type: this.detectCollectionType(entries),
      });
    }
  }

  private async indexCollection(
    dirName: string,
    collectionName: string,
    manualSchema?: CollectionSchema,
  ): Promise<void> {
    const entries: ContentEntry[] = [];
    await this.scanDir(dirName, collectionName, dirName, entries);

    const orderPath = this.fs.join(dirName, COLLECTION_ORDER_FILE);
    const ordering = await this.readOrdering(orderPath);
    if (ordering) {
      this.applyOrdering(entries, ordering);
    }

    const schema = manualSchema ?? inferSchema(this.schemaSource(entries), collectionName);

    this.entries.set(collectionName, entries);
    this.collections.set(collectionName, {
      name: collectionName,
      type: this.detectCollectionType(entries),
      count: entries.length,
      basePath: dirName,
      schema,
    });
  }

  /**
   * Entries a schema is inferred from. Translated variants would widen every
   * inferred `select` with values that are the same option in another language.
   */
  private schemaSource(entries: ContentEntry[]): ContentEntry[] {
    if (!this.defaultLocale) return entries;
    const base = entries.filter((e) => e.locale === this.defaultLocale);
    return base.length > 0 ? base : entries;
  }

  private indexCollectionSync(
    dirName: string,
    collectionName: string,
    manualSchema?: CollectionSchema,
  ): void {
    const entries: ContentEntry[] = [];
    this.scanDirSync(dirName, collectionName, dirName, entries);

    const orderPath = this.fs.join(dirName, COLLECTION_ORDER_FILE);
    const ordering = this.readOrderingSync(orderPath);
    if (ordering) {
      this.applyOrdering(entries, ordering);
    }

    const schema = manualSchema ?? inferSchema(this.schemaSource(entries), collectionName);

    this.entries.set(collectionName, entries);
    this.collections.set(collectionName, {
      name: collectionName,
      type: this.detectCollectionType(entries),
      count: entries.length,
      basePath: dirName,
      schema,
    });
  }

  private async scanDir(
    dirName: string,
    collectionName: string,
    dirPath: string,
    entries: ContentEntry[],
  ): Promise<void> {
    const subDirs = await this.fs.listDirectories(dirPath);
    for (const subDir of subDirs) {
      await this.scanDir(dirName, collectionName, subDir, entries);
    }

    const files = await this.fs.listFiles(dirPath);
    for (const filePath of files) {
      const fileName = this.fs.basename(filePath);
      if (fileName === COLLECTION_ORDER_FILE) continue;

      const ext = this.fs.extname(fileName);
      const content = await this.fs.readFile(filePath);
      const relativePath = this.fs.relative(dirName, filePath);
      const slug = this.fs
        .normalizeSlug(relativePath, ext)
        .split("/")
        .map((segment) => slugify(segment))
        .join("/");

      if (ext === ".mdx") {
        entries.push(this.buildMdxEntry(collectionName, slug, fileName, content));
      } else if (ext === ".json") {
        entries.push(...this.buildJsonEntries(collectionName, slug, fileName, content));
      }
    }
  }

  private scanDirSync(
    dirName: string,
    collectionName: string,
    dirPath: string,
    entries: ContentEntry[],
  ): void {
    const subDirs = this.fs.listDirectoriesSync(dirPath);
    for (const subDir of subDirs) {
      this.scanDirSync(dirName, collectionName, subDir, entries);
    }

    const files = this.fs.listFilesSync(dirPath);
    for (const filePath of files) {
      const fileName = this.fs.basename(filePath);
      if (fileName === COLLECTION_ORDER_FILE) continue;

      const ext = this.fs.extname(fileName);
      const content = this.fs.readFileSync(filePath);
      const relativePath = this.fs.relative(dirName, filePath);
      const slug = this.fs
        .normalizeSlug(relativePath, ext)
        .split("/")
        .map((segment) => slugify(segment))
        .join("/");

      if (ext === ".mdx") {
        entries.push(this.buildMdxEntry(collectionName, slug, fileName, content));
      } else if (ext === ".json") {
        entries.push(...this.buildJsonEntries(collectionName, slug, fileName, content));
      }
    }
  }

  private buildMdxEntry(collectionName: string, slug: string, fileName: string, content: string): ContentEntry {
    const parsed = parseMdx(content);
    const locale = this.resolveLocale(fileName);
    const normalizedSlug = stripLocaleFromSlug(slug, parseLocaleFromFilename(fileName));
    return {
      collection: collectionName,
      slug: normalizedSlug,
      path: `/${collectionName}/${normalizedSlug}`,
      body: parsed.body,
      data: parsed.data,
      ...(locale ? { locale } : {}),
    };
  }

  /**
   * A JSON file can carry a locale the same way an MDX file does:
   * `index.pt.json` next to `index.json`.
   *
   * In an array collection the variant pairs with the base entry by slug, which
   * without an explicit `slug` field means by position. Give entries a stable
   * `slug` when the order is not part of the meaning.
   */
  private buildJsonEntries(
    collectionName: string,
    slug: string,
    fileName: string,
    content: string,
  ): ContentEntry[] {
    const parsed = parseJson(content);
    const locale = this.resolveLocale(fileName);
    const baseSlug = stripLocaleFromSlug(slug, parseLocaleFromFilename(fileName));

    if (parsed.type === "json-array") {
      return parsed.entries.map((data, index) => {
        const entrySlug =
          typeof data["slug"] === "string" ? slugify(data["slug"]) : `${baseSlug}/${index}`;
        return {
          collection: collectionName,
          slug: entrySlug,
          path: `/${collectionName}/${entrySlug}`,
          data,
          ...(locale ? { locale } : {}),
        };
      });
    }

    return [
      {
        collection: collectionName,
        slug: baseSlug,
        path: `/${collectionName}/${baseSlug}`,
        data: parsed.data,
        ...(locale ? { locale } : {}),
      },
    ];
  }

  /** Locale from the filename, falling back to the configured default. */
  private resolveLocale(fileName: string): string | undefined {
    return parseLocaleFromFilename(fileName) ?? this.defaultLocale;
  }

  private async readOrdering(orderPath: string): Promise<string[] | null> {
    if (!(await this.fs.exists(orderPath))) return null;

    try {
      const content = await this.fs.readFile(orderPath);
      const parsed: unknown = JSON.parse(content);
      if (Array.isArray(parsed)) return parsed as string[];
    } catch (error) {
      console.warn(`[Nextjs Studio] Failed to parse ordering file: ${orderPath}`, error);
    }
    return null;
  }

  private readOrderingSync(orderPath: string): string[] | null {
    if (!this.fs.existsSync(orderPath)) return null;

    try {
      const content = this.fs.readFileSync(orderPath);
      const parsed: unknown = JSON.parse(content);
      if (Array.isArray(parsed)) return parsed as string[];
    } catch (error) {
      console.warn(`[Nextjs Studio] Failed to parse ordering file: ${orderPath}`, error);
    }
    return null;
  }

  private applyOrdering(entries: ContentEntry[], ordering: string[]): void {
    const orderMap = new Map(ordering.map((slug, index) => [slug, index]));
    entries.sort((a, b) => {
      const aIndex = orderMap.get(a.slug) ?? Infinity;
      const bIndex = orderMap.get(b.slug) ?? Infinity;
      return aIndex - bIndex;
    });
  }

  private detectCollectionType(entries: ContentEntry[]): Collection["type"] {
    if (entries.length === 0) return "mdx";
    const first = entries[0];
    if (first.body !== undefined) return "mdx";
    // Counted by slug, not by entry: `index.json` plus `index.pt.json` is one
    // object in two languages, not an array of two.
    const distinctSlugs = new Set(entries.map((e) => e.slug));
    if (distinctSlugs.size === 1 && !first.slug.includes("/")) return "json-object";
    return "json-array";
  }
}

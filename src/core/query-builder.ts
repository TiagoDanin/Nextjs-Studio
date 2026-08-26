/**
 * @context  Core layer — query builder at src/core/query-builder.ts
 * @does     Provides a fluent API to filter, sort, and paginate content entries from a collection
 * @depends  src/shared/types.ts, src/core/content-store.ts
 * @do       Add new query capabilities here (e.g. search, groupBy)
 * @dont     Import from CLI or UI; access the filesystem; perform I/O
 */

import { filter, orderBy, get, slice } from "lodash-es";
import type { QueryOptions, EntryResult } from "../shared/types.js";
import type { CollectionTypeMap } from "../shared/types.js";
import { getStore } from "./content-store.js";
import { isDraft } from "./draft-filter.js";

/**
 * Fluent query builder for content collections.
 * Returned by `queryCollection()` — supports both chaining and direct array usage.
 *
 * ```ts
 * Fluent chaining
 * queryCollection("blog").where({ published: true }).sort("date", "desc").limit(10).all()
 *
 * Direct array usage — all native JS array methods work
 * queryCollection("blog").slice(0, 5)
 * queryCollection("blog").map(post => post.title)
 * ```
 */
export class QueryBuilder<T = Record<string, unknown>> {
  private readonly collectionName: string;
  private options: QueryOptions = {};
  private _excludeDrafts = false;
  private _locale: string | undefined;

  constructor(collection: string) {
    this.collectionName = collection;
  }

  where(conditions: Record<string, unknown>): this {
    this.options.where = { ...this.options.where, ...conditions };
    return this;
  }

  sort(field: string, order: "asc" | "desc" = "asc"): this {
    this.options.sort = { field, order };
    return this;
  }

  limit(count: number): this {
    this.options.limit = count;
    return this;
  }

  offset(count: number): this {
    this.options.offset = count;
    return this;
  }

  excludeDrafts(): this {
    this._excludeDrafts = true;
    return this;
  }

  locale(code: string): this {
    this._locale = code;
    return this;
  }

  all(): T[] {
    let entries = [...getStore().getCollection(this.collectionName)];

    if (this._excludeDrafts) {
      entries = entries.filter((entry) => !isDraft(entry));
    }

    if (this._locale) {
      const loc = this._locale;
      entries = entries.filter((entry) => entry.locale === loc);
    }

    if (this.options.where) {
      const conditions = this.options.where;
      entries = filter(entries, (entry) =>
        Object.entries(conditions).every(([key, value]) => get(entry.data, key) === value),
      );
    }

    if (this.options.sort) {
      const { field, order } = this.options.sort;
      entries = orderBy(entries, [(entry) => get(entry.data, field)], [order]);
    }

    const start = this.options.offset ?? 0;
    const end = this.options.limit ? start + this.options.limit : undefined;
    return slice(entries, start, end).map((e) => ({
      collection: e.collection,
      slug: e.slug,
      path: e.path,
      body: e.body,
      locale: e.locale,
      ...e.data,
    }) as unknown as T);
  }

  first(): T | undefined {
    return this.limit(1).all()[0];
  }

  /**
   * The single entry of a singleton collection.
   *
   * Once a collection has a translated variant there is more than one entry,
   * and a caller that did not ask for a locale would otherwise get whichever
   * file the scanner reached first. The default locale wins that tie, so
   * `queryCollection("about").one()` keeps meaning the untranslated original
   * and every other language is reached through `.locale(code)`.
   */
  one(): T {
    const entries = this.all();
    if (entries.length === 0) {
      throw new Error(`Collection "${this.collectionName}" is empty — expected exactly one entry.`);
    }
    if (this._locale !== undefined || entries.length === 1) return entries[0];

    const defaultLocale = getStore().getDefaultLocale();
    if (defaultLocale === undefined) return entries[0];

    const preferred = (entries as { locale?: string }[]).findIndex(
      (entry) => entry.locale === defaultLocale,
    );
    return preferred >= 0 ? entries[preferred] : entries[0];
  }

  count(): number {
    return this.all().length;
  }
}

/** Intersection type: fluent builder + full native Array<T> interface. */
export type QueryResult<T> = QueryBuilder<T> & T[];

/**
 * Wraps a QueryBuilder in a Proxy that delegates any unknown property access
 * to the resolved array. The array result is cached and invalidated whenever
 * a fluent method (where/sort/limit/offset) is called.
 */
const FLUENT_METHODS = new Set(["where", "sort", "limit", "offset", "excludeDrafts", "locale"]);

function wrapWithArrayProxy<T>(builder: QueryBuilder<T>): QueryResult<T> {
  let cache: T[] | null = null;

  return new Proxy(builder, {
    get(target, prop, receiver) {
      // Fluent methods: apply on target, invalidate cache, return proxy for chaining
      if (FLUENT_METHODS.has(String(prop))) {
        const method = Reflect.get(target, prop) as (...args: unknown[]) => unknown;
        return (...args: unknown[]) => {
          cache = null;
          method.apply(target, args);
          return receiver;
        };
      }

      // Own QueryBuilder methods (all, first, count, etc.)
      if (prop in target) {
        const value = Reflect.get(target, prop, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      }

      // Delegate everything else (slice, map, filter, length, etc.) to the resolved array
      if (!cache) cache = target.all();
      const value = Reflect.get(cache, prop);
      return typeof value === "function" ? value.bind(cache) : value;
    },
  }) as unknown as QueryResult<T>;
}

/**
 * Entry point for querying a content collection.
 */
export function queryCollection<K extends keyof CollectionTypeMap>(
  name: K,
): QueryResult<EntryResult<CollectionTypeMap[K]>>;
export function queryCollection(name: string): QueryResult<EntryResult>;
export function queryCollection(name: string): QueryResult<EntryResult> {
  return wrapWithArrayProxy(new QueryBuilder(name));
}

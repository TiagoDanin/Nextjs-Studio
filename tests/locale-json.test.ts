import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { ContentIndex } from "../src/core/indexer.js";
import { FsAdapter } from "../src/core/fs-adapter.js";
import { queryCollection } from "../src/core/query-builder.js";
import { setStore, resetStore } from "../src/core/content-store.js";

/**
 * JSON collections carry a locale the same way MDX files do: `index.pt.json`
 * next to `index.json`. These cover the parts that are easy to get wrong when
 * a second language shows up in a collection that used to have one entry.
 */
describe("locale variants in JSON collections", () => {
  let tmpDir: string;
  let index: ContentIndex;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "nextjs-studio-loc-"));
    index = new ContentIndex(new FsAdapter(tmpDir));
  });

  afterEach(async () => {
    resetStore();
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  async function write(filePath: string, value: unknown) {
    const full = path.join(tmpDir, filePath);
    await fs.mkdir(path.dirname(full), { recursive: true });
    await fs.writeFile(full, JSON.stringify(value), "utf-8");
  }

  describe("object collections", () => {
    beforeEach(async () => {
      await write("about/index.json", { title: "About" });
      await write("about/index.pt.json", { title: "Sobre" });
    });

    it("keeps both variants under the same slug", async () => {
      await index.build({ defaultLocale: "en" });

      const entries = index.getCollection("about");
      expect(entries).toHaveLength(2);
      expect(new Set(entries.map((e) => e.slug))).toEqual(new Set(["index"]));
      expect(entries.map((e) => e.locale).sort()).toEqual(["en", "pt"]);
    });

    it("stays a json-object collection", async () => {
      await index.build({ defaultLocale: "en" });

      const collection = index.getCollections().find((c) => c.name === "about");
      expect(collection?.type).toBe("json-object");
    });

    it("selects a language with .locale()", async () => {
      await index.build({ defaultLocale: "en" });
      setStore(index);

      expect(queryCollection("about").locale("pt").one().title).toBe("Sobre");
      expect(queryCollection("about").locale("en").one().title).toBe("About");
    });

    it("returns the default locale when .one() is called without .locale()", async () => {
      await index.build({ defaultLocale: "en" });
      setStore(index);

      // The reason this matters: every existing caller reads the collection
      // this way, and adding a translation must not switch their language.
      expect(queryCollection("about").one().title).toBe("About");
    });

    it("returns an empty list for a language that has no file", async () => {
      await index.build({ defaultLocale: "en" });
      setStore(index);

      // No fallback, matching how MDX behaves: .locale('es') is not "give me
      // whatever you have".
      expect(queryCollection("about").locale("es").count()).toBe(0);
    });
  });

  describe("array collections", () => {
    it("pairs entries by slug across locales", async () => {
      await write("expertise/index.json", [{ title: "Mobile" }, { title: "Security" }]);
      await write("expertise/index.pt.json", [{ title: "Mobile" }, { title: "Segurança" }]);

      await index.build({ defaultLocale: "en" });
      setStore(index);

      expect(queryCollection("expertise").locale("pt").all().map((e) => e.title)).toEqual([
        "Mobile",
        "Segurança",
      ]);
      expect(index.getCollections().find((c) => c.name === "expertise")?.type).toBe("json-array");
    });
  });

  describe("without defaultLocale configured", () => {
    it("leaves unsuffixed entries with no locale", async () => {
      await write("about/index.json", { title: "About" });
      await write("about/index.pt.json", { title: "Sobre" });

      await index.build();

      const entries = index.getCollection("about");
      expect(entries.find((e) => e.locale === undefined)?.data.title).toBe("About");
      expect(entries.find((e) => e.locale === "pt")?.data.title).toBe("Sobre");
    });
  });

  describe("reindexing a single file", () => {
    it("does not drop the sibling locale", async () => {
      await write("about/index.json", { title: "About" });
      await write("about/index.pt.json", { title: "Sobre" });
      await index.build({ defaultLocale: "en" });

      await write("about/index.pt.json", { title: "Sobre mim" });
      await index.reindexFile("about/index.pt.json");

      const entries = index.getCollection("about");
      expect(entries).toHaveLength(2);
      expect(entries.find((e) => e.locale === "en")?.data.title).toBe("About");
      expect(entries.find((e) => e.locale === "pt")?.data.title).toBe("Sobre mim");
    });

    it("removes only the deleted locale", async () => {
      await write("about/index.json", { title: "About" });
      await write("about/index.pt.json", { title: "Sobre" });
      await index.build({ defaultLocale: "en" });

      await fs.rm(path.join(tmpDir, "about/index.pt.json"));
      await index.reindexFile("about/index.pt.json");

      const entries = index.getCollection("about");
      expect(entries).toHaveLength(1);
      expect(entries[0].locale).toBe("en");
    });
  });
});

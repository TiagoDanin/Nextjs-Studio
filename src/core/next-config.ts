/**
 * @context  Core layer — Next.js config helper at src/core/next-config.ts
 * @does     Wraps a Next.js config so the dev server watches the contents directory
 * @depends  src/shared/constants.ts
 * @do       Wrap next.config with withStudio() so content edits hot reload the browser
 * @dont     Import from client components; this runs inside next.config only
 */

import path from "node:path";
import { fileURLToPath } from "node:url";
import { CONTENTS_DIR } from "../shared/constants.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const STAMP_LOADER = path.join(HERE, "content-stamp-loader.cjs");

/** Project sources the stamp can attach to. The loader then picks the ones that read content. */
const SOURCE_FILES = /\.(?:[cm]?jsx?|[cm]?tsx?)$/;
const INSTALLED_PACKAGES = /[\\/]node_modules[\\/]/;

interface WebpackCompilation {
  contextDependencies: Set<string>;
}

interface WebpackCompiler {
  hooks: {
    afterCompile: {
      tap(name: string, handler: (compilation: WebpackCompilation) => void): void;
    };
  };
}

interface WebpackModuleRule {
  enforce: "pre";
  test: RegExp;
  exclude: RegExp;
  use: { loader: string; options: { contentsDir: string } }[];
}

interface WebpackConfig {
  plugins?: unknown[];
  module?: { rules?: unknown[] };
}

interface WebpackContext {
  dev: boolean;
  isServer: boolean;
}

type WebpackConfigFn = (config: WebpackConfig, context: WebpackContext) => WebpackConfig;

/**
 * Any Next.js config object. Kept structural on purpose: nextjs-studio does not
 * depend on `next`, and NextConfig types `webpack` loosely enough that a
 * narrower signature here would reject a valid config.
 */
export type StudioNextConfig = object;

export interface WithStudioOptions {
  /** Collections directory. Relative paths resolve from process.cwd(). Defaults to `contents`. */
  contentsDir?: string;
}

/**
 * Registers the contents directory as a webpack context dependency so the dev
 * watcher picks up files that are read through fs and therefore never enter the
 * module graph.
 */
class StudioWatchPlugin {
  private readonly dir: string;

  constructor(dir: string) {
    this.dir = dir;
  }

  apply(compiler: WebpackCompiler): void {
    compiler.hooks.afterCompile.tap("NextjsStudioWatchPlugin", compilation => {
      compilation.contextDependencies.add(this.dir);
    });
  }
}

let turbopackWarned = false;

function warnIfTurbopack(): void {
  if (turbopackWarned) return;
  if (process.env.NODE_ENV !== "development") return;
  if (!process.env.TURBOPACK && !process.env.NEXT_TURBOPACK) return;

  turbopackWarned = true;
  console.warn(
    "[nextjs-studio] Turbopack has no plugin API, so content edits cannot trigger a browser refresh. " +
      "Run `next dev --webpack` for hot reload on contents/, or refresh the page manually."
  );
}

/**
 * Makes `contents/` hot reload in `next dev`.
 *
 * The content index itself is already kept fresh by the dev watcher in
 * `nextjs-studio/server`, so a fresh request always renders current data. What
 * is missing is the signal to the browser: content files are read with fs, stay
 * outside the module graph, and saving one triggers no rebuild. The open tab
 * keeps showing stale content until a manual refresh.
 *
 * This wrapper adds the directory to the dev watcher and stamps a fingerprint of
 * it onto the project modules that import the package, so saving a JSON or MDX
 * file changes a page hash and Next pushes a server-component change to the
 * browser, the same as editing a source file.
 *
 * @example
 * ```ts
 * import { withStudio } from "nextjs-studio/next";
 *
 * export default withStudio({
 *   output: "export",
 * });
 * ```
 */
export function withStudio<T extends StudioNextConfig>(
  nextConfig: T = {} as T,
  options: WithStudioOptions = {}
): T {
  const configured = options.contentsDir ?? CONTENTS_DIR;
  const dir = path.isAbsolute(configured) ? configured : path.join(process.cwd(), configured);

  const existingWebpack = (nextConfig as { webpack?: WebpackConfigFn }).webpack;

  const wrapped = {
    ...nextConfig,
    webpack(config: WebpackConfig, context: WebpackContext): WebpackConfig {
      const result = existingWebpack ? existingWebpack(config, context) : config;

      if (context.dev && context.isServer) {
        result.plugins = result.plugins ?? [];
        result.plugins.push(new StudioWatchPlugin(dir));

        // Puts the content fingerprint inside modules Next actually diffs: the
        // project's own files. The loader narrows this down to the ones that
        // import the package, and leaves everything else byte-identical.
        const stampRule: WebpackModuleRule = {
          enforce: "pre",
          test: SOURCE_FILES,
          exclude: INSTALLED_PACKAGES,
          use: [{ loader: STAMP_LOADER, options: { contentsDir: dir } }],
        };

        result.module = result.module ?? {};
        result.module.rules = result.module.rules ?? [];
        result.module.rules.push(stampRule);
      }

      return result;
    },
  };

  warnIfTurbopack();

  return wrapped as T;
}

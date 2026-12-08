import { mkdtemp, writeFile, rm, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import { nativeBrowserPolyfills } from "../scripts/bundle-options.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
export async function loadPluginApi() {
  const temp = await mkdtemp(join(tmpdir(), "postiz-drafts-test-"));
  const file = join(temp, "plugin.mjs");
  try {
    const result = await build({
      stdin: {
        resolveDir: root,
        contents: [
          'export * from "./src/postiz";',
          'export * from "./src/providers";',
          'export * from "./src/drafts";',
          'export * from "./src/images";',
          'export * from "./src/calendar";',
          'export * from "./src/schedule";',
          'export { mockRequest } from "obsidian";'
        ].join("\n"),
        sourcefile: "tests/provider-entry.ts"
      },
      bundle: true, format: "esm", platform: "browser", write: false,
      plugins: [nativeBrowserPolyfills, {
        name: "obsidian-test-transport",
        setup(build) {
          build.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "fixture" }));
          build.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({ contents: [
            "let receive;",
            "export const mockRequest = handler => { receive = handler; };",
            "export const requestUrl = request => receive(request);",
            "export const normalizePath = value => value;",
            "export const getFrontMatterInfo = () => ({});",
            "export const parseYaml = () => ({});",
            "export const stringifyYaml = () => '';",
            "export class TFile {}",
            "export class FuzzySuggestModal {}"
          ].join("\n") }));
        }
      }]
    });
    await writeFile(file, result.outputFiles[0].text);
    return await import(pathToFileURL(file).href);
  } finally {
    await rm(file, { force: true });
    await rmdir(temp);
  }
}

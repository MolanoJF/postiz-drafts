import { copyFile, mkdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { nativeBrowserPolyfills } from "./bundle-options.mjs";

const root = new URL("../", import.meta.url);
const dist = new URL("dist/", root);
await mkdir(dist, { recursive: true });
const notices = (await readFile(new URL("THIRD_PARTY_LICENSES.txt", root), "utf8")).replace(/\r\n/g, "\n");
const result = await build({
  absWorkingDir: fileURLToPath(root),
  entryPoints: ["src/main.ts"],
  bundle: true,
  metafile: true,
  external: ["obsidian"],
  platform: "browser",
  format: "cjs",
  target: ["es2022", "safari16.4"],
  outfile: "dist/main.js",
  legalComments: "eof",
  plugins: [nativeBrowserPolyfills],
  banner: { js: "/*! Third-party notices\n" + notices.replaceAll("*/", "* /") + "\n*/" }
});
if (Object.keys(result.metafile.inputs).some(path => path.startsWith("node_modules/core-js/"))) {
  throw Error("A runtime polyfill leaked into the Obsidian bundle.");
}
for (const file of ["manifest.json", "styles.css"]) {
  await copyFile(new URL(file, root), new URL(file, dist));
}

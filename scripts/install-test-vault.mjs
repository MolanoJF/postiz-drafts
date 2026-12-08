import { copyFile, mkdir, stat } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const source = fileURLToPath(new URL("../dist/", import.meta.url));
const vaultPath = resolve(process.argv[2] ?? process.env.POSTIZ_TEST_VAULT_PATH ??
  fileURLToPath(new URL("../../Postiz Test Vault/", import.meta.url)));
const config = process.env.POSTIZ_TEST_VAULT_CONFIG ?? ".obsidian";
if (config !== basename(config) || config === "." || config === "..") {
  throw Error("The vault config folder must be a directory name.");
}
if (!(await stat(join(vaultPath, config))).isDirectory()) throw Error("Open the test vault in Obsidian first.");
const destination = join(vaultPath, config, "plugins", "postiz-drafts");
await mkdir(destination, { recursive: true });
for (const file of ["main.js", "manifest.json", "styles.css"]) {
  await copyFile(join(source, file), join(destination, file));
}
console.log("Installed release files in " + destination);

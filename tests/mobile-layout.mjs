import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";

const run = promisify(execFile);
const executable = process.env.POSTIZ_OBSIDIAN_CLI ||
  join(process.env.LOCALAPPDATA, "Programs", "Obsidian", "Obsidian.com");
const vault = process.env.POSTIZ_TEST_VAULT_NAME ?? "Postiz Test Vault";
const expectedPath = process.env.POSTIZ_TEST_VAULT_PATH ??
  fileURLToPath(new URL("../../Postiz Test Vault/", import.meta.url));
const command = async (...args) => {
  const { stdout, stderr } = await run(executable, ["vault=" + vault, ...args], { timeout: 15000 });
  if (stderr.trim() || stdout.startsWith("Error:")) throw Error(stderr.trim() || stdout.trim());
  return stdout.trim();
};
const evaluate = async code => {
  const output = await command("eval", "code=(async()=>JSON.stringify(await (" + code + ")))()");
  if (!output.startsWith("=> ")) throw Error(output);
  return JSON.parse(output.slice(3));
};
const cdp = (method, params = {}) => command("dev:cdp", "method=" + method, "params=" + JSON.stringify(params));
const until = async (predicate, label) => {
  for (let i = 0; i < 30; i++) {
    const result = await predicate();
    if (result) return result;
    await delay(100);
  }
  throw Error("Timed out waiting for " + label);
};
const activate = async name => {
  const result = await evaluate("(()=>{const element=[...document.querySelectorAll('button')].find(button=>button.getAttribute('aria-label')===" +
    JSON.stringify(name) + ");if(!element||element.disabled)return null;const height=element.getBoundingClientRect().height;element.click();return height;})()");
  assert.ok(typeof result === "number" && result >= 40, name + " meets the touch target height");
};
assert.equal(resolve(await command("vault", "info=path")).toLowerCase(), resolve(expectedPath).toLowerCase());
await command("command", "id=postiz-drafts:open-composer");
const startingViewport = await evaluate("[innerWidth, innerHeight]");
await command("dev:debug", "on");
try {
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
  await cdp("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  await until(() => evaluate("matchMedia('(pointer: coarse)').matches && document.querySelector('.pzd-root')?.clientWidth < 500"), "phone viewport");
  await evaluate("app.workspace.getLeavesOfType('postiz-drafts-composer').forEach(leaf=>leaf.detach()),true");
  await command("command", "id=postiz-drafts:open-composer");
  await until(() => evaluate("app.workspace.getLeavesOfType('postiz-drafts-composer')[0]?.view?.compact"), "composer mounted at phone size");
  if (await evaluate("Boolean(document.querySelector('.pzd-sidebar-scrim'))")) {
    await activate("Close publishing sidebar");
    await until(() => evaluate("!document.querySelector('.pzd-sidebar')"), "closed drawer before test");
  }
  await activate("Toggle drafts sidebar");
  await until(() => evaluate("Boolean(document.querySelector('.pzd-sidebar-scrim'))"), "draft drawer");
  await activate("Close publishing sidebar");
  await until(() => evaluate("!document.querySelector('.pzd-sidebar')"), "closed drawer");
  await activate("Calendar");
  assert.equal(await evaluate("document.querySelectorAll('.pzd-week-grid .pzd-agenda-day').length"), 7);
  await activate("Next week");
  await activate("Today");
  await activate("Write");
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 530, deviceScaleFactor: 1, mobile: false });
  await until(() => evaluate("innerHeight < 600"), "short phone viewport");
  assert.equal(await evaluate("Boolean(document.querySelector('.pzd-editor'))"), true);
  assert.equal(await evaluate("document.querySelector('.pzd-root').scrollWidth <= document.querySelector('.pzd-root').clientWidth + 1"), true);
  console.log("Emulated phone: coarse-pointer targets, responsive drawer, weekly agenda, and short viewport passed in Obsidian desktop.");
} finally {
  await cdp("Emulation.setTouchEmulationEnabled", { enabled: false });
  await cdp("Emulation.clearDeviceMetricsOverride");
  await command("dev:debug", "off");
  const viewport = await evaluate("[innerWidth, innerHeight]");
  if (viewport.some((value, index) => value !== startingViewport[index])) {
    await command("reload");
    await until(async () => {
      try {
        const current = await evaluate("[innerWidth, innerHeight]");
        return current.every((value, index) => value === startingViewport[index]);
      } catch { return false; }
    }, "original desktop viewport");
  }
}

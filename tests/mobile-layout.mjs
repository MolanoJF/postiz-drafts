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
const docks = "[app.workspace.leftSplit, app.workspace.rightSplit]";
const originalDocks = await evaluate(docks + ".map(dock => dock.collapsed)");
const wasMobile = await evaluate("document.body.classList.contains('is-mobile')");
await command("dev:debug", "on");
try {
  // An expanded desktop dock can consume the emulated phone's entire viewport.
  await evaluate(docks + ".forEach(dock => dock.collapse()), true");
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
  await cdp("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  await until(() => evaluate(`(() => {
    const width = document.querySelector('.pzd-root')?.clientWidth;
    return matchMedia('(pointer: coarse)').matches && width >= 300 && width <= 390;
  })()`), "phone-width composer");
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

  await evaluate(`(() => {
    document.body.classList.add('is-mobile');
    app.workspace.getLeavesOfType('postiz-drafts-composer').forEach(leaf => leaf.detach());
    return true;
  })()`);
  await command("command", "id=postiz-drafts:open-composer");
  await until(() => evaluate("Boolean(document.querySelector('.pzd-phone-home .pzd-phone-new'))"), "phone publishing home");
  assert.equal(await evaluate("Boolean(document.querySelector('.pzd-editor, .pzd-sidebar'))"), false);
  await activate("Activity");
  await activate("Back to drafts");
  await activate("Scheduled");
  await activate("Next week");
  await until(() => evaluate("Boolean(document.querySelector('.pzd-phone-slot'))"), "phone agenda can plan a future post");
  const planned = await evaluate(`(() => {
    const button = document.querySelector('.pzd-phone-slot');
    if (!button || button.getBoundingClientRect().height < 44) return false;
    button.click();
    return true;
  })()`);
  assert.equal(planned, true, "agenda planning card is a touch target");
  await until(() => evaluate("Boolean(document.querySelector('.pzd-phone-compose .pzd-phone-suggested'))"), "planner opens composer with a time");
  const plannedTitle = "Mobile agenda fixture " + Date.now();
  await evaluate(`(() => {
    const field = document.querySelector('.pzd-editor');
    field.value = ${JSON.stringify(plannedTitle)};
    field.dispatchEvent(new Event('input'));
    return true;
  })()`);
  await until(() => evaluate("document.querySelector('.pzd-status')?.textContent === 'Saved to vault'"), "planned draft autosave");
  await activate("Back to publishing");
  await until(() => evaluate("Boolean(document.querySelector('.pzd-phone-home .pzd-calendar'))"), "composer returns to scheduled agenda");
  await activate("Today");
  await activate("Publish");
  assert.equal(await evaluate(`(() => {
    const row = [...document.querySelectorAll('.pzd-draft-title')].find(node => node.textContent === ${JSON.stringify(plannedTitle)});
    row?.closest('button').click();
    return Boolean(row);
  })()`), true, "saved planned draft is listed on the phone home");
  await until(() => evaluate("Boolean(document.querySelector('.pzd-phone-compose .pzd-phone-suggested'))"), "planned time restores with draft");
  await activate("Back to publishing");
  await until(() => evaluate("Boolean(document.querySelector('.pzd-phone-home .pzd-phone-new'))"), "composer returns to publishing home");
  await activate("New post");
  await until(() => evaluate("Boolean(document.querySelector('.pzd-phone-compose .pzd-editor'))"), "focused phone composer");
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 530, deviceScaleFactor: 1, mobile: false });
  await until(() => evaluate("innerHeight < 600"), "short phone viewport");
  assert.equal(await evaluate("Boolean(document.querySelector('.pzd-editor'))"), true);
  const [scrollWidth, clientWidth] = await evaluate(`(() => {
    const root = document.querySelector('.pzd-root');
    return [root.scrollWidth, root.clientWidth];
  })()`);
  assert.ok(clientWidth >= 300 && scrollWidth <= clientWidth + 1,
    "Composer at " + clientWidth + "px renders with scroll width " + scrollWidth + "px");
  const draftText = [
    "A multi-line draft fixture " + Date.now(),
    ...Array.from({ length: 14 }, (_, index) => "Line " + index + " wraps onto the next line at phone width."),
    "Last line remains reachable."
  ].join("\n");
  await evaluate(`(() => {
    const nav = document.createElement('nav');
    nav.className = 'mobile-navbar';
    nav.id = 'postiz-test-obsidian-nav';
    nav.style.cssText = 'position:fixed;bottom:16px;left:24px;right:24px;height:48px;display:block;visibility:visible;opacity:1';
    document.body.append(nav);
    const editor = document.querySelector('.pzd-editor');
    editor.value = ${JSON.stringify(draftText)};
    editor.dispatchEvent(new Event('input'));
    window.dispatchEvent(new Event('resize'));
    return true;
  })()`);
  const navClear = () => evaluate(`(() => {
    const nav = document.querySelector('#postiz-test-obsidian-nav').getBoundingClientRect();
    const footer = document.querySelector('.pzd-phone-tools').getBoundingClientRect();
    return footer.bottom <= nav.top - 5;
  })()`);
  await until(navClear, "composer tools clear the Obsidian navigation bar");
  await evaluate(`(() => {
    const nav = document.querySelector('#postiz-test-obsidian-nav');
    nav.style.bottom = '24px';
    nav.dispatchEvent(new TransitionEvent('transitionend', { bubbles: true }));
    return true;
  })()`);
  await until(navClear, "composer follows an Obsidian navigation bar transition");
  assert.equal(await evaluate(`(() => {
    const editor = document.querySelector('.pzd-editor');
    return editor.clientHeight > 250 && editor.scrollHeight <= editor.clientHeight + 1;
  })()`), true, "wrapped multi-line caption fits in the editor");
  await activate("Preview");
  await until(navClear, "preview tools clear the Obsidian navigation bar");
  assert.equal(await evaluate(`(() => {
    const main = document.querySelector('.pzd-main');
    const preview = main.querySelector('.pzd-post-preview');
    main.scrollTop = main.scrollHeight;
    return preview.textContent === ${JSON.stringify(draftText)} && main.scrollTop > 0 &&
      preview.getBoundingClientRect().bottom <= main.getBoundingClientRect().bottom + 1;
  })()`), true, "long preview can be scrolled to the last line");
  await activate("Edit");
  const keyboardBottom = await evaluate(`(() => {
    const root = document.querySelector('.pzd-root');
    const field = root.querySelector('.pzd-editor');
    field.focus({preventScroll: true});
    field.setSelectionRange(0, 0);
    const height = Math.floor(root.getBoundingClientRect().top) + 300;
    document.documentElement.style.setProperty('--keyboard-height', (innerHeight - height) + 'px');
    return height;
  })()`);
  await until(() => evaluate(`(() => {
    const header = document.querySelector('.pzd-phone-composer-header').getBoundingClientRect();
    const region = document.querySelector('.pzd-main').getBoundingClientRect();
    const footer = document.querySelector('.pzd-phone-tools').getBoundingClientRect();
    return header.bottom <= region.top + 1 && region.bottom <= footer.top + 1 &&
      footer.height > 0 && footer.bottom <= ${keyboardBottom} + 1;
  })()`), "editing tools fit beneath the draft and above the keyboard");
  const editingHeight = await evaluate(`(() => {
    const root = document.querySelector('.pzd-root');
    const field = root.querySelector('.pzd-editor');
    field.focus({preventScroll: true});
    field.setSelectionRange(0, 0);
    window.postizKeyboardTestField = field;
    // Mobile WebView can show the keyboard without changing the layout viewport.
    const height = Math.floor(root.getBoundingClientRect().top) + 116;
    Object.defineProperty(window.visualViewport, 'height', { configurable: true, value: height });
    window.visualViewport.dispatchEvent(new Event('resize'));
    return height;
  })()`);
  await until(() => evaluate(`(() => {
    const root = document.querySelector('.pzd-root');
    return root.getBoundingClientRect().bottom <= ${editingHeight} + 1;
  })()`), "composer fits above the keyboard").catch(async error => {
    const layout = await evaluate(`(() => {
      const root = document.querySelector('.pzd-root');
      return { classes: root.className, body: document.body.classList.contains('is-mobile'),
        focus: document.activeElement.className, top: root.getBoundingClientRect().top, bottom: root.getBoundingClientRect().bottom,
        maxHeight: getComputedStyle(root).maxBlockSize, inline: root.style.getPropertyValue('--pzd-visible-height'),
        visual: [visualViewport.offsetTop, visualViewport.height], area: root.querySelector('.pzd-area').className };
    })()`);
    throw Error(error.message + ": " + JSON.stringify(layout));
  });
  assert.equal(await evaluate(`(() => {
    const field = window.postizKeyboardTestField;
    const rect = field.getBoundingClientRect();
    return field === document.activeElement && field.selectionStart === 0 &&
      rect.top + Math.min(rect.height, 32) <= ${editingHeight} &&
      getComputedStyle(document.querySelector('.pzd-phone-tools')).position === 'static';
  })()`), true, "focused editor stays visible with its selection above the keyboard");
  await evaluate(`(() => {
    window.postizKeyboardTestField.blur();
    document.documentElement.style.removeProperty('--keyboard-height');
    delete window.visualViewport.height;
    window.visualViewport.dispatchEvent(new Event('resize'));
    return true;
  })()`);
  await until(() => evaluate("document.querySelector('.pzd-root')?.getBoundingClientRect().bottom > " + keyboardBottom),
    "composer expands below the keyboard edge after dismissal");
  await until(navClear, "tools return above the Obsidian navigation bar");
  console.log("Passed: mobile publishing and agenda, Obsidian navigation clearance, keyboard layout, and a scrollable multi-line preview.");
} finally {
  await evaluate(`(() => {
    window.postizKeyboardTestField?.blur();
    delete window.postizKeyboardTestField;
    delete window.visualViewport.height;
    document.documentElement.style.removeProperty('--keyboard-height');
    document.querySelector('#postiz-test-obsidian-nav')?.remove();
    window.visualViewport.dispatchEvent(new Event('resize'));
    document.body.classList.toggle('is-mobile', ${wasMobile});
    return true;
  })()`);
  await cdp("Emulation.setTouchEmulationEnabled", { enabled: false });
  await cdp("Emulation.clearDeviceMetricsOverride");
  await evaluate(docks + ".forEach((dock, index) => { if (!" + JSON.stringify(originalDocks) +
    "[index]) dock.expand(); }), true");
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

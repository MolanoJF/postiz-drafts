import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { setTimeout as delay } from "node:timers/promises";

const run = promisify(execFile);
const vault = process.env.POSTIZ_TEST_VAULT_NAME ?? "Postiz Test Vault";
const expectedVault = process.env.POSTIZ_TEST_VAULT_PATH ?? fileURLToPath(new URL("../../Postiz Test Vault", import.meta.url));
const executable = process.env.POSTIZ_OBSIDIAN_CLI || join(process.env.LOCALAPPDATA, "Programs", "Obsidian", "Obsidian.com");
const cli = async (...args) => {
  const { stdout, stderr } = await run(executable, ["vault=" + vault, ...args], { timeout: 15000 });
  if (stderr.trim() || stdout.startsWith("Error:")) throw Error(stderr.trim() || stdout.trim());
  return stdout.trim();
};
const evaluate = async code => {
  const output = await cli("eval", "code=(async()=>JSON.stringify(await (" + code + ")))()");
  return output.startsWith("=> ") ? JSON.parse(output.slice(3)) : undefined;
};
const until = async (check, label) => {
  for (let attempt = 0; attempt < 40; attempt++) {
    try {
      const result = await check();
      if (result) return result;
    } catch (error) {
      if (attempt === 39) throw error;
    }
    await delay(180);
  }
  throw Error("Timed out waiting for " + label);
};
const el = (label) => "document.querySelector('[aria-label=\"" + label + "\"]')";
const click = label => evaluate(el(label) + ".click(), true");
const edit = (label, value) => evaluate("(async()=>{const field=" + el(label) +
  "; field.value=" + JSON.stringify(value) + "; field.dispatchEvent(new Event('input')); return true})()");
const byText = (selector, text) => "Array.from(document.querySelectorAll(" + JSON.stringify(selector) +
  ")).find(node=>node.textContent===" + JSON.stringify(text) + ")";
const plugin = "app.plugins.plugins['postiz-drafts']";
const keyName = "postiz-drafts-smoke-test-" + Date.now();
const keyValue = "loopback-fixture-key";
const unique = String(Date.now());
const shared = "Smoke " + unique + " Shared";
const x = "Smoke " + unique + " X";
const reply = "Smoke " + unique + " X reply";
const uncertain = "Smoke " + unique + " Uncertain";
const scheduled = "Smoke " + unique + " Scheduled";
const testImage = "postiz-smoke-" + unique + ".png";
const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/R1EAAAAASUVORK5CYII=";
const payloads = [];
const uploads = [];
const remotePosts = [];
let extended = false;
const youtube = { id: "demo-yt", name: "Test YouTube", identifier: "youtube" };
const libraryVideo = { id: "fixture-video", name: "sample.mp4", originalName: "sample.mp4", path: "https://example.invalid/sample.mp4" };
const server = createServer(async (request, response) => {
  const send = (status, body) => response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
  if (request.headers.authorization !== keyValue) return send(401, {});
  if (request.method === "GET" && request.url === "/api/public/v1/integrations") {
    return send(200, [
      { id: "demo-x", name: "Test X", identifier: "x" },
      { id: "demo-li", name: "Test LinkedIn", identifier: "linkedin" },
      ...(extended ? [youtube] : []),
      { id: "disabled", name: "Disabled account", identifier: "x", disabled: true }
    ]);
  }
  const url = new URL(request.url, "http://loopback");
  if (request.method === "GET" && url.pathname === "/api/public/v1/posts") {
    return send(200, { posts: remotePosts.filter(post => post.publishDate >= url.searchParams.get("startDate") &&
      post.publishDate < url.searchParams.get("endDate")) });
  }
  if (request.method === "GET" && url.pathname === "/api/public/v1/integration-settings/demo-yt") {
    return send(200, { output: { maxLength: 5000, rules: "A video is required.", tools: [],
      settings: { type: "object", required: ["title"], properties: { title: { type: "string", minLength: 1 } } } } });
  }
  if (request.method === "GET" && url.pathname === "/api/public/v1/media") {
    return send(200, { pages: 1, results: [libraryVideo] });
  }
  if (request.method === "GET" && url.pathname === "/api/public/v1/media/fixture-video/status") {
    return send(200, { status: "ready" });
  }
  if (request.method === "PUT" && url.pathname.endsWith("/status")) {
    const id = url.pathname.split("/").at(-2);
    const post = remotePosts.find(post => post.id === id);
    if (!post || post.state !== "QUEUE") return send(400, {});
    let content = "";
    for await (const chunk of request) content += chunk;
    if (JSON.parse(content).status !== "draft") return send(400, {});
    post.state = "DRAFT";
    return send(200, { id, state: "DRAFT" });
  }
  if (request.method === "POST" && request.url === "/api/public/v1/upload") {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    uploads.push({ type: request.headers["content-type"], body: Buffer.concat(chunks) });
    return send(200, { id: "fixture-image", path: "https://example.invalid/uploaded.png" });
  }
  if (request.method !== "POST" || request.url !== "/api/public/v1/posts") return send(404, {});
  let body = "";
  for await (const chunk of request) body += chunk;
  const payload = JSON.parse(body);
  payloads.push(payload);
  if (payload.posts[0].value[0].content === uncertain) return send(500, {});
  const receipts = payload.posts.map(post => ({
    postId: "fixture-" + post.integration.id + "-" + payloads.length, integration: post.integration.id
  }));
  payload.posts.forEach((post, index) => remotePosts.push({
    id: receipts[index].postId, content: post.value[0].content, publishDate: payload.date,
    state: payload.type === "schedule" ? "QUEUE" : "DRAFT",
    integration: { id: post.integration.id, name: post.integration.id, providerIdentifier: post.settings.__type }
  }));
  return send(200, receipts);
});

assert.equal(resolve(await cli("vault", "info=path")).toLowerCase(), resolve(expectedVault).toLowerCase());
await new Promise((ready, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", ready); });
const base = "http://127.0.0.1:" + server.address().port + "/api/public/v1";
let original;
try {
  await cli("command", "id=postiz-drafts:new-draft");
  await until(() => evaluate("Boolean(" + el("Shared post text") + ")"), "blank composer");
  await edit("Shared post text", shared);
  await until(() => evaluate("document.querySelector('.pzd-status')?.textContent === 'Saved to vault'"), "Markdown autosave");
  await click("X");
  assert.equal(await evaluate(el("X post text") + ".value"), shared);
  await edit("X post text", x);
  await click("Add reply");
  await edit("X reply 1", reply);
  await click("LinkedIn");
  assert.equal(await evaluate(el("LinkedIn post text") + ".value"), shared);
  await until(() => evaluate("document.querySelector('.pzd-status')?.textContent === 'Saved to vault'"), "variant autosave");
  await cli("reload");
  await until(() => evaluate("Boolean(" + plugin + ")"), "vault reload");
  await cli("command", "id=postiz-drafts:open-composer");
  if (!await evaluate("Boolean(document.querySelector('.pzd-sidebar'))")) await click("Toggle drafts sidebar");
  await until(() => evaluate("Boolean(" + byText(".pzd-draft-title", shared) + ")"), "saved draft in sidebar");
  await evaluate(byText(".pzd-draft-title", shared) + ".closest('button').click(), true");
  await until(() => evaluate(el("Shared post text") + "?.value === " + JSON.stringify(shared)), "saved shared text");
  await click("X");
  assert.equal(await evaluate(el("X post text") + ".value"), x);
  assert.equal(await evaluate(el("X reply 1") + ".value"), reply);

  original = await evaluate(plugin + ".preferences");
  await evaluate("(async()=>{ await app.secretStorage.setSecret(" + JSON.stringify(keyName) + "," +
    JSON.stringify(keyValue) + "); Object.assign(" + plugin + ".preferences," +
    JSON.stringify({ apiUrl: base, secretName: keyName }) + "); return true; })()");
  async function chooseAccounts(only) {
    await click("Accounts");
    await until(() => evaluate("Boolean(" + el("Apply accounts") + ")"), "loopback accounts");
    assert.equal(await evaluate("document.querySelectorAll('.pzd-account input[type=checkbox]').length"), extended ? 3 : 2);
    const match = only ? "el.textContent.startsWith(" + JSON.stringify(only) + ")" : "true";
    await evaluate("document.querySelectorAll('.pzd-account').forEach(el=>{if(" + match + ")el.querySelector('input').click()}), true");
    await click("Apply accounts");
  }
  async function sendDraft() {
    await click("More publishing actions");
    await click("Send draft to Postiz");
    await until(() => evaluate("Boolean(" + el("Save as Postiz draft") + ")"), "draft review");
    await click("Save as Postiz draft");
  }
  await chooseAccounts();
  await click("Post options");
  await evaluate("(document.querySelector('.pzd-account select').value='following', true)");
  await evaluate("document.querySelector('.pzd-account input[type=checkbox]').click(), true");
  await click("Save options");
  await sendDraft();
  await until(() => evaluate("document.querySelector('.pzd-status')?.textContent === 'Draft handed off to Postiz'"), "draft receipt");
  const ok = payloads[0];
  assert.equal(payloads.length, 1);
  assert.equal(ok.type, "draft");
  assert.deepEqual(ok.posts.map(post => [post.integration.id, post.value.map(part => part.content)]), [
    ["demo-x", [x, reply]], ["demo-li", [shared]]
  ]);
  assert.equal(ok.posts[0].settings.who_can_reply_post, "following");
  assert.equal(ok.shortLink, true);
  const readSaved = prefix => evaluate("(async()=>{const contents=await Promise.all(app.vault.getMarkdownFiles()" +
    ".filter(file=>file.parent?.path==='Social Drafts').map(file=>app.vault.read(file))); return contents.find(text=>text.includes(" +
    JSON.stringify(prefix) + ")) || '';})()");
  const receipt = await readSaved(shared);
  assert.match(receipt, /fixture-demo-x/);
  assert.match(receipt, /phase: sent/);

  await cli("command", "id=postiz-drafts:new-draft");
  await until(() => evaluate(el("Shared post text") + "?.value === ''"), "second draft");
  await edit("Shared post text", uncertain);
  await chooseAccounts();
  await click("Post options");
  await evaluate("(document.querySelector('.pzd-account select').value='following', true)");
  await evaluate("document.querySelector('.pzd-account input[type=checkbox]').click(), true");
  await click("Save options");
  await sendDraft();
  await until(async () => /phase: uncertain/.test(await readSaved(uncertain)), "uncertain state on disk");
  assert.equal(await evaluate(el("Send draft to Postiz") + ".disabled"), true);
  assert.equal(payloads.length, 2);
  await evaluate("document.querySelector('.modal-container .modal-header-button')?.click(), true");
  await cli("command", "id=postiz-drafts:new-draft");
  await until(() => evaluate(el("Shared post text") + "?.value === ''"), "new image draft");
  await edit("Shared post text", scheduled);
  await evaluate("(()=>{const input=" + el("Import media") +
    ";const data=new DataTransfer();data.items.add(new File([Uint8Array.from(atob(" +
    JSON.stringify(png) + "), c=>c.charCodeAt(0))]," + JSON.stringify(testImage) +
    ",{type:'image/png'}));input.files=data.files;input.dispatchEvent(new Event('change'));return true;})()");
  await until(() => evaluate("Boolean(document.querySelector('.pzd-image-tile img'))"), "local image thumbnail");
  assert.match(await readSaved(scheduled), new RegExp(testImage.replace(".", "\\.")));
  assert.equal(uploads.length, 0);
  await click("X");
  await click("Add reply");
  await edit("X reply 1", "An X reply in the scheduled thread.");
  await chooseAccounts();
  await click("Schedule");
  await until(() => evaluate("Boolean(" + el("Schedule in Postiz") + ")"), "schedule review");
  const scheduleInput = "document.querySelector('.pzd-schedule-field input')";
  await evaluate("(()=>{const input=" + scheduleInput +
    ";input.value='2000-01-01T09:00';input.dispatchEvent(new Event('input'));return true;})()");
  assert.equal(await evaluate(el("Schedule in Postiz") + ".disabled"), true);
  const utc = await evaluate("(()=>{const input=" + scheduleInput +
    ";const local=new Date(Date.now()+36*60*60*1000);local.setSeconds(0,0);const pad=n=>String(n).padStart(2,'0');" +
    "input.value=[local.getFullYear(),pad(local.getMonth()+1),pad(local.getDate())].join('-')+'T'+[pad(local.getHours()),pad(local.getMinutes())].join(':');" +
    "input.dispatchEvent(new Event('input'));return local.toISOString();})()");
  assert.equal(await evaluate(el("Schedule in Postiz") + ".disabled"), false);
  await click("Schedule in Postiz");
  await until(async () => /scheduledFor:/.test(await readSaved(scheduled)), "scheduled date in vault");
  await until(() => evaluate("document.querySelector('.pzd-status')?.textContent?.startsWith('Scheduled in Postiz for ')"), "scheduled receipt");
  assert.equal(payloads.length, 3);
  assert.equal(uploads.length, 1);
  assert.match(uploads[0].type, /^multipart\/form-data; boundary=/);
  assert.ok(uploads[0].body.includes(Buffer.from(png, "base64")));
  assert.ok(uploads[0].body.includes(Buffer.from('name="file"; filename="' + testImage + '"')));
  const schedule = payloads[2];
  assert.equal(schedule.type, "schedule");
  assert.equal(schedule.date, utc);
  const fixtureImage = { id: "fixture-image", path: "https://example.invalid/uploaded.png" };
  assert.deepEqual(schedule.posts.map(post => post.value[0].image), [[fixtureImage], [fixtureImage]]);
  assert.deepEqual(schedule.posts[0].value[1].image, []);
  if (!await evaluate("Boolean(document.querySelector('.pzd-sidebar'))")) await click("Toggle drafts sidebar");
  assert.equal(await evaluate(el("Scheduled") + ".getAttribute('aria-pressed')"), "true");
  await until(() => evaluate("Boolean(" + byText(".pzd-list .pzd-draft-title", scheduled) + ")"), "live Scheduled list");
  await click("Calendar");
  await until(() => evaluate("Boolean(" + byText(".pzd-agenda .pzd-draft-title", scheduled) + ")"), "live weekly agenda");
  await click("Previous week");
  assert.equal(await evaluate("Boolean(" + byText(".pzd-agenda .pzd-draft-title", scheduled) + ")"), false);
  await click("Next week");
  await until(() => evaluate("Boolean(" + byText(".pzd-agenda .pzd-draft-title", scheduled) + ")"), "live weekly agenda");
  await evaluate(byText(".pzd-agenda .pzd-draft-title", scheduled) + ".closest('button').click(), true");
  await click("Open vault draft");
  await until(() => evaluate("Boolean(" + el("Shared post text") + ")"), "return from calendar to the composer");
  extended = true;
  const videoDraft = "Smoke " + unique + " YouTube";
  await cli("command", "id=postiz-drafts:new-draft");
  await until(() => evaluate(el("Shared post text") + "?.value === ''"), "new YouTube draft");
  await edit("Shared post text", videoDraft);
  await chooseAccounts("YouTube");
  assert.equal(await evaluate("Boolean(" + el("YouTube") + ")"), true);
  await click("Post options");
  await click("Channel settings");
  await until(() => evaluate("Boolean(document.querySelector('.pzd-config-field input'))"), "YouTube generated settings");
  await evaluate("(()=>{const input=document.querySelector('.pzd-config-field input');input.value='Fixture video title';input.dispatchEvent(new Event('input'));return true;})()");
  await evaluate(byText("button", "Save channel settings") + ".click(), true");
  await click("Attach media");
  await until(() => evaluate("Boolean(" + byText(".menu-item-title", "Choose from Postiz media") + ")"), "Postiz attachment menu");
  await evaluate(byText(".menu-item-title", "Choose from Postiz media") + ".closest('.menu-item').click(), true");
  await until(() => evaluate("Boolean(" + byText("button", "Attach") + ")"), "media library listing");
  await evaluate(byText("button", "Attach") + ".click(), true");
  await until(() => evaluate("Boolean(document.querySelector('.pzd-library-media'))"), "library attachment");
  await click("Schedule");
  await until(() => evaluate("Boolean(" + el("Schedule in Postiz") + ")"), "YouTube schedule review");
  await evaluate("(()=>{const input=" + scheduleInput +
    ";const local=new Date(Date.now()+48*60*60*1000);local.setSeconds(0,0);const pad=n=>String(n).padStart(2,'0');" +
    "input.value=[local.getFullYear(),pad(local.getMonth()+1),pad(local.getDate())].join('-')+'T'+[pad(local.getHours()),pad(local.getMinutes())].join(':');" +
    "input.dispatchEvent(new Event('input'));return true;})()");
  await click("Schedule in Postiz");
  await until(() => evaluate("document.querySelector('.pzd-status')?.textContent?.startsWith('Scheduled in Postiz for ')"), "YouTube scheduling receipt");
  if (!await evaluate("Boolean(document.querySelector('.pzd-sidebar'))")) await click("Toggle drafts sidebar");
  await until(() => evaluate("Boolean(" + byText(".pzd-list .pzd-draft-title", videoDraft) + ")"), "live YouTube schedule");
  const sentVideo = payloads[3].posts[0];
  assert.equal(sentVideo.settings.title, "Fixture video title");
  assert.deepEqual(sentVideo.value[0].image, [{ id: libraryVideo.id, path: libraryVideo.path }]);
  assert.equal(uploads.length, 1);
  await evaluate(byText(".pzd-list .pzd-draft-title", videoDraft) + ".closest('button').click(), true");
  await click("Move to draft");
  await click("Move to draft in Postiz");
  await until(() => remotePosts.some(post => post.content === videoDraft && post.state === "DRAFT"), "remote cancellation");
  await until(() => evaluate("document.querySelector('.pzd-status')?.textContent === 'Draft handed off to Postiz'"), "local cancellation reconciliation");
  console.log("Passed: draft and image autosave, platform variations, ambiguous delivery, live calendar feed, channel schema, media library, UTC scheduling, and moving a scheduled post to draft.");
} finally {
  const cleanup = "(async()=>{ const p=" + plugin + "; if(p && " + JSON.stringify(Boolean(original)) +
    ") Object.assign(p.preferences," + JSON.stringify(original ?? {}) + "); await app.secretStorage.deleteSecret(" +
    JSON.stringify(keyName) + "); const leaves=app.workspace.getLeavesOfType('postiz-drafts-composer');" +
    "document.querySelector('.modal-container .modal-header-button')?.click(); for(const leaf of leaves) leaf.detach();" +
    "for(const file of app.vault.getMarkdownFiles().filter(file=>file.parent?.path==='Social Drafts')){ " +
    "const text=await app.vault.read(file); if(text.includes(" + JSON.stringify("Smoke " + unique) +
    ")) await app.fileManager.trashFile(file); }" +
    "for(const file of app.vault.getFiles().filter(file=>file.parent?.path==='Social Drafts/Images' && file.name.endsWith(" +
    JSON.stringify(testImage) + "))) await app.fileManager.trashFile(file); return true;})()";
  await evaluate(cleanup).catch(error => console.error("Fixture cleanup:", error.message));
  server.close();
}

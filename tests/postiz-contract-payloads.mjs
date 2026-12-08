import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { loadPluginApi } from "./plugin-api.mjs";

const catalogPath = process.argv[2];
if (!catalogPath) throw Error("Provide the Postiz contract catalog JSON file.");
const catalog = JSON.parse((await readFile(catalogPath, "utf8")).replace(/^\uFEFF/, ""));
const api = await loadPluginApi();
const title = "A Postiz contract fixture";
const tikTok = {
  privacy_level: "SELF_ONLY", duet: false, stitch: false, comment: false, autoAddMusic: "no",
  brand_content_toggle: false, brand_organic_toggle: false, content_posting_method: "DIRECT_POST"
};
const settings = new Map(Object.entries({
  reddit: { subreddit: [{ value: { subreddit: "/r/example", title, type: "self", is_flair_required: false } }] },
  instagram: { post_type: "post" },
  "instagram-standalone": { post_type: "post" },
  youtube: { title, type: "private", selfDeclaredMadeForKids: "no" },
  tiktok: tikTok,
  "tiktok-business": tikTok,
  pinterest: { board: "1234", title },
  dribbble: { title },
  discord: { channel: "1234" },
  slack: { channel: "C1234" },
  lemmy: { subreddit: [{ value: { id: "1", title, subreddit: "example" } }] },
  wrapcast: { subreddit: [] },
  medium: { title, subtitle: "An example subtitle" },
  devto: { title, tags: [{ value: 1, label: "testing" }] },
  hashnode: { title, publication: "fixture", tags: [{ value: "testing", label: "Testing" }] },
  wordpress: { title, type: "post" },
  listmonk: { subject: title, preview: "An example preview", list: "1" },
  whop: { company: "biz_fixture", experience: "exp_fixture", title },
  skool: { group: "fixture", label: "fixture", title },
  mewe: { postType: "timeline" }
}));
const video = new Set(["youtube", "tiktok", "tiktok-business"]);
const image = new Set(["instagram", "instagram-standalone", "pinterest", "dribbble"]);
const payloads = catalog.flatMap(({ id, schema, tools }) => {
  for (const { methodName } of tools ?? []) {
    assert.ok(api.isLookupTool(id, methodName), "Review new Postiz tool " + id + "/" + methodName);
  }
  const account = { id: "fixture-" + id, name: id, identifier: id };
  const draft = api.newDraft("An example post body for " + id + ".");
  draft.accounts.push(account.id);
  draft.channelSettings[account.id] = settings.get(id) ?? {};
  const uploads = new Map();
  if (video.has(id) || image.has(id)) {
    const name = video.has(id) ? "test.mp4" : "test.jpg";
    draft.images.push({ path: name, name });
    uploads.set(name, { id: "fixture-media", path: "https://example.test/" + name });
  }
  const capabilities = new Map([[account.id, { settings: schema, tools: [] }]]);
  const dates = id === "kick" ? [undefined] : [undefined, "2031-06-05T18:30:00Z"];
  return dates.map(date => {
    const payload = api.createPayload(draft, [account], date, capabilities);
    api.attachUploadedMedia(payload, draft, uploads);
    return payload;
  });
});
const runner = await readFile(new URL("./postiz-contract.cjs", import.meta.url), "utf8");
console.log("process.argv[2] = JSON.stringify(" + JSON.stringify(payloads) + ");\n" + runner);

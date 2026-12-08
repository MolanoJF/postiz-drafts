import assert from "node:assert/strict";
import test from "node:test";
import { loadPluginApi } from "./plugin-api.mjs";

const api = await loadPluginApi();

// Named providers are also checked against a pinned Postiz container by the contract test.
const providers = [
  "x", "linkedin", "linkedin-page", "facebook", "instagram", "instagram-standalone", "threads", "bluesky",
  "mastodon", "wrapcast", "nostr", "vk", "youtube", "tiktok", "tiktok-business", "reddit", "lemmy", "pinterest",
  "discord", "slack", "telegram", "dribbble", "medium", "devto", "hashnode", "wordpress", "listmonk", "gmb",
  "whop", "skool", "kick", "twitch", "moltbook", "mewe", "tumblr", "future-network"
];

const account = identifier => ({ id: "channel-" + identifier, name: identifier, identifier });
const image = { path: "Photos/sun.png", name: "sun.png" };
const video = { path: "Video/demo.mp4", name: "demo.mp4" };

test("keeps the integration identifiers returned by Postiz and rejects disabled accounts", async () => {
  api.mockRequest(options => {
    assert.equal(options.url, "https://example.test/api/public/v1/integrations");
    assert.equal(options.headers.Authorization, "fixture");
    return { status: 200, json: [...providers.map(account), { ...account("disabled"), disabled: true }] };
  });
  const client = new api.PostizClient("https://example.test/api/public/v1/", "fixture");
  assert.deepEqual((await client.accounts()).map(channel => channel.identifier), providers);
});

for (const provider of providers.filter(provider => provider !== "kick")) {
  test(provider + " preserves channel settings and generates both supported delivery modes", () => {
    const destination = account(provider);
    const draft = api.newDraft("Shared caption.");
    draft.accounts.push(destination.id);
    draft.images.push(["youtube", "tiktok", "tiktok-business"].includes(provider) ? video : image);
    draft.variants[provider] = "A separate " + provider + " caption.";
    draft.channelSettings[destination.id] = { title: "Example", __type: "override-attempt" };
    const queued = api.createPayload(draft, [destination], "2031-06-05T18:30:00Z");
    assert.equal(queued.type, "schedule");
    assert.equal(queued.date, "2031-06-05T18:30:00Z");
    assert.equal(queued.posts[0].settings.__type, provider);
    assert.equal(queued.posts[0].settings.title, "Example");
    assert.equal(queued.posts[0].value[0].content, draft.variants[provider]);
    assert.equal(api.createPayload(draft, [destination]).type, "draft");
  });
}

test("keeps Kick draft handoff and blocks single or mixed Kick schedules before delivery", () => {
  const kick = account("kick");
  const x = account("x");
  const draft = api.newDraft("Kick fixture.");
  draft.accounts.push(kick.id);
  const date = "2031-06-05T18:30:00Z";
  assert.equal(api.createPayload(draft, [kick]).posts[0].settings.__type, "kick");
  assert.throws(() => api.createPayload(draft, [kick], date), /Kick supports draft handoff/);
  draft.accounts.push(x.id);
  assert.equal(api.createPayload(draft, [kick, x]).posts.length, 2);
  assert.throws(() => api.createPayload(draft, [kick, x], undefined, undefined, true), /Remove Kick/);
});

test("validates dynamic, nested settings and schedules required media only on selected channels", () => {
  const x = account("x");
  const yt = account("youtube");
  const draft = api.newDraft("One idea");
  draft.accounts.push(x.id, yt.id);
  draft.images.push(image, video);
  draft.mediaSelections = { x: [image.path], youtube: [video.path] };
  draft.replies.push("First X reply");
  const caps = new Map([[yt.id, { tools: [], settings: {
    type: "object", required: ["title", "details"], properties: {
      title: { type: "string", minLength: 1 },
      details: { type: "object", required: ["audience"], properties: { audience: { enum: ["all"] } } }
    }
  } }]]);
  assert.throws(() => api.createPayload(draft, [x, yt], undefined, caps, true), /YouTube settings/);
  draft.channelSettings[yt.id] = { title: "A video", details: { audience: "all" } };
  const result = api.createPayload(draft, [x, yt], "2031-06-05T18:30:00Z", caps);
  assert.equal(result.posts[0].value[1].content, "First X reply");
  assert.equal(result.posts[1].value.length, 1);
  assert.deepEqual(api.attachmentsFor(draft, "x"), [image]);
  assert.deepEqual(api.attachmentsFor(draft, "youtube"), [video]);
  draft.mediaSelections.youtube = [];
  assert.throws(() => api.createPayload(draft, [x, yt], undefined, caps, true), /needs an attachment/);
});

test("opts only into verified channel lookup methods", async () => {
  api.mockRequest(options => {
    assert.equal(options.url, "https://test.example/public/v1/integration-trigger/channel-reddit");
    assert.deepEqual(JSON.parse(options.body), { methodName: "restrictions", data: { subreddit: "fixture" } });
    return { status: 200, json: { output: ["one", "two"] } };
  });
  const client = new api.PostizClient("https://test.example/public/v1", "fixture");
  assert.deepEqual(await client.lookup(account("reddit"), "restrictions", { subreddit: "fixture" }), ["one", "two"]);
  await assert.rejects(client.lookup(account("reddit"), "delete", {}), /not configured as a lookup/);
  assert.ok(api.isLookupTool("tiktok-business", "locationSearch"));
  assert.ok(api.isLookupTool("devto", "tags"));
  assert.ok(api.isLookupTool("listmonk", "templates"));
  assert.ok(api.isLookupTool("mewe", "groups"));
  assert.equal(api.isLookupTool("tiktok", "locationSearch"), false);
});

test("distinguishes Postiz pre-write validation from ambiguous HTTP responses", async () => {
  const yt = account("youtube");
  const draft = api.newDraft("A video");
  draft.accounts.push(yt.id);
  const payload = api.createPayload(draft, [yt]);
  const client = new api.PostizClient("https://example.test/public/v1", "fixture");
  const detail = { statusCode: 400, provider: "youtube", name: yt.name, message: "Choose a video." };
  api.mockRequest(() => ({ status: 400, json: detail }));
  await assert.rejects(client.createPost(payload), { constructor: api.RejectedPost, message: "YouTube: Choose a video." });
  for (const json of [{ ...detail, provider: "other" }, { statusCode: 400, message: "Bad Request" }]) {
    api.mockRequest(() => ({ status: 400, json }));
    await assert.rejects(client.createPost(payload), { constructor: Error, message: "Postiz returned HTTP 400." });
  }
});

test("calculates X's weighted character counts without patching built-in browser APIs", () => {
  assert.equal(api.countText("test https://example.com/short", "x"), 28);
  assert.equal(api.countText("🌄", "x"), 2);
  assert.equal(api.countText("漢字", "x"), 4);
});

test("encodes the media multipart body as portable bytes for Obsidian requestUrl", async () => {
  const movie = Uint8Array.from([0, 0, 0, 24, 102, 116, 121, 112, 109, 112, 52, 50]);
  api.mockRequest(options => {
    assert.match(options.contentType, /^multipart\/form-data; boundary=PostizDrafts[a-f0-9]{32}$/);
    const body = Buffer.from(options.body);
    assert.ok(body.includes(Buffer.from('name="file"; filename="sample.mp4"')));
    assert.ok(body.includes(Buffer.from("Content-Type: video/mp4")));
    assert.ok(body.includes(movie));
    return { status: 200, json: { id: "m1", path: "/uploads/m1.mp4" } };
  });
  const client = new api.PostizClient("https://test.example/api/public/v1", "fixture");
  assert.deepEqual(await client.uploadMedia("sample.mp4", movie.buffer),
    { id: "m1", path: "/uploads/m1.mp4" });
  assert.throws(() => api.validateMediaBytes("bad.mp4", new Uint8Array([1, 2, 3]).buffer), /does not match/);
});

test("loads a date-bounded queue and keeps failed/published posts distinct from drafts", async () => {
  const start = new Date("2031-06-02T00:00:00Z");
  const end = new Date("2031-06-09T00:00:00Z");
  const post = { id: "remote", content: "<p>Scheduled</p>", publishDate: start.toISOString(),
    state: "QUEUE", integration: { id: "channel-bluesky", name: "Blue", providerIdentifier: "bluesky" } };
  api.mockRequest(options => {
    if (options.method === "PUT") {
      assert.equal(options.url, "https://example.test/public/v1/posts/remote/status");
      assert.deepEqual(JSON.parse(options.body), { status: "draft" });
      return { status: 200, json: { id: "remote", state: "DRAFT" } };
    }
    const { searchParams } = new URL(options.url);
    assert.equal(searchParams.get("startDate"), start.toISOString());
    assert.equal(searchParams.get("endDate"), end.toISOString());
    return { status: 200, json: { posts: [null, post, { ...post, id: "draft", state: "DRAFT" },
      { ...post, id: "published", state: "PUBLISHED" }, { ...post, id: "failed", state: "ERROR" },
      { ...post, id: "next-week", publishDate: end.toISOString() }] } };
  });
  const client = new api.PostizClient("https://example.test/public/v1", "fixture");
  const rows = await client.listPosts(start, end);
  assert.deepEqual(api.visiblePosts(rows, start, end).map(row => row.id), ["remote", "published", "failed"]);
  assert.equal(api.postTitle(post), "Scheduled");
  await client.moveToDraft(post.id);
});

test("uses local calendar days across DST and keeps the requested wall-clock date", () => {
  const earlier = process.env.TZ;
  try {
    process.env.TZ = "America/New_York";
    const saturday = new Date(2031, 2, 8, 12);
    const monday = api.plusDays(saturday, 2);
    assert.equal((+monday - +saturday) / 3600000, 47);
    assert.equal(api.weekStart(monday).getDay(), 1);
    assert.throws(() => api.scheduleDate("2031-03-09T02:30"), /valid date and time/);
    assert.equal(api.scheduleDate("2031-03-09T13:00").toISOString(), "2031-03-09T17:00:00.000Z");
  } finally {
    if (earlier === undefined) delete process.env.TZ;
    else process.env.TZ = earlier;
  }
});

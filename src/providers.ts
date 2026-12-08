import { Validator, type Schema } from "@cfworker/json-schema";
import parseTweet from "twitter-text/dist/esm/parseTweet.js";

export type Json = null | string | boolean | number | Json[] | { [field: string]: Json };
export type JsonObject = { [field: string]: Json };

export type Account = { id: string; name: string; identifier: string; profile?: string };
export type ProviderTool = { methodName: string; description?: string; dataSchema?: { key: string; type: string; description?: string }[] };
export type Capabilities = { rules?: string; maxLength?: number; settings?: Schema; tools: ProviderTool[] };

const names: Record<string, string> = {
  x: "X", linkedin: "LinkedIn", "linkedin-page": "LinkedIn Page", facebook: "Facebook",
  instagram: "Instagram", "instagram-standalone": "Instagram (standalone)", threads: "Threads",
  bluesky: "Bluesky", mastodon: "Mastodon", wrapcast: "Farcaster", warpcast: "Farcaster",
  nostr: "Nostr", vk: "VK", youtube: "YouTube", tiktok: "TikTok", "tiktok-business": "TikTok Business",
  reddit: "Reddit", lemmy: "Lemmy", pinterest: "Pinterest", discord: "Discord", slack: "Slack",
  telegram: "Telegram", dribbble: "Dribbble", medium: "Medium", devto: "DEV Community",
  hashnode: "Hashnode", wordpress: "WordPress", listmonk: "Listmonk", gmb: "Google Business Profile",
  whop: "Whop", skool: "Skool", kick: "Kick", twitch: "Twitch", moltbook: "Moltbook",
  mewe: "MeWe", tumblr: "Tumblr"
};

export function providerName(id: string) {
  if (Object.hasOwn(names, id)) return names[id];
  return id.split("-").map(part => part.charAt(0).toUpperCase() + part.slice(1)).join(" ");
}

export const countText = (text: string, provider: string): number =>
  provider === "x" ? parseTweet(text).weightedLength : text.length;

export const threadProviders = new Set(["x", "threads", "bluesky", "mastodon"]);
export const mediaRequired = new Set(["instagram", "instagram-standalone", "youtube", "tiktok", "tiktok-business", "pinterest", "dribbble"]);
export const imageLimits: ReadonlyMap<string, number> = new Map([
  ["x", 4], ["bluesky", 4], ["mastodon", 4], ["linkedin", 20], ["linkedin-page", 20]
]);
export const standardLengths: ReadonlyMap<string, number> = new Map([
  ["x", 280], ["linkedin", 3000], ["linkedin-page", 3000]
]);

const lookupMethods: ReadonlyMap<string, string[]> = new Map([
  ["instagram", ["audioSearch"]], ["instagram-standalone", ["audioSearch"]],
  ["linkedin", ["mention"]], ["linkedin-page", ["mention"]], ["pinterest", ["boards"]],
  ["discord", ["channels"]], ["slack", ["channels"]], ["reddit", ["subreddits", "restrictions"]],
  ["lemmy", ["subreddits"]], ["wrapcast", ["subreddits"]], ["warpcast", ["subreddits"]],
  ["wordpress", ["postTypes", "categoriesList", "tagsList"]], ["hashnode", ["publications", "tagsList"]],
  ["tiktok-business", ["musicSearch", "locationSearch"]], ["devto", ["organizations", "tags"]],
  ["listmonk", ["list", "templates"]], ["mewe", ["groups"]],
  ["medium", ["publications"]], ["dribbble", ["teams"]], ["whop", ["companies", "experiences"]],
  ["skool", ["groups", "label"]]
]);

export function isLookupTool(provider: string, tool: string) {
  return lookupMethods.get(provider)?.includes(tool) ?? false;
}

export function fieldLabel(name: string) {
  return name.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/_/g, " ").replace(/^./, value => value.toUpperCase());
}

export function validateSettings(settings: JsonObject, capabilities?: Capabilities): string | undefined {
  if (!capabilities?.settings) return;
  const { __type: _type, ...fields } = settings;
  try {
    const withType = capabilities.settings.properties?.__type !== undefined || capabilities.settings.required?.includes("__type");
    const result = new Validator(capabilities.settings, "7").validate(withType ? settings : fields);
    if (!result.valid) return result.errors[0]?.error ?? "Check the channel settings.";
  } catch {
    // Some Postiz versions expose partial schemas. The API will validate the submitted settings.
  }
}

export function getObject(value: unknown): JsonObject | undefined {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return;
  return value as JsonObject;
}

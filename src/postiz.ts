import { requestUrl, type RequestUrlParam } from "obsidian";

import { type Draft, attachmentsFor, effectiveText, repliesFor } from "./drafts";
import { attachmentMime, maxAttachments, validateMediaBytes, type UploadedMedia } from "./images";
import {
  getObject, imageLimits, isLookupTool, mediaRequired, providerName, threadProviders, validateSettings,
  type Account, type Capabilities, type JsonObject, type ProviderTool
} from "./providers";

export { countText, providerName, type Account } from "./providers";
export const defaultApiUrl = "https://api.postiz.com/public/v1";
export type Receipt = { postId: string; integration: string };
export type LibraryMedia = UploadedMedia & { name: string };
export type RemotePost = {
  id: string; content: string; publishDate: string; state: string; releaseURL?: string; group?: string;
  integration: { id: string; name: string; providerIdentifier: string };
};
type Post = {
  integration: { id: string };
  value: { content: string; image: UploadedMedia[] }[];
  settings: JsonObject & { __type: string };
};

export type DeliveryMode = "draft" | "schedule";
export type PostPayload = {
  type: DeliveryMode; date: string; shortLink: boolean; tags: []; posts: Post[];
};

export function accountSettings(draft: Draft, account: Account): JsonObject & { __type: string } {
  return {
    ...(account.identifier === "x" ? { who_can_reply_post: draft.replyAudience } : {}),
    ...draft.channelSettings[account.id],
    __type: account.identifier
  };
}

export function createPayload(draft: Draft, accounts: Account[], scheduledFor?: string,
  capabilities: ReadonlyMap<string, Capabilities> = new Map(), scheduling = Boolean(scheduledFor)): PostPayload {
  if (!accounts.length || new Set(accounts.map(account => account.id)).size !== accounts.length ||
    accounts.length !== draft.accounts.length || !accounts.every(account => draft.accounts.includes(account.id))) {
    throw Error("Choose available Postiz accounts before sending.");
  }
  const posts = accounts.map(account => {
    const channel = account.identifier;
    const label = providerName(channel);
    const content = effectiveText(draft, channel);
    const attachments = attachmentsFor(draft, channel);
    const hasVideo = attachments.some(image => attachmentMime(image.name)?.startsWith("video/"));
    const limit = hasVideo && ["x", "bluesky", "linkedin", "linkedin-page", "mastodon"].includes(channel)
      ? 1 : imageLimits.get(channel) ?? maxAttachments;
    if (attachments.length > limit) throw Error(label + " supports up to " + limit + " attachments for this post.");
    if (!content.trim() && !attachments.length) throw Error("Add text or media for " + label + ".");
    const settings = accountSettings(draft, account);
    if (scheduling) {
      if (mediaRequired.has(channel) && !attachments.length) throw Error(label + " needs an attachment.");
      if (channel === "youtube" && !hasVideo) throw Error("YouTube needs an MP4 video.");
      const issue = validateSettings(settings, capabilities.get(account.id));
      if (issue) throw Error(label + " settings: " + issue);
    }
    const parts = threadProviders.has(channel) ? [content, ...repliesFor(draft, channel).filter(reply => reply.trim())] : [content];
    return { integration: { id: account.id }, value: parts.map(content => ({ content, image: [] })), settings } satisfies Post;
  });
  return {
    type: scheduledFor ? "schedule" : "draft", date: scheduledFor ?? new Date().toISOString(),
    shortLink: draft.shortLinks, tags: [], posts
  };
}

export function attachUploadedMedia(payload: PostPayload, draft: Draft, uploads: ReadonlyMap<string, UploadedMedia>) {
  for (const post of payload.posts) {
    post.value[0].image = attachmentsFor(draft, post.settings.__type).map(attachment => {
      const media = uploads.get(attachment.path);
      if (!media) throw Error("Missing media receipt for " + attachment.name + ".");
      return media;
    });
  }
}

function items(value: unknown): unknown[] | undefined {
  return Array.isArray(value) ? value : undefined;
}

function readTool(value: unknown): ProviderTool[] {
  const tool = getObject(value);
  if (typeof tool?.methodName !== "string") return [];
  return [{
    methodName: tool.methodName,
    description: typeof tool.description === "string" ? tool.description : undefined,
    dataSchema: items(tool.dataSchema)?.flatMap(field => {
      const data = getObject(field);
      if (typeof data?.key !== "string" || typeof data.type !== "string") return [];
      return [{ key: data.key, type: data.type, description: typeof data.description === "string" ? data.description : undefined }];
    })
  }];
}

export class RejectedPost extends Error {}
export class PostizHttpError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export class PostizClient {
  readonly endpoint: string;

  constructor(endpoint: string, private readonly key: string) {
    if (!key.trim()) throw Error("Choose a Postiz API key in plugin settings.");
    const url = new URL(endpoint);
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if ((url.protocol !== "https:" && !(local && url.protocol === "http:")) ||
        url.username || url.password || url.search || url.hash) {
      throw Error("Enter a Postiz HTTPS API base URL. HTTP is available for local testing.");
    }
    this.endpoint = url.toString().replace(/\/+$/, "");
  }

  private request(path: string, options: Pick<RequestUrlParam, "method" | "contentType" | "body"> = {}) {
    return requestUrl({ ...options, url: this.endpoint + path, headers: { Authorization: this.key }, throw: false });
  }

  async accounts(): Promise<Account[]> {
    const response = await this.request("/integrations");
    this.checkResponse(response.status, "loading accounts");
    const rows = items(response.json);
    if (!rows) throw Error("Postiz did not return an account list. Check the API base URL.");
    return rows.flatMap(value => {
      const account = getObject(value);
      if (typeof account?.id !== "string" || typeof account.name !== "string" || account.disabled ||
          typeof account.identifier !== "string" || account.identifier === "shared" ||
          !/^[a-z0-9][a-z0-9-]{0,63}$/i.test(account.identifier)) return [];
      return [{ id: account.id, name: account.name, identifier: account.identifier,
        profile: typeof account.profile === "string" ? account.profile : undefined }];
    });
  }

  async integrationSettings(id: string): Promise<Capabilities> {
    const response = await this.request("/integration-settings/" + encodeURIComponent(id));
    this.checkResponse(response.status, "loading channel settings");
    const output = getObject(getObject(response.json)?.output);
    if (!output) throw Error("Postiz did not return channel settings.");
    return {
      rules: typeof output.rules === "string" ? output.rules : undefined,
      maxLength: typeof output.maxLength === "number" && Number.isFinite(output.maxLength) && output.maxLength > 0
        ? output.maxLength : undefined,
      settings: getObject(output.settings),
      tools: items(output.tools)?.flatMap(readTool) ?? []
    };
  }

  async lookup(account: Account, methodName: string, data: JsonObject): Promise<unknown> {
    if (!isLookupTool(account.identifier, methodName)) throw Error("This Postiz tool is not configured as a lookup.");
    const response = await this.request("/integration-trigger/" + encodeURIComponent(account.id), {
      method: "POST", contentType: "application/json", body: JSON.stringify({ methodName, data })
    });
    this.checkResponse(response.status, "looking up channel options");
    return getObject(response.json)?.output;
  }

  async moveToDraft(id: string): Promise<void> {
    const response = await this.request("/posts/" + encodeURIComponent(id) + "/status", {
      method: "PUT", contentType: "application/json", body: JSON.stringify({ status: "draft" })
    });
    this.checkResponse(response.status, "moving the post to draft");
    const result = getObject(response.json);
    if (result?.state !== "DRAFT" || result.id !== id) throw Error("Postiz did not confirm the change.");
  }

  async listPosts(start: Date, end: Date): Promise<RemotePost[]> {
    const query = new URLSearchParams({ startDate: start.toISOString(), endDate: end.toISOString() });
    const response = await this.request("/posts?" + query.toString());
    this.checkResponse(response.status, "loading posts");
    const rows = items(getObject(response.json)?.posts);
    if (!rows) throw Error("Postiz did not return a post list.");
    return rows.flatMap(value => {
      const post = getObject(value);
      const integration = getObject(post?.integration);
      if (typeof post?.id !== "string" || typeof post.state !== "string" ||
          typeof post.publishDate !== "string" || !Number.isFinite(Date.parse(post.publishDate)) ||
          typeof integration?.id !== "string") return [];
      return [{
        id: post.id, state: post.state, publishDate: post.publishDate,
        content: typeof post.content === "string" ? post.content : "",
        releaseURL: typeof post.releaseURL === "string" ? post.releaseURL : undefined,
        group: typeof post.group === "string" ? post.group : undefined,
        integration: { id: integration.id, name: typeof integration.name === "string" ? integration.name : integration.id,
          providerIdentifier: typeof integration.providerIdentifier === "string" ? integration.providerIdentifier : "" }
      }];
    });
  }

  async listMedia(page: number, search: string): Promise<{ items: LibraryMedia[]; pages: number }> {
    const query = new URLSearchParams({ page: String(page), search });
    const response = await this.request("/media?" + query.toString());
    this.checkResponse(response.status, "loading the media library");
    const result = getObject(response.json);
    const rows = items(result?.results);
    if (!rows) throw Error("Postiz did not return a media list.");
    const media = rows.flatMap(value => {
      const item = getObject(value);
      if (typeof item?.id !== "string" || typeof item.path !== "string") return [];
      const name = [item.originalName, item.name, item.path.split("/").at(-1)]
        .find((name): name is string => typeof name === "string" && !!attachmentMime(name));
      return name ? [{ id: item.id, path: item.path, name }] : [];
    });
    return { pages: typeof result?.pages === "number" && result.pages > 0 ? result.pages : 1, items: media };
  }

  async checkMedia(id: string): Promise<void> {
    const response = await this.request("/media/" + encodeURIComponent(id) + "/status");
    this.checkResponse(response.status, "checking library media");
    const state = getObject(response.json)?.status;
    if (state && state !== "ready") {
      throw Error("Postiz is still processing this attachment.");
    }
  }

  async nextSlot(integrationId: string): Promise<Date> {
    const response = await this.request("/find-slot/" + encodeURIComponent(integrationId));
    this.checkResponse(response.status, "finding a posting slot");
    const raw = getObject(response.json)?.date;
    const date = new Date(typeof raw === "string" ? raw : NaN);
    if (!Number.isFinite(date.getTime()) || date.getTime() <= Date.now()) throw Error("Postiz did not return a future slot.");
    return date;
  }

  private checkResponse(status: number, operation: string) {
    if (status < 200 || status >= 300) throw new PostizHttpError(status, "Postiz returned HTTP " + status + " while " + operation + ".");
  }

  async uploadMedia(name: string, data: ArrayBuffer): Promise<UploadedMedia> {
    const mime = validateMediaBytes(name, data);
    const filename = name.replace(/[^\w.-]/g, "_");
    const boundary = "PostizDrafts" + Array.from(crypto.getRandomValues(new Uint8Array(16)),
      byte => byte.toString(16).padStart(2, "0")).join("");
    const encode = new TextEncoder();
    const head = encode.encode("--" + boundary + '\r\nContent-Disposition: form-data; name="file"; filename="' +
      filename + '"\r\nContent-Type: ' + mime + "\r\n\r\n");
    const tail = encode.encode("\r\n--" + boundary + "--\r\n");
    const body = new Uint8Array(head.length + data.byteLength + tail.length);
    body.set(head);
    body.set(new Uint8Array(data), head.length);
    body.set(tail, head.length + data.byteLength);
    const response = await this.request("/upload", {
      method: "POST", contentType: "multipart/form-data; boundary=" + boundary, body: body.buffer
    });
    this.checkResponse(response.status, "uploading " + name);
    const result = getObject(response.json);
    if (typeof result?.id !== "string" || !result.id || typeof result.path !== "string" || !result.path) {
      throw Error("Postiz returned an incomplete receipt for " + name + ".");
    }
    const url = new URL(result.path, this.endpoint);
    if (!["http:", "https:"].includes(url.protocol)) throw Error("Postiz returned an invalid media URL.");
    return { id: result.id, path: result.path };
  }

  async createPost(payload: PostPayload): Promise<Receipt[]> {
    const response = await this.request("/posts", {
      method: "POST", contentType: "application/json", body: JSON.stringify(payload)
    });
    if ([401, 404, 405, 413, 429].includes(response.status)) {
      throw new RejectedPost("Postiz rejected the request (HTTP " + response.status + ").");
    }
    if (response.status === 400) {
      const detail = getObject(response.json);
      const { statusCode, provider, name, message } = detail ?? {};
      if (statusCode === 400 && typeof name === "string" && typeof message === "string" && message.trim() &&
          typeof provider === "string" && payload.posts.some(post => post.settings.__type === provider)) {
        if (provider === "kick" && message === "an unknown value was passed to the validate function") {
          throw new RejectedPost("Postiz could not validate Kick scheduling on this server. You can still save the post as a draft.");
        }
        throw new RejectedPost(providerName(provider) + ": " + message.trim().slice(0, 500));
      }
    }
    if (response.status < 200 || response.status >= 300) throw Error("Postiz returned HTTP " + response.status + ".");
    const rows = items(response.json);
    const destinations = new Set(payload.posts.map(post => post.integration.id));
    if (!rows || rows.length !== destinations.size) throw Error("Postiz returned an incomplete post receipt.");
    return rows.map(value => {
      const receipt = getObject(value);
      if (typeof receipt?.postId !== "string" || !receipt.postId ||
          typeof receipt.integration !== "string" || !destinations.delete(receipt.integration)) {
        throw Error("Postiz returned an incomplete post receipt.");
      }
      return { postId: receipt.postId, integration: receipt.integration };
    });
  }
}

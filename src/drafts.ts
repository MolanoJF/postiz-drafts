import { App, TFile, getFrontMatterInfo, normalizePath, parseYaml, stringifyYaml } from "obsidian";

import type { Attachment } from "./images";
import { getObject, type JsonObject } from "./providers";

export type Channel = string;
export type ReplyAudience = "everyone" | "following" | "mentionedUsers" | "subscribers" | "verified";
export type Delivery = {
  phase: "pending" | "sent" | "uncertain";
  at: string;
  accounts: string[];
  posts?: { postId: string; integration: string }[];
  scheduledFor?: string;
};
export type Draft = {
  id: string;
  shared: string;
  variants: Record<string, string | undefined>;
  replies: string[];
  channelReplies: Record<string, string[]>;
  channelSettings: Record<string, JsonObject>;
  accounts: string[];
  images: Attachment[];
  mediaSelections: Record<string, string[]>;
  source?: string;
  plannedFor?: string;
  stage: "idea" | "ready";
  pinned: boolean;
  replyAudience: ReplyAudience;
  shortLinks: boolean;
  delivery?: Delivery;
};
export type OpenDraft = { draft: Draft; file?: TFile; raw?: string };

export const replyAudiences: Record<ReplyAudience, string> = {
  everyone: "Everyone",
  following: "Accounts you follow",
  mentionedUsers: "Mentioned accounts",
  subscribers: "Subscribers",
  verified: "Verified accounts"
};

export function newDraft(shared = "", source?: string): Draft {
  return {
    id: localId(), shared, variants: {}, replies: [], channelReplies: {}, channelSettings: {}, accounts: [], images: [], mediaSelections: {},
    source, stage: "ready", pinned: false, replyAudience: "everyone", shortLinks: false
  };
}

export function localId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
}

export function effectiveText(draft: Draft, channel: Channel): string {
  if (channel === "shared") return draft.shared;
  const override = Object.hasOwn(draft.variants, channel) ? draft.variants[channel] : undefined;
  return override ?? (channel === "linkedin-page" ? draft.variants.linkedin : undefined) ?? draft.shared;
}

export function repliesFor(draft: Draft, channel: string): string[] {
  return channel === "x" ? draft.replies : draft.channelReplies[channel] ?? [];
}

export function attachmentsFor(draft: Draft, channel: string): Attachment[] {
  const selected = Object.hasOwn(draft.mediaSelections, channel) ? draft.mediaSelections[channel] : undefined;
  return selected ? draft.images.filter(image => selected.includes(image.path)) : draft.images;
}

export function allDraftText(draft: Draft): string[] {
  return [draft.shared, ...Object.values(draft.variants).filter((text): text is string => typeof text === "string"),
    ...draft.replies, ...Object.values(draft.channelReplies).flat()];
}

export function draftTitle(draft: Draft): string {
  const text = allDraftText(draft).find(value => value.trim());
  return text?.trim().split(/\r?\n/, 1)[0]?.slice(0, 120) || draft.images[0]?.name || "Untitled draft";
}

export function hasText(draft: Draft): boolean {
  return allDraftText(draft).some(value => value.trim());
}

export function hasContent(draft: Draft): boolean {
  return hasText(draft) || draft.images.length > 0;
}

export function encodeDraft(draft: Draft): string {
  const { shared, ...properties } = draft;
  return "---\n" + stringifyYaml({ "postiz-draft": 1, ...properties }) + "---\n" + shared;
}

export function decodeDraft(raw: string): Draft | undefined {
  const front = getFrontMatterInfo(raw);
  if (!front.exists) return;
  const metadata = getObject(parseYaml(front.frontmatter));
  if (metadata?.["postiz-draft"] !== 1 || typeof metadata.id !== "string") return;
  const draft = newDraft(raw.slice(front.contentStart), typeof metadata.source === "string" ? metadata.source : undefined);
  draft.id = metadata.id;
  draft.accounts = stringList(metadata.accounts);
  draft.replies = stringList(metadata.replies);
  draft.stage = metadata.stage === "idea" ? "idea" : "ready";
  draft.pinned = metadata.pinned === true;
  draft.shortLinks = metadata.shortLinks === true;
  if (typeof metadata.plannedFor === "string" && Number.isFinite(Date.parse(metadata.plannedFor))) {
    draft.plannedFor = metadata.plannedFor;
  }
  if (typeof metadata.replyAudience === "string" && Object.hasOwn(replyAudiences, metadata.replyAudience)) {
    draft.replyAudience = metadata.replyAudience as ReplyAudience;
  }
  draft.variants = Object.fromEntries(Object.entries(getObject(metadata.variants) ?? {})
    .flatMap(([key, value]) => typeof value === "string" ? [[key, value]] : []));
  draft.channelReplies = Object.fromEntries(Object.entries(getObject(metadata.channelReplies) ?? {})
    .map(([key, value]) => [key, stringList(value)]));
  draft.mediaSelections = Object.fromEntries(Object.entries(getObject(metadata.mediaSelections) ?? {})
    .map(([key, value]) => [key, stringList(value)]));
  draft.channelSettings = Object.fromEntries(Object.entries(getObject(metadata.channelSettings) ?? {})
    .flatMap(([key, value]) => {
      const settings = getObject(value);
      return settings ? [[key, settings]] : [];
    }));
  const attachments: unknown[] = Array.isArray(metadata.images) ? metadata.images : [];
  draft.images = attachments.flatMap(value => {
    const item = getObject(value);
    if (typeof item?.path !== "string" || typeof item.name !== "string") return [];
    const upload = getObject(item.upload);
    const library = getObject(item.library);
    return [{ path: item.path, name: item.name,
      upload: typeof upload?.id === "string" && typeof upload.path === "string" &&
        typeof upload.scope === "string" && typeof upload.hash === "string"
        ? { id: upload.id, path: upload.path, scope: upload.scope, hash: upload.hash } : undefined,
      library: typeof library?.id === "string" && typeof library.path === "string" && typeof library.endpoint === "string"
        ? { id: library.id, path: library.path, endpoint: library.endpoint } : undefined
    }];
  });
  const delivery = getObject(metadata.delivery);
  if (delivery && (delivery.phase === "pending" || delivery.phase === "sent" || delivery.phase === "uncertain") &&
      typeof delivery.at === "string") {
    const receiptRows: unknown[] | undefined = Array.isArray(delivery.posts) ? delivery.posts : undefined;
    draft.delivery = {
      phase: delivery.phase, at: delivery.at, accounts: stringList(delivery.accounts),
      scheduledFor: typeof delivery.scheduledFor === "string" ? delivery.scheduledFor : undefined,
      posts: receiptRows?.flatMap(row => {
        const receipt = getObject(row);
        return typeof receipt?.postId === "string" && typeof receipt.integration === "string"
          ? [{ postId: receipt.postId, integration: receipt.integration }] : [];
      })
    };
  }
  return draft;
}

function stringList(value: unknown): string[] {
  const entries: unknown[] = Array.isArray(value) ? value : [];
  return entries.filter((entry): entry is string => typeof entry === "string");
}

export class DraftStore {
  constructor(private readonly app: App, readonly folder: string) {}

  async list(): Promise<OpenDraft[]> {
    const files = this.app.vault.getMarkdownFiles().filter(file => file.parent?.path === this.folder);
    const entries = await Promise.all(files.map(async file => {
      try {
        const raw = await this.app.vault.cachedRead(file);
        const draft = decodeDraft(raw);
        return draft && { draft, file, raw };
      } catch {
        return undefined;
      }
    }));
    return entries.filter((entry): entry is NonNullable<typeof entry> => entry !== undefined);
  }

  async ensureFolder(path = this.folder): Promise<void> {
    if (this.app.vault.getFolderByPath(path)) return;
    await this.app.vault.createFolder(path).catch(error => {
      if (!this.app.vault.getFolderByPath(path)) throw error;
    });
  }

  async save(entry: OpenDraft, snapshot: Draft): Promise<void> {
    const raw = encodeDraft(snapshot);
    if (entry.file) {
      await this.app.vault.process(entry.file, current => {
        if (current !== entry.raw) throw Error("Draft changed on disk. Open the Markdown note to reconcile your changes.");
        return raw;
      });
    } else {
      await this.ensureFolder();
      entry.file = await this.app.vault.create(normalizePath(this.folder + "/" + snapshot.id + ".md"), raw);
    }
    entry.raw = raw;
  }
}

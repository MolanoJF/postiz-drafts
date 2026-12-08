import { type App, type TFile, FuzzySuggestModal, normalizePath } from "obsidian";
import type { DraftStore } from "./drafts";

const mimeTypes: Record<string, string> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp",
  gif: "image/gif", avif: "image/avif", bmp: "image/bmp", tif: "image/tiff", tiff: "image/tiff", mp4: "video/mp4"
};
export const acceptedAttachments = Object.keys(mimeTypes).map(ext => "." + ext).join(",");
export const maxAttachments = 35;
const maxImageBytes = 20 * 1024 * 1024;
const maxVideoBytes = 64 * 1024 * 1024;

export type UploadedMedia = { id: string; path: string };
export type Attachment = {
  path: string;
  name: string;
  upload?: UploadedMedia & { scope: string; hash: string };
  library?: UploadedMedia & { endpoint: string };
};

export function attachmentMime(name: string): string | undefined {
  const extension = name.split(".").at(-1)?.toLowerCase();
  return extension && Object.hasOwn(mimeTypes, extension) ? mimeTypes[extension] : undefined;
}

export function validateMedia(name: string, size: number): string {
  const mime = attachmentMime(name);
  if (!mime) throw Error(name + " is not a supported image or MP4 video.");
  const limit = mime.startsWith("video/") ? maxVideoBytes : maxImageBytes;
  if (size <= 0 || size > limit) throw Error(name + " must be between 1 byte and " + limit / 1024 / 1024 + " MiB.");
  return mime;
}

export function validateMediaBytes(name: string, bytes: ArrayBuffer): string {
  const mime = validateMedia(name, bytes.byteLength);
  const start = new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 16));
  const match = (prefix: number[], offset = 0) => prefix.every((byte, index) => start[index + offset] === byte);
  const text = (value: string, offset = 0) => match(Array.from(value, char => char.charCodeAt(0)), offset);
  const valid = {
    "image/png": () => match([137, 80, 78, 71, 13, 10, 26, 10]),
    "image/jpeg": () => match([255, 216, 255]),
    "image/webp": () => text("RIFF") && text("WEBP", 8),
    "image/gif": () => text("GIF87a") || text("GIF89a"),
    "image/avif": () => text("ftyp", 4) && (text("avif", 8) || text("avis", 8)),
    "image/bmp": () => text("BM"),
    "image/tiff": () => match([73, 73, 42, 0]) || match([77, 77, 0, 42]),
    "video/mp4": () => text("ftyp", 4)
  };
  if (!valid[mime as keyof typeof valid]?.()) throw Error(name + " does not match its media format.");
  return mime;
}

export async function importAttachment(app: App, store: DraftStore, file: File): Promise<Attachment> {
  validateMedia(file.name, file.size);
  const data = await file.arrayBuffer();
  validateMediaBytes(file.name, data);
  const folder = normalizePath(store.folder + "/Images");
  await store.ensureFolder();
  await store.ensureFolder(folder);
  const safeName = file.name.replace(/[<>:"/\\|?*]/g, "_");
  const prefix = Array.from(crypto.getRandomValues(new Uint8Array(8)), byte => byte.toString(16).padStart(2, "0")).join("");
  const path = normalizePath(folder + "/" + prefix + "-" + safeName);
  const stored = await app.vault.createBinary(path, data);
  return { path: stored.path, name: file.name };
}

export class VaultMediaPicker extends FuzzySuggestModal<TFile> {
  constructor(app: App, private readonly choose: (file: TFile) => void) {
    super(app);
    this.setPlaceholder("Choose an image or MP4 from the vault");
  }

  getItems() { return this.app.vault.getFiles().filter(file => Boolean(attachmentMime(file.name))); }
  getItemText(file: TFile) { return file.path; }
  onChooseItem(file: TFile) { this.choose(file); }
}

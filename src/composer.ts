import { ItemView, Menu, Modal, Notice, setIcon, TFile, type WorkspaceLeaf } from "obsidian";
import type PostizDrafts from "./main";
import {
  DraftStore, draftTitle, effectiveText, hasContent, newDraft, replyAudiences, allDraftText, repliesFor, attachmentsFor,
  type Channel, type Draft, type OpenDraft, type ReplyAudience
} from "./drafts";
import { attachUploadedMedia, createPayload, PostizHttpError, RejectedPost, type DeliveryMode, type PostPayload, type RemotePost } from "./postiz";
import { countText, providerName, standardLengths, threadProviders, type Account, type Capabilities } from "./providers";
import { ChannelSettingsModal } from "./channel-settings";
import { MediaLibrary } from "./media-library";
import { acceptedAttachments, attachmentMime, importAttachment, maxAttachments, validateMedia, VaultMediaPicker, type UploadedMedia } from "./images";
import { formatSchedule, localMinute, requireFuture, scheduleDate } from "./schedule";
import { formatDay, plusDays, weekStart, isQueued, isHistory, postTitle, postStatus, visiblePosts } from "./calendar";

export const composerType = "postiz-drafts-composer";
const channelLabel = (channel: string) => channel === "shared" ? "Shared" : providerName(channel);
const channelIcon = (channel: string) => channel === "shared" ? "pen-line" : channel === "x" ? "at-sign" : "send";
const collections = { drafts: "Drafts", scheduled: "Scheduled", history: "History" } as const;

type Collection = keyof typeof collections;
type PublishView = "write" | "calendar";



function action(parent: HTMLElement, label: string, icon: string, handler: (event: MouseEvent) => void | Promise<void>, hideText = false) {
  const button = parent.createEl("button", { cls: "pzd-button", attr: { type: "button", "aria-label": label, title: label } });
  setIcon(button.createSpan({ cls: "pzd-icon" }), icon);
  if (!hideText) button.createSpan({ text: label });
  button.addEventListener("click", event => {
    const result = handler(event);
    if (result) void result.catch((error: unknown) => new Notice(describe(error, "The Postiz action failed.")));
  });
  return button;
}

function describe(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

function accountLabel(account: Account) {
  return providerName(account.identifier) + " · " + account.name + (account.profile ? " (" + account.profile + ")" : "");
}

export class Composer extends ItemView {
  private store: DraftStore;
  private entries: OpenDraft[] = [];
  private entry: OpenDraft = { draft: newDraft() };
  private channel: Channel = "shared";
  private query = "";
  private sidebarOpen = true;
  private compact = false;
  private compactSidebarOpen = false;
  private phoneComposerOpen = false;
  private phoneReturn: PublishView = "write";
  private collection: Collection = "drafts";
  private screen: PublishView = "write";
  private sortOldestFirst = false;
  private calendarWeek = weekStart();
  private remote?: { key: string; loading: boolean; posts?: RemotePost[]; error?: string; updated?: number };
  private accounts: Account[] = [];
  private capabilityCache = new Map<string, Capabilities>();
  private accountSummary?: HTMLElement;
  private byline?: HTMLElement;
  private channelButtons = new Map<Channel, HTMLButtonElement>();
  private preview = false;
  private previewChannel: Channel = "shared";
  private sending = false;
  private importing = false;
  private navigating = false;
  private closed = false;
  private timer?: number;
  private revision = 0;
  private saved = 0;
  private saveQueue: Promise<void> = Promise.resolve();
  private status?: HTMLElement;
  private list?: HTMLElement;
  private agenda?: HTMLElement;
  private counts?: HTMLElement;
  private sendButton?: HTMLButtonElement;
  private moreDeliveryButton?: HTMLButtonElement;
  private scheduleButton?: HTMLButtonElement;
  private updateMobileViewport?: () => void;

  constructor(leaf: WorkspaceLeaf, private readonly plugin: PostizDrafts) {
    super(leaf);
    this.store = new DraftStore(this.app, plugin.preferences.folder);
  }

  getViewType() { return composerType; }
  getDisplayText() { return "Postiz Drafts"; }
  getIcon() { return "square-pen"; }
  getState() {
    return { id: this.entry.file ? this.entry.draft.id : undefined, sidebarOpen: this.sidebarOpen,
      phoneComposerOpen: this.phoneComposerOpen };
  }

  async setState(state: { id?: string; sidebarOpen?: boolean; phoneComposerOpen?: boolean }, result: { history: boolean }) {
    await super.setState(state, result);
    if (typeof state?.sidebarOpen === "boolean" && state.sidebarOpen !== this.sidebarOpen) {
      this.sidebarOpen = state.sidebarOpen;
      this.render();
    }
    if (state?.id && this.entry.draft.id !== state.id) {
      this.entries = await this.store.list();
      const entry = this.entries.find(item => item.draft.id === state.id);
      if (entry) await this.switchTo(entry, this.collection, Boolean(state.phoneComposerOpen));
    }
  }

  async onOpen() {
    this.closed = false;
    const updateLayout = () => {
      const width = this.contentEl.clientWidth;
      if (!width) return;
      const compact = width <= 560;
      if (compact === this.compact) return;
      this.compact = compact;
      const input = this.contentEl.querySelector<HTMLTextAreaElement>(".pzd-editor");
      const selection = input?.ownerDocument.activeElement === input && input
        ? [input.selectionStart, input.selectionEnd] as const : undefined;
      this.render();
      if (selection) {
        const next = this.contentEl.querySelector<HTMLTextAreaElement>(".pzd-editor");
        next?.focus();
        next?.setSelectionRange(...selection);
      }
    };
    const observer = new ResizeObserver(updateLayout);
    observer.observe(this.contentEl);
    this.register(() => observer.disconnect());
    const viewWindow = this.contentEl.ownerDocument.defaultView;
    if (viewWindow) {
      this.registerDomEvent(viewWindow, "resize", updateLayout);
      this.watchMobileViewport(viewWindow);
    }
    this.render();
    await this.reloadList();
    if (this.plugin.preferences.secretName) {
      void Promise.resolve().then(() => this.plugin.client().accounts()).then(accounts => {
        this.accounts = accounts;
        if (!this.closed) {
          if (this.channelButtons.size && this.versionChannels().some(channel => !this.channelButtons.has(channel))) this.render();
          else this.updateAccountLabels();
        }
      }).catch(() => {});
    }
    const refresh = (file: unknown) => {
      if (file instanceof TFile && file.parent?.path === this.store.folder) void this.reloadList();
    };
    this.registerEvent(this.app.vault.on("create", refresh));
    this.registerEvent(this.app.vault.on("modify", refresh));
    this.registerEvent(this.app.vault.on("delete", refresh));
  }

  private watchMobileViewport(viewWindow: Window) {
    const viewport = viewWindow.visualViewport;
    const root = this.contentEl;
    const doc = root.ownerDocument;
    const hostDocks = ".mobile-navbar, .mobile-toolbar";
    const observedDocks = new WeakSet<EventTarget>();
    let fullHeight: number | undefined;
    let layoutWidth = viewWindow.innerWidth;
    let queued = false;
    const queueUpdate = () => {
      if (queued || !doc.body.classList.contains("is-mobile")) return;
      queued = true;
      queueMicrotask(() => {
        queued = false;
        if (this.closed) return;
        const active = doc.activeElement;
        const field = active?.matches("textarea.pzd-editor, textarea.pzd-reply") && root.contains(active) ? active : null;
        if (!root.hasClass("pzd-phone") && !field) {
          root.style.removeProperty("--pzd-visible-height");
          root.removeClass("pzd-short-viewport");
          return;
        }

        if (layoutWidth !== viewWindow.innerWidth) {
          layoutWidth = viewWindow.innerWidth;
          fullHeight = undefined;
        }
        const keyboardHeight = Number.parseFloat(viewWindow.getComputedStyle(root).getPropertyValue("--keyboard-height")) || 0;
        if (keyboardHeight === 0) fullHeight = viewWindow.innerHeight;
        const bounds = root.getBoundingClientRect();
        const viewportTop = viewport?.offsetTop ?? 0;
        let bottom = viewportTop + (viewport?.height ?? viewWindow.innerHeight);
        if (keyboardHeight > 0 && fullHeight !== undefined) bottom = Math.min(bottom, fullHeight - keyboardHeight);
        for (const dock of Array.from(doc.querySelectorAll(hostDocks))) {
          if (!observedDocks.has(dock)) {
            observedDocks.add(dock);
            geometry.observe(dock);
          }
          const box = dock.getBoundingClientRect();
          if (!box.width || !box.height || box.right <= bounds.left || box.left >= bounds.right ||
              box.top < bounds.top || box.top >= bottom) continue;
          const style = viewWindow.getComputedStyle(dock);
          if (style.visibility === "hidden" || Number(style.opacity) === 0) continue;
          bottom = Math.min(bottom, box.top - 6);
        }
        const height = Math.floor(bottom - bounds.top);
        if (height <= 0) return;
        const size = height + "px";
        const resized = root.style.getPropertyValue("--pzd-visible-height") !== size;
        if (resized) root.style.setProperty("--pzd-visible-height", size);
        root.toggleClass("pzd-short-viewport", height < 225);
        if (field && resized) {
          const scroll = root.hasClass("pzd-phone-compose") && height >= 225
            ? root.querySelector<HTMLElement>(".pzd-main") ?? root : root;
          const region = scroll.getBoundingClientRect();
          const text = field.getBoundingClientRect();
          const visibleTop = Math.max(viewportTop, region.top);
          if (text.bottom <= visibleTop || text.top + Math.min(text.height, 32) > Math.min(bottom, region.bottom)) {
            scroll.scrollTop += text.top - visibleTop - 12;
          }
        }
      });
    };
    const geometry = new ResizeObserver(queueUpdate);
    if (root.parentElement) geometry.observe(root.parentElement);
    const attributes = new MutationObserver(queueUpdate);
    for (const element of [doc.documentElement, doc.body, root.closest(".app-container")]) {
      if (element) attributes.observe(element, { attributes: true, attributeFilter: ["class", "style"] });
    }
    this.updateMobileViewport = queueUpdate;
    this.registerDomEvent(viewWindow, "resize", queueUpdate);
    this.registerDomEvent(root, "focusin", queueUpdate);
    this.registerDomEvent(root, "focusout", queueUpdate);
    this.registerDomEvent(doc.body, "transitionend", event => {
      if (event.target && observedDocks.has(event.target)) queueUpdate();
    }, true);
    viewport?.addEventListener("resize", queueUpdate);
    viewport?.addEventListener("scroll", queueUpdate);
    this.register(() => {
      geometry.disconnect();
      attributes.disconnect();
      viewport?.removeEventListener("resize", queueUpdate);
      viewport?.removeEventListener("scroll", queueUpdate);
      root.style.removeProperty("--pzd-visible-height");
      root.removeClass("pzd-short-viewport");
      this.updateMobileViewport = undefined;
    });
  }

  async onClose() {
    this.closed = true;
    try { await this.flush(); }
    catch (error) { new Notice(describe(error, "Could not save the draft."), 8000); }
  }

  async startDraft(text = "", source?: string, plannedFor?: Date) {
    const next = { draft: newDraft(text, source) };
    if (plannedFor) next.draft.plannedFor = plannedFor.toISOString();
    if (!await this.switchTo(next, "drafts")) return;
    if (text.trim()) {
      this.changed();
      await this.flush().catch(error => this.setStatus(describe(error, "Could not save the draft."), true));
    }
    this.contentEl.querySelector<HTMLTextAreaElement>(".pzd-editor")?.focus();
  }

  private async switchTo(next: OpenDraft, collection = this.collection, openComposer = true) {
    if (this.sending || this.importing || this.navigating) return false;
    this.navigating = true;
    try {
      while (this.saved !== this.revision) await this.flush();
      this.entry = next;
      this.revision = this.saved = 0;
      this.preview = false;
      this.previewChannel = "shared";
      this.channel = "shared";
      this.collection = collection;
      this.compactSidebarOpen = false;
      if (!this.phoneComposerOpen) this.phoneReturn = this.screen;
      this.phoneComposerOpen = openComposer;
      this.screen = "write";
      this.app.workspace.requestSaveLayout();
      this.render();
      return true;
    } catch (error) {
      this.setStatus(describe(error, "Could not save the draft."), true);
      return false;
    } finally {
      this.navigating = false;
    }
  }

  private setStatus(message: string, error = false) {
    this.status?.setText(message);
    this.status?.toggleClass("is-error", error);
  }

  private statusMessage() {
    const delivery = this.entry.draft.delivery;
    if (delivery?.phase === "sent") {
      return delivery.scheduledFor ? "Scheduled in Postiz for " + formatSchedule(delivery.scheduledFor) : "Draft handed off to Postiz";
    }
    if (delivery) return "Delivery unconfirmed. Check Postiz before creating another copy.";
    return this.entry.file ? "Saved to vault" : "Autosaves as you write";
  }

  private changed() {
    this.revision++;
    window.clearTimeout(this.timer);
    this.setStatus("Saving…");
    this.updateCounts();
    this.renderList();
    this.timer = window.setTimeout(() => {
      void this.flush().catch(error => this.setStatus(describe(error, "Could not save the draft."), true));
    }, 220);
  }

  private flush(): Promise<void> {
    window.clearTimeout(this.timer);
    const save = this.saveQueue.then(async () => {
      if (this.saved === this.revision) return;
      const revision = this.revision;
      const entry = this.entry;
      if (!entry.file && !hasContent(entry.draft)) {
        this.saved = revision;
        this.setStatus(this.statusMessage());
        return;
      }
      const wasNew = !entry.file;
      await this.store.save(entry, structuredClone(entry.draft));
      this.saved = revision;
      if (wasNew && !this.closed) this.app.workspace.requestSaveLayout();
      if (revision === this.revision) this.setStatus(this.statusMessage());
      this.renderList();
    });
    this.saveQueue = save.catch(() => {});
    return save;
  }

  private async reloadList() {
    this.entries = await this.store.list();
    if (!this.closed) {
      this.renderList();
      this.renderAgenda();
    }
  }

  private isPhone() {
    return this.compact && this.contentEl.ownerDocument.body.classList.contains("is-mobile");
  }

  private render() {
    if (this.closed) return;
    const root = this.contentEl;
    root.empty();
    root.addClass("pzd-root");
    if (root.clientWidth) this.compact = root.clientWidth <= 560;
    const phone = this.isPhone();
    root.toggleClass("pzd-phone", phone);
    root.toggleClass("pzd-phone-compose", phone && this.screen === "write" && this.phoneComposerOpen);
    root.toggleClass("pzd-write", this.screen === "write" && (!phone || this.phoneComposerOpen));
    this.accountSummary = this.byline = this.list = this.agenda = this.counts = this.status = undefined;
    this.sendButton = this.scheduleButton = this.moreDeliveryButton = undefined;
    this.channelButtons.clear();
    if (phone) this.renderPhone(root);
    else this.renderDesktop(root);
    this.updateAccountLabels();
    this.updateCounts();
    this.updateMobileViewport?.();
    void this.refreshRemotePosts();
  }

  private renderAccountButton(parent: HTMLElement) {
    const accounts = action(parent, "Accounts", "users-round", () => {
      if (!this.sending) void this.loadAccounts();
    });
    accounts.addClass("pzd-account-trigger");
    this.accountSummary = accounts.querySelector<HTMLElement>(":scope > span:last-child") ?? undefined;
    setIcon(accounts.createSpan({ cls: "pzd-chevron" }), "chevron-down");
  }

  private renderDesktop(root: HTMLElement) {
    const toolbar = root.createEl("header", { cls: "pzd-toolbar" });
    const start = toolbar.createDiv("pzd-actions pzd-toolbar-start");
    if (this.screen === "write") this.renderAccountButton(start);
    action(start, "New draft", "plus", () => void this.startDraft()).addClass("pzd-new");

    const end = toolbar.createDiv("pzd-actions pzd-toolbar-end");
    const viewSwitch = end.createDiv({ cls: "pzd-view-switch", attr: { role: "group", "aria-label": "Publish views" } });
    for (const [screen, label, icon] of [
      ["write", "Write", "square-pen"], ["calendar", "Calendar", "calendar-days"]
    ] as const) {
      const button = action(viewSwitch, label, icon, () => {
        if (this.screen === screen) return;
        this.screen = screen;
        this.render();
        this.contentEl.querySelector<HTMLButtonElement>('.pzd-view-switch button[aria-pressed="true"]')?.focus();
      });
      button.setAttribute("aria-pressed", String(this.screen === screen));
    }
    if (this.screen === "write") this.renderDeliveryActions(end);

    const sidebarOpen = this.compact ? this.compactSidebarOpen : this.sidebarOpen;
    const toggleSidebar = () => {
      if (root.clientWidth) this.compact = root.clientWidth <= 560;
      if (this.compact) this.compactSidebarOpen = !this.compactSidebarOpen;
      else {
        this.sidebarOpen = !this.sidebarOpen;
        this.app.workspace.requestSaveLayout();
      }
      this.render();
      this.contentEl.querySelector<HTMLButtonElement>(".pzd-sidebar-toggle")?.focus();
    };
    const sidebarButton = action(end, "Toggle drafts sidebar", "panel-right", toggleSidebar, true);
    sidebarButton.addClass("pzd-sidebar-toggle");
    sidebarButton.setAttribute("aria-pressed", String(sidebarOpen));

    const area = root.createDiv("pzd-area");
    area.toggleClass("with-sidebar", sidebarOpen);
    area.toggleClass("with-drawer", this.compact && sidebarOpen);
    const main = area.createDiv("pzd-main");
    if (this.screen === "write") {
      this.renderEditor(main.createDiv("pzd-writing"));
      this.renderControls(main.createDiv("pzd-controls"));
    } else {
      this.renderCalendar(main);
    }
    if (sidebarOpen) {
      if (this.compact) {
        const scrim = area.createEl("button", { cls: "pzd-sidebar-scrim", attr: { type: "button", "aria-label": "Close publishing sidebar" } });
        scrim.onclick = toggleSidebar;
      }
      this.renderSidebar(area);
    }
  }

  private renderPhone(root: HTMLElement) {
    if (this.screen === "write" && this.phoneComposerOpen) {
      const header = root.createEl("header", { cls: "pzd-phone-composer-header" });
      const back = action(header, "Back to publishing", "chevron-left", async () => {
        try {
          await this.flush();
          this.phoneComposerOpen = false;
          this.preview = false;
          this.screen = this.phoneReturn;
          this.app.workspace.requestSaveLayout();
          this.render();
          root.querySelector<HTMLButtonElement>('.pzd-phone-nav button[aria-pressed="true"]')?.focus();
        } catch (error) {
          new Notice(describe(error, "Could not save the draft."));
        }
      }, true);
      back.disabled = this.sending || this.importing;
      header.createEl("h2", { text: this.entry.draft.delivery ? "Post" : this.entry.file ? "Edit post" : "New post" });
      this.renderDeliveryActions(header);
      const area = root.createDiv("pzd-area");
      const main = area.createDiv("pzd-main");
      const writing = main.createDiv("pzd-writing");
      if (this.entry.draft.plannedFor && !this.entry.draft.delivery) {
        const time = new Date(this.entry.draft.plannedFor);
        writing.createDiv({ cls: "pzd-phone-suggested", text: formatDay(time) + " · " + this.localTime(+time) });
      }
      const channels = writing.createDiv("pzd-phone-channels");
      this.renderAccountButton(channels);
      this.renderVersionTabs(channels);
      const footer = root.createDiv("pzd-phone-tools");
      const tools = footer.createDiv("pzd-actions");
      this.renderEditor(writing, tools);
      this.renderOptionsButtons(tools, true);
      this.renderDraftStatus(footer);
      return;
    }

    const nav = root.createDiv({ cls: "pzd-phone-nav", attr: { role: "group", "aria-label": "Publishing views" } });
    for (const [screen, label, icon] of [
      ["write", "Publish", "square-pen"], ["calendar", "Scheduled", "calendar-days"]
    ] as const) {
      const button = action(nav, label, icon, () => {
        if (this.screen === screen) return;
        this.screen = screen;
        this.phoneComposerOpen = false;
        if (screen === "write" && this.collection === "scheduled") this.collection = "drafts";
        this.render();
        root.querySelector<HTMLButtonElement>('.pzd-phone-nav button[aria-pressed="true"]')?.focus();
      });
      button.setAttribute("aria-pressed", String(this.screen === screen));
    }

    const body = root.createDiv("pzd-phone-home");
    if (this.screen === "calendar") {
      this.renderCalendar(body);
      return;
    }
    const card = body.createDiv("pzd-phone-new");
    const icon = card.createSpan({ cls: "pzd-phone-new-icon pzd-icon" });
    setIcon(icon, "pen-line");
    card.createEl("p", { text: "Start a social post" });
    action(card, "New post", "plus", () => this.startDraft()).addClass("pzd-primary");

    const heading = body.createDiv("pzd-phone-list-heading");
    const history = this.collection === "history";
    heading.createEl("h2", { text: history ? "Activity" : "Drafts" });
    const switchList = action(heading, history ? "Back to drafts" : "Activity", history ? "file-pen-line" : "history", () => {
      this.collection = history ? "drafts" : "history";
      this.render();
      root.querySelector<HTMLButtonElement>(".pzd-phone-list-heading button")?.focus();
    });
    switchList.setAttribute("aria-pressed", String(history));
    this.list = body.createDiv("pzd-list");
    this.renderList();
  }

  private renderDeliveryActions(parent: HTMLElement) {
    const split = parent.createDiv("pzd-publish-split");
    this.scheduleButton = action(split, "Schedule", "calendar-clock", () => void this.reviewDelivery("schedule"));
    this.scheduleButton.addClass("pzd-primary");
    const toggle = action(split, "More publishing actions", "chevron-down", () => {
      menu.hidden = !menu.hidden;
      toggle.setAttribute("aria-expanded", String(!menu.hidden));
      if (!menu.hidden) this.sendButton?.focus();
    }, true);
    this.moreDeliveryButton = toggle;
    toggle.addClass("pzd-primary");
    toggle.setAttribute("aria-expanded", "false");
    const menu = split.createDiv("pzd-publish-menu");
    menu.hidden = true;
    const dismiss = () => {
      menu.hidden = true;
      toggle.setAttribute("aria-expanded", "false");
    };
    this.sendButton = action(menu, "Send draft to Postiz", "send", () => {
      dismiss();
      void this.reviewDelivery("draft");
    });
    split.addEventListener("focusout", event => {
      if (!split.contains(event.relatedTarget as Node | null)) dismiss();
    });
    split.onkeydown = event => {
      if (event.key === "Escape" && !menu.hidden) {
        event.stopPropagation();
        dismiss();
        toggle.focus();
      }
    };
  }

  private updateAccountLabels() {
    const draft = this.entry.draft;
    const selected = this.accounts.filter(account => draft.accounts.includes(account.id));
    const provider = (account: Account) => account.identifier;
    const active = new Set(selected.map(provider));
    if (selected.length && this.accountSummary) {
      this.accountSummary.setText(active.size > 2 ? selected.length + " accounts" : Array.from(active, channelLabel).join(" + "));
    }
    const displayed = this.preview && this.channel === "shared" ? this.previewChannel : this.channel;
    if (this.byline) {
      const accounts = displayed === "shared" ? selected : selected.filter(account => provider(account) === displayed);
      this.byline.empty();
      if (accounts.length === 1) {
        this.byline.createEl("h2", { text: accounts[0].name, attr: { title: accounts[0].name } });
        this.byline.createSpan({ text: providerName(accounts[0].identifier), cls: "pzd-byline-detail" });
      } else {
        this.byline.createEl("h2", { text: displayed === "shared" ? "Shared post" : channelLabel(displayed) + " post" });
        if (accounts.length) {
          this.byline.createSpan({ cls: "pzd-byline-detail", text: [...new Set(accounts.map(account => providerName(account.identifier)))].join(" · ") });
        }
      }
    }
    for (const [channel, button] of this.channelButtons) {
      button.toggleClass("is-targeted", channel !== "shared" && active.has(channel));
    }
  }

  private renderEditor(parent: HTMLElement, phoneTools?: HTMLElement) {
    const draft = this.entry.draft;
    const locked = Boolean(draft.delivery) || this.sending;
    const displayed = this.preview && this.channel === "shared" ? this.previewChannel : this.channel;
    const card = parent.createEl("section", { cls: "pzd-editor-card", attr: { "aria-label": "Post composer" } });
    const heading = card.createDiv("pzd-editor-heading");
    const identity = heading.createDiv("pzd-identity");
    setIcon(identity.createSpan({ cls: "pzd-identity-icon" }), channelIcon(displayed));
    this.byline = identity.createDiv("pzd-byline");

    if (this.preview && this.channel === "shared") {
      const chooser = heading.createEl("select", { cls: "pzd-preview-select", attr: { "aria-label": "Preview platform" } });
      for (const value of this.versionChannels()) chooser.createEl("option", { value, text: channelLabel(value) + " preview" });
      chooser.value = displayed;
      chooser.onchange = () => {
        this.previewChannel = chooser.value;
        this.render();
        this.contentEl.querySelector<HTMLSelectElement>(".pzd-preview-select")?.focus();
      };
    } else if (draft.source) {
      const source = action(heading, "Source note", "arrow-up-right", () =>
        void this.app.workspace.openLinkText(draft.source!, this.entry.file?.path ?? "", "tab"));
      source.addClass("pzd-text-button");
    }

    const body = card.createDiv("pzd-editor-body");
    const text = effectiveText(draft, displayed);
    if (this.preview) {
      body.createDiv({ cls: "pzd-preview pzd-post-preview", text: text || (draft.images.length ? "" : "Start writing to see a preview.") });
      this.renderImages(body, draft, false, displayed);
      repliesFor(draft, displayed).filter(reply => reply.trim()).forEach(reply =>
        body.createDiv({ cls: "pzd-preview pzd-reply", text: reply }));
      return;
    }

    const editor = this.createDraftField(body, "pzd-editor", channelLabel(this.channel) + " post text",
      "What do you want to share?", text, locked);
    const input = editor.input;
    const channel = this.channel;
    input.oninput = () => {
      if (channel === "shared") draft.shared = input.value;
      else draft.variants[channel] = input.value;
      this.changed();
    };
    input.onblur = () => void this.flush().catch(error => this.setStatus(describe(error, "Could not save the draft."), true));

    if (channel !== "shared" && !locked) {
      const helper = body.createDiv("pzd-variant");
      const update = () => {
        helper.empty();
        if (draft.variants[channel] === undefined) {
          helper.setText("Using Shared copy");
        } else {
          action(helper, "Reset to Shared", "undo-2", () => {
            delete draft.variants[channel];
            input.value = draft.shared;
            editor.resize();
            this.changed();
            update();
            input.focus();
          });
        }
      };
      input.addEventListener("input", update);
      update();
    }
    this.renderImages(body, draft, !locked && !this.importing, channel);
    const replies = repliesFor(draft, channel);
    if (threadProviders.has(channel)) replies.forEach((reply, index) => {
      const row = body.createDiv("pzd-reply-row");
      const label = channelLabel(channel) + " reply " + (index + 1);
      const { input: field } = this.createDraftField(row, "pzd-reply", label, label, reply, locked);
      field.oninput = () => {
        replies[index] = field.value;
        this.changed();
      };
      if (!locked) action(row, "Remove " + label, "x", () => {
        replies.splice(index, 1);
        this.changed();
        this.render();
      }, true);
    });

    const tools = phoneTools ?? card.createDiv("pzd-actions pzd-editor-actions");
    if (!locked) {
      const threadChannel = this.channel === "shared" ? this.versionChannels().find(channel => threadProviders.has(channel)) : this.channel;
      const addReply = action(tools, "Add reply", "list-plus", () => {
        if (!threadChannel) return;
        const replies = threadChannel === "x" ? draft.replies : (draft.channelReplies[threadChannel] ??= []);
        replies.push("");
        this.channel = threadChannel;
        this.changed();
        this.render();
        const replyFields = this.contentEl.querySelectorAll<HTMLTextAreaElement>("textarea.pzd-reply");
        replyFields[replyFields.length - 1]?.focus();
      }, true);
      addReply.disabled = this.importing || !threadChannel || !threadProviders.has(threadChannel);
      this.renderAttachButton(tools, Boolean(phoneTools));
    }
    action(tools, "More draft actions", "ellipsis", event => this.openMenu(event), true);
  }

  private createDraftField(parent: HTMLElement, cls: "pzd-editor" | "pzd-reply", label: string,
    placeholder: string, value: string, locked: boolean) {
    const phone = this.isPhone();
    const wrapper = phone ? parent.createDiv("pzd-phone-field") : parent;
    const input = wrapper.createEl("textarea", { cls, attr: { "aria-label": label, placeholder } });
    input.value = value;
    input.readOnly = locked;
    // Matching the text independently of textarea intrinsic sizing keeps wrapped and trailing lines in the scroll area.
    const measure = phone ? wrapper.createDiv({ cls: "pzd-phone-field-measure", attr: { "aria-hidden": "true" } }) : undefined;
    const resize = () => measure?.setText(input.value + "\u200b");
    if (measure) {
      resize();
      input.addEventListener("input", resize);
    }
    return { input, resize };
  }

  private versionChannels() {
    const selected = this.accounts.filter(account => this.entry.draft.accounts.includes(account.id))
      .map(account => account.identifier);
    const draft = this.entry.draft;
    const channels = new Set([...selected, ...Object.keys(draft.variants), ...Object.keys(draft.channelReplies)]);
    if (draft.replies.length) channels.add("x");
    if (!selected.length && !draft.accounts.length) ["x", "linkedin"].forEach(channel => channels.add(channel));
    if (this.channel !== "shared") channels.add(this.channel);
    return ["shared", ...channels];
  }

  private renderControls(parent: HTMLElement) {
    this.renderOptionsButtons(parent.createDiv("pzd-actions pzd-controls-bar"));
    this.renderVersionTabs(parent);
    this.renderDraftStatus(parent);
  }

  private renderOptionsButtons(options: HTMLElement, iconsOnly = false) {
    const draft = this.entry.draft;
    const settings = action(options, "Post options", "sliders-horizontal", () => {
      if (!draft.delivery && !this.sending) this.openOptions();
    }, iconsOnly);
    settings.disabled = Boolean(draft.delivery) || this.sending;
    const preview = action(options, this.preview ? "Edit" : "Preview", this.preview ? "pen-line" : "eye", () => {
      this.preview = !this.preview;
      this.render();
      if (!this.preview) this.contentEl.querySelector<HTMLTextAreaElement>(".pzd-editor")?.focus();
    }, iconsOnly);
    preview.setAttribute("aria-pressed", String(this.preview));
  }

  private renderVersionTabs(parent: HTMLElement) {
    const tabs = parent.createDiv({ cls: "pzd-tabs", attr: { role: "group", "aria-label": "Post versions" } });
    for (const value of this.versionChannels()) {
      const button = action(tabs, channelLabel(value), channelIcon(value), () => {
        this.channel = value;
        this.render();
        this.channelButtons.get(value)?.focus();
      });
      this.channelButtons.set(value, button);
      button.setAttribute("aria-pressed", String(value === this.channel));
    }
  }

  private renderDraftStatus(parent: HTMLElement) {
    const footer = parent.createDiv("pzd-controls-footer");
    this.counts = footer.createDiv("pzd-counts");
    this.status = footer.createDiv({ cls: "pzd-status", attr: { role: "status" }, text: this.statusMessage() });
  }

  private renderAttachButton(parent: HTMLElement, iconsOnly = false) {
    const input = parent.createEl("input", { attr: {
      type: "file", accept: acceptedAttachments, multiple: "", "aria-label": "Import media"
    } });
    input.hidden = true;
    input.onchange = () => {
      const files = Array.from(input.files ?? []);
      input.value = "";
      if (files.length) void this.addImages(files);
    };
    const attach = action(parent, "Attach media", "paperclip", event => {
      const menu = new Menu();
      menu.addItem(item => item.setTitle(iconsOnly ? "Choose from device" : "Import from computer").setIcon("upload").onClick(() => input.click()));
      menu.addItem(item => item.setTitle("Choose from vault").setIcon("image").onClick(() =>
        new VaultMediaPicker(this.app, file => void this.addVaultImage(file)).open()));
      menu.addItem(item => item.setTitle("Choose from Postiz media").setIcon("library").onClick(() => this.openMediaLibrary()));
      menu.showAtMouseEvent(event);
    }, iconsOnly);
    attach.disabled = this.importing || this.entry.draft.images.length >= maxAttachments;
  }

  private openMediaLibrary() {
    const entry = this.entry;
    try {
      const client = this.plugin.client();
      new MediaLibrary(this.app, client, media => {
        if (this.entry !== entry || entry.draft.delivery || this.sending || this.importing) return;
        if (entry.draft.images.length >= maxAttachments) return;
        const path = "postiz:" + media.id;
        if (entry.draft.images.some(image => image.path === path)) return;
        entry.draft.images.push({ path, name: media.name, library: { id: media.id, path: media.path, endpoint: client.endpoint } });
        this.changed();
        this.render();
      }).open();
    } catch (error) { new Notice(describe(error, "Connect Postiz to use its media library.")); }
  }

  private async addImages(files: File[]) {
    if (this.sending || this.importing || this.entry.draft.delivery) return;
    const draft = this.entry.draft;
    if (draft.images.length + files.length > maxAttachments) {
      new Notice("Choose up to " + maxAttachments + " attachments for a draft.");
      return;
    }
    this.importing = true;
    this.updateCounts();
    try {
      for (const file of files) {
        try {
          draft.images.push(await importAttachment(this.app, this.store, file));
          this.changed();
          await this.flush();
        } catch (error) {
          new Notice(describe(error, "Could not import " + file.name + "."), 8000);
        }
      }
    } finally {
      this.importing = false;
      this.render();
    }
  }

  private async addVaultImage(file: TFile) {
    const draft = this.entry.draft;
    if (this.sending || this.importing || draft.delivery || draft.images.some(image => image.path === file.path)) return;
    if (draft.images.length >= maxAttachments) { new Notice("Choose up to " + maxAttachments + " attachments for a draft."); return; }
    try {
      validateMedia(file.name, file.stat.size);
      draft.images.push({ path: file.path, name: file.name });
      this.changed();
      this.render();
      await this.flush();
    } catch (error) {
      this.setStatus(describe(error, "Could not attach the image."), true);
    }
  }

  private renderImages(parent: HTMLElement, draft: Draft, editable: boolean, channel = "shared") {
    const included = new Set(attachmentsFor(draft, channel).map(item => item.path));
    const attachments = editable ? draft.images : draft.images.filter(item => included.has(item.path));
    if (!attachments.length) return;
    const grid = parent.createDiv("pzd-images");
    attachments.forEach(attachment => {
      const file = this.app.vault.getFileByPath(attachment.path);
      const tile = grid.createEl("figure", { cls: "pzd-image-tile" });
      if (attachment.library) {
        const badge = tile.createDiv("pzd-library-media");
        setIcon(badge.createSpan({ cls: "pzd-icon" }), "library");
        badge.createSpan({ text: "Postiz media" });
      } else if (file) {
        const src = this.app.vault.getResourcePath(file);
        const media = attachmentMime(attachment.name)?.startsWith("video/")
          ? tile.createEl("video", { attr: { src, controls: "", preload: "metadata", "aria-label": attachment.name } })
          : tile.createEl("img", { attr: { src, alt: attachment.name, loading: "lazy" } });
        media.onerror = () => tile.addClass("is-missing");
      } else {
        tile.addClass("is-missing");
        tile.createSpan({ text: "Image missing", cls: "pzd-image-missing" });
      }
      tile.createEl("figcaption", { text: attachment.name, attr: { title: attachment.name } });
      if (!editable) return;
      if (channel === "shared") {
        action(tile, "Remove attachment " + attachment.name, "x", () => {
          draft.images = draft.images.filter(item => item.path !== attachment.path);
          for (const [key, paths] of Object.entries(draft.mediaSelections)) {
            draft.mediaSelections[key] = paths.filter(path => path !== attachment.path);
          }
          this.changed();
          this.render();
        }, true);
      } else {
        const toggle = tile.createEl("label", { cls: "pzd-media-toggle" });
        const checkbox = toggle.createEl("input", { attr: { type: "checkbox",
          "aria-label": "Include " + attachment.name + " on " + channelLabel(channel) } });
        checkbox.checked = included.has(attachment.path);
        toggle.createSpan({ text: "Use on " + channelLabel(channel) });
        checkbox.onchange = () => {
          if (checkbox.checked) included.add(attachment.path);
          else included.delete(attachment.path);
          draft.mediaSelections[channel] = [...included];
          this.changed();
        };
      }
    });
  }

  private openMenu(event: MouseEvent) {
    const draft = this.entry.draft;
    const menu = new Menu();
    if (this.entry.file) {
      const file = this.entry.file;
      menu.addItem(item => item.setTitle("Open Markdown note").setIcon("file-text")
        .onClick(() => void this.app.workspace.getLeaf("tab").openFile(file)));
      menu.addItem(item => item.setTitle("Duplicate draft").setIcon("copy")
        .setDisabled(this.sending).onClick(async () => {
          const clone = structuredClone(draft);
          clone.id = newDraft().id;
          clone.delivery = undefined;
          if (await this.switchTo({ draft: clone })) {
            this.changed();
            await this.flush().catch(error => this.setStatus(describe(error, "Could not save the copy."), true));
          }
        }));
    }
    if (draft.delivery && draft.delivery.phase !== "sent" && !this.sending) {
      menu.addItem(item => item.setTitle("Mark as safe to retry…").setIcon("rotate-ccw").onClick(() => {
        const modal = new Modal(this.app);
        modal.setTitle("Check Postiz before retrying");
        modal.contentEl.createEl("p", { text: "Confirm that no drafts were created for any of the selected accounts. The next send will create new drafts." });
        action(modal.contentEl, "I checked Postiz", "check", () => {
          draft.delivery = undefined;
          this.changed();
          this.render();
          modal.close();
          void this.flush().catch(error => this.setStatus(describe(error, "Could not save the draft."), true));
        });
        modal.open();
      }));
    }
    if (!this.entry.file && !draft.delivery) menu.addItem(item => item.setTitle("Draft actions appear after autosave").setDisabled(true));
    menu.showAtMouseEvent(event);
  }

  private updateCounts() {
    const draft = this.entry.draft;
    const selected = this.preview && this.channel === "shared" ? this.previewChannel : this.channel;
    const providers = selected === "shared" ? this.versionChannels().filter(channel => channel !== "shared") : [selected];
    const lengths: Array<[string, number, number | undefined]> = providers.map(channel => [
      channelLabel(channel), countText(effectiveText(draft, channel), channel), this.characterLimit(channel)
    ]);
    if (selected !== "shared") repliesFor(draft, selected).forEach((text, index) =>
      lengths.push(["Reply " + (index + 1), countText(text, selected), this.characterLimit(selected)]));
    if (this.counts) {
      this.counts.empty();
      for (const [name, length, limit] of lengths) {
        this.counts.createSpan({ cls: limit !== undefined && length > limit ? "is-over" : "",
          text: name + " " + length + (limit !== undefined ? "/" + limit : "") });
      }
    }
    const disabled = this.sending || this.importing || Boolean(draft.delivery) || !hasContent(draft);
    if (this.sendButton) this.sendButton.disabled = disabled;
    if (this.scheduleButton) this.scheduleButton.disabled = disabled;
    if (this.moreDeliveryButton) this.moreDeliveryButton.disabled = disabled;
  }

  private characterLimit(channel: string) {
    const limits = this.accounts.filter(account => account.identifier === channel && this.entry.draft.accounts.includes(account.id))
      .flatMap(account => this.capabilityCache.get(account.id)?.maxLength ?? []);
    return limits.length ? Math.min(...limits) : standardLengths.get(channel);
  }

  private renderSidebar(parent: HTMLElement) {
    const sidebar = parent.createEl("aside", { cls: "pzd-sidebar", attr: { "aria-label": "Drafts sidebar" } });
    const tabs = sidebar.createDiv({ cls: "pzd-collection-tabs", attr: { role: "group", "aria-label": "Publishing lists" } });
    const icons = { drafts: "file-pen-line", scheduled: "clock", history: "archive" };
    for (const [collection, label] of Object.entries(collections) as [Collection, string][]) {
      const button = action(tabs, label, icons[collection], () => {
        if (this.collection === collection) return;
        this.collection = collection;
        this.render();
        this.contentEl.querySelector<HTMLButtonElement>('.pzd-collection-tabs button[aria-pressed="true"]')?.focus();
      });
      button.setAttribute("aria-pressed", String(collection === this.collection));
    }
    if (this.collection === "drafts") {
      const header = sidebar.createDiv("pzd-sidebar-header");
      const search = header.createDiv("pzd-search-wrap");
      setIcon(search.createSpan({ cls: "pzd-icon" }), "search");
      const field = search.createEl("input", { cls: "pzd-search", attr: {
        type: "search", placeholder: "Find a draft", "aria-label": "Search drafts"
      } });
      field.value = this.query;
      field.oninput = () => { this.query = field.value; this.renderList(); };
      action(header, "Sort drafts", "arrow-down-up", event => {
        const menu = new Menu();
        for (const oldest of [false, true]) {
          menu.addItem(item => item.setTitle(oldest ? "Oldest edited first" : "Last edited first")
            .setChecked(oldest === this.sortOldestFirst).onClick(() => {
              this.sortOldestFirst = oldest;
              this.renderList();
            }));
        }
        menu.showAtMouseEvent(event);
      }, true);
      action(header, "Start a new draft", "plus", () => void this.startDraft(), true);
    } else {
      const header = sidebar.createDiv("pzd-sidebar-header pzd-collection-description");
      header.createSpan({ text: this.screen === "calendar" ? "Calendar week" :
        this.collection === "scheduled" ? "Next 90 days" : "Last 30 days" });
      action(header, "Refresh Postiz list", "refresh-cw", () => void this.refreshRemotePosts(true), true);
    }
    this.list = sidebar.createDiv("pzd-list");
    this.renderList();
  }

  private allEntries() {
    const current = this.entry;
    const entries = this.entries.filter(entry => entry.draft.id !== current.draft.id);
    if (current.file || hasContent(current.draft)) entries.unshift(current);
    return entries;
  }

  private scheduledEntries() {
    return this.allEntries()
      .flatMap(entry => {
        const delivery = entry.draft.delivery;
        const date = Date.parse(delivery?.scheduledFor ?? "");
        return delivery?.phase === "sent" && Number.isFinite(date) ? [{ entry, date }] : [];
      })
      .sort((a, b) => a.date - b.date);
  }

  private renderList() {
    if (!this.list || this.closed) return;
    const list = this.list;
    list.empty();
    if (this.collection === "scheduled") {
      const posts = this.remote?.posts?.filter(isQueued);
      if (posts) {
        if (!posts.length) this.renderEmpty(list, "calendar-clock", "Nothing scheduled in this period");
        else posts.sort((a, b) => Date.parse(a.publishDate) - Date.parse(b.publishDate))
          .forEach(post => this.renderRemotePost(list, post));
      } else {
        this.renderRemoteMessage(list);
        this.scheduledEntries().forEach(({ entry, date }) => this.renderDraftRow(list, entry, formatSchedule(new Date(date).toISOString())));
      }
      return;
    }

    const entries = this.allEntries();
    const byEdit = (a: OpenDraft, b: OpenDraft) => (b.file?.stat.mtime ?? Date.now()) - (a.file?.stat.mtime ?? Date.now());
    if (this.collection === "history") {
      const posts = this.remote?.posts?.filter(isHistory);
      if (posts?.length) posts.sort((a, b) => Date.parse(b.publishDate) - Date.parse(a.publishDate))
        .forEach(post => this.renderRemotePost(list, post));
      if (!posts) this.renderRemoteMessage(list);
      const handedOff = entries.filter(({ draft }) => draft.delivery?.phase === "sent" && !draft.delivery.scheduledFor);
      if (handedOff.length) {
        const section = list.createDiv("pzd-group");
        section.createEl("h3", { text: "Handed off as drafts" });
        handedOff.sort(byEdit).forEach(entry => this.renderDraftRow(section, entry, "Saved as a Postiz draft"));
      } else if (posts && !posts.length) {
        this.renderEmpty(list, "archive", "No recent publishing activity");
      }
      return;
    }

    const query = this.query.trim().toLocaleLowerCase();
    const visible = entries.filter(({ draft }) => draft.delivery?.phase !== "sent" &&
      [...allDraftText(draft), ...draft.images.map(image => image.name)]
        .some(text => text.toLocaleLowerCase().includes(query)));
    if (!visible.length) {
      this.renderEmpty(list, query ? "search" : "file-pen-line", query ? "No matching drafts" : "No drafts yet",
        query ? undefined : "Start writing and your draft saves here automatically.");
      return;
    }
    visible.sort((a, b) => this.sortOldestFirst ? byEdit(b, a) : byEdit(a, b));
    for (const [name, items] of [
      ["Pinned", visible.filter(({ draft }) => draft.pinned)],
      ["Ready", visible.filter(({ draft }) => !draft.pinned && draft.stage === "ready")],
      ["Ideas", visible.filter(({ draft }) => !draft.pinned && draft.stage === "idea")]
    ] as const) {
      if (!items.length) continue;
      const section = list.createDiv("pzd-group");
      section.createEl("h3", { text: name });
      for (const entry of items) this.renderDraftRow(section, entry);
    }
  }

  private renderEmpty(parent: HTMLElement, icon: string, title: string, detail?: string) {
    const empty = parent.createDiv("pzd-empty");
    setIcon(empty.createSpan({ cls: "pzd-empty-icon" }), icon);
    empty.createEl("strong", { text: title });
    if (detail) empty.createEl("p", { text: detail });
  }

  private renderDraftRow(parent: HTMLElement, entry: OpenDraft, detail?: string) {
    const draft = entry.draft;
    const active = entry === this.entry && this.screen === "write" && (!this.isPhone() || this.phoneComposerOpen);
    const row = parent.createDiv("pzd-row");
    const title = draftTitle(draft);
    const button = row.createEl("button", { cls: "pzd-draft", attr: { type: "button", title } });
    button.setAttribute("aria-pressed", String(active));
    button.createSpan({ text: title, cls: "pzd-draft-title" });
    const meta = button.createSpan({ cls: "pzd-draft-meta" });
    const caption = detail ?? (draft.delivery ? "Check delivery in Postiz" : entry.file && formatDay(new Date(entry.file.stat.mtime)));
    if (caption) meta.createSpan({ text: caption });
    if (draft.images.length) {
      const images = meta.createSpan({ cls: "pzd-draft-images", attr: { "aria-label": draft.images.length + " images" } });
      setIcon(images.createSpan({ cls: "pzd-icon" }), "image");
      images.createSpan({ text: String(draft.images.length) });
    }
    if (!meta.childElementCount) meta.remove();
    button.onclick = () => { if (!active) void this.switchTo(entry); };
    if (draft.delivery) return;
    action(row, "Organize " + title, "ellipsis", event => {
      const menu = new Menu();
      const update = async (change: (selected: Draft) => void) => {
        if (entry !== this.entry && !await this.switchTo(entry, this.collection, !this.isPhone())) return;
        change(draft);
        this.changed();
        await this.flush().catch(error => this.setStatus(describe(error, "Could not save the draft."), true));
      };
      menu.addItem(item => item.setTitle(draft.pinned ? "Unpin" : "Pin to top").setIcon("pin")
        .onClick(() => void update(value => { value.pinned = !value.pinned; })));
      menu.addItem(item => item.setTitle(draft.stage === "idea" ? "Move to Ready" : "Move to Ideas")
        .setIcon("folder").onClick(() => void update(value => { value.stage = value.stage === "idea" ? "ready" : "idea"; })));
      menu.showAtMouseEvent(event);
    }, true);
  }

  private renderCalendar(parent: HTMLElement) {
    const calendar = parent.createEl("section", { cls: "pzd-calendar", attr: { "aria-label": "Publishing calendar" } });
    const heading = calendar.createDiv("pzd-calendar-header");
    const labels = heading.createDiv();
    if (!this.isPhone()) labels.createEl("h2", { text: "Calendar" });
    const nav = heading.createDiv("pzd-actions");
    const change = (week: Date, button: HTMLButtonElement) => {
      this.calendarWeek = week;
      void this.refreshRemotePosts();
      this.renderAgenda();
      button.focus();
    };
    const previous = action(nav, "Previous week", "chevron-left", () => change(plusDays(this.calendarWeek, -7), previous), true);
    const today = action(nav, "Today", "calendar-days", () => change(weekStart(), today));
    const next = action(nav, "Next week", "chevron-right", () => change(plusDays(this.calendarWeek, 7), next), true);
    action(nav, "Refresh calendar from Postiz", "refresh-cw", () => void this.refreshRemotePosts(true), true);
    this.agenda = calendar.createDiv("pzd-agenda");
    this.renderAgenda();
  }

  private async refreshRemotePosts(force = false) {
    if (this.closed || (!this.agenda && (!this.list || this.collection === "drafts"))) return;
    if (!this.plugin.preferences.secretName) { this.renderList(); this.renderAgenda(); return; }
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const start = this.screen === "calendar" ? this.calendarWeek : plusDays(today, -30);
    const end = this.screen === "calendar" ? plusDays(start, 7) : plusDays(today, 91);
    const key = JSON.stringify([this.plugin.preferences.apiUrl, this.plugin.preferences.secretName, start, end]);
    const previous = this.remote?.key === key ? this.remote : undefined;
    if (previous?.loading || (!force && previous?.updated && Date.now() - previous.updated < 30_000)) return;
    const request = { key, loading: true, posts: previous?.posts };
    this.remote = request;
    this.renderList();
    this.renderAgenda();
    try {
      const posts = await this.plugin.client().listPosts(start, end);
      if (this.remote !== request || this.closed) return;
      this.remote = { key, loading: false, posts, updated: Date.now() };
    } catch (error) {
      if (this.remote !== request || this.closed) return;
      this.remote = { key, loading: false, posts: previous?.posts, error: describe(error, "Could not load Postiz posts."), updated: Date.now() };
    }
    this.renderList();
    this.renderAgenda();
  }

  private renderRemoteMessage(parent: HTMLElement) {
    if (this.remote?.loading && !this.remote.posts) {
      parent.createDiv({ cls: "pzd-feed-status", text: "Loading from Postiz…", attr: { role: "status" } });
    } else if (this.remote?.error) {
      parent.createDiv({ cls: "pzd-feed-status pzd-warning", text: this.remote.error, attr: { role: "status" } });
    } else if (!this.plugin.preferences.secretName) {
      parent.createDiv({ cls: "pzd-feed-status", text: "Connect Postiz in plugin settings to see the workspace schedule." });
    }
  }

  private renderRemotePost(parent: HTMLElement, post: RemotePost, dateDetail?: string) {
    const row = parent.createDiv("pzd-row");
    const button = row.createEl("button", { cls: "pzd-draft pzd-remote-post", attr: { type: "button", "data-state": post.state } });
    button.createSpan({ text: postTitle(post), cls: "pzd-draft-title" });
    const meta = button.createSpan("pzd-draft-meta");
    meta.createSpan({ text: dateDetail ?? formatSchedule(post.publishDate) });
    meta.createSpan({ text: providerName(post.integration.providerIdentifier ?? "") || post.integration.name });
    if (isHistory(post)) meta.createSpan({ text: postStatus(post) });
    button.onclick = () => {
      const draft = this.allEntries().find(entry => entry.draft.delivery?.posts?.some(receipt => receipt.postId === post.id));
      const modal = new Modal(this.app);
      modal.modalEl.addClass("pzd-modal");
      modal.setTitle(postStatus(post));
      modal.contentEl.createEl("p", { text: post.integration.name + " · " + formatSchedule(post.publishDate) });
      modal.contentEl.createEl("p", { cls: "pzd-preview", text: postTitle(post) });
      if (draft) action(modal.contentEl, "Open vault draft", "file-text", () => { modal.close(); void this.switchTo(draft); });
      if (isQueued(post)) action(modal.contentEl, "Move to draft", "undo-2", () => {
        modal.close();
        this.confirmUnschedule(post, draft);
      });
      try {
        if (!post.releaseURL) { modal.open(); return; }
        const url = new URL(post.releaseURL);
        if (["https:", "http:"].includes(url.protocol)) modal.contentEl.createEl("a", {
          text: "Open published post", attr: { href: url.href, target: "_blank", rel: "noopener noreferrer" }
        });
      } catch { /* Older integrations may not return a URL. */ }
      modal.open();
    };
  }

  private confirmUnschedule(post: RemotePost, entry?: OpenDraft) {
    const modal = new Modal(this.app);
    modal.setTitle("Move scheduled post to draft?");
    modal.contentEl.createEl("p", { text: post.integration.name + " · " + formatSchedule(post.publishDate) });
    modal.contentEl.createEl("p", { text: "Postiz will stop the scheduled publication for this account and keep its content as a draft." });
    const status = modal.contentEl.createEl("p", { attr: { role: "status" } });
    const confirm = action(modal.contentEl, "Move to draft in Postiz", "undo-2", async () => {
      confirm.disabled = true;
      try {
        await this.plugin.client().moveToDraft(post.id);
        const keepAgenda = this.isPhone() && this.screen === "calendar";
        if (entry?.draft.delivery?.posts?.length === 1 && await this.switchTo(entry, "history", !keepAgenda)) {
          delete entry.draft.delivery.scheduledFor;
          this.changed();
          await this.flush();
          if (keepAgenda) this.screen = "calendar";
          this.render();
        }
        void this.refreshRemotePosts(true);
        modal.close();
        new Notice("Postiz moved the post to draft.");
      } catch (error) {
        status.setText(describe(error, "Could not confirm the change in Postiz."));
        void this.refreshRemotePosts(true);
        confirm.disabled = false;
      }
    });
    modal.open();
  }

  private renderAgenda() {
    if (!this.agenda || this.closed) return;
    const agenda = this.agenda;
    agenda.empty();
    const labels = agenda.createDiv("pzd-agenda-heading");
    labels.createSpan({ text: formatDay(this.calendarWeek) + " – " + formatDay(plusDays(this.calendarWeek, 6)) });
    labels.createSpan({ text: Intl.DateTimeFormat().resolvedOptions().timeZone });
    this.renderRemoteMessage(agenda);
    const end = plusDays(this.calendarWeek, 7);
    const remote = this.remote?.posts;
    const local = remote ? [] : this.scheduledEntries();
    const phone = this.isPhone();
    const week = remote ? visiblePosts(remote, this.calendarWeek, end).filter(post => !phone || isQueued(post)) : [];
    const grid = agenda.createDiv("pzd-week-grid");
    for (let offset = 0; offset < 7; offset++) {
      const day = plusDays(this.calendarWeek, offset);
      const tomorrow = plusDays(day, 1);
      const inDay = (date: number) => date >= +day && date < +tomorrow;
      const posts = week.filter(post => inDay(Date.parse(post.publishDate)));
      const drafts = local.filter(({ date }) => inDay(date));
      if (phone && +tomorrow <= Date.now() && !posts.length && !drafts.length) continue;
      const group = grid.createEl("section", { cls: "pzd-agenda-day" });
      const heading = group.createDiv("pzd-day-heading");
      heading.createEl("h3", { text: phone ? day.toLocaleDateString(undefined, {
        weekday: "long", month: "short", day: "numeric"
      }) : formatDay(day) });
      const date = new Date(day);
      date.setHours(9, 0, 0, 0);
      if (+date <= Date.now()) {
        date.setTime(Date.now());
        date.setMinutes(date.getMinutes() + 30, 0, 0);
      }
      const suggested = date < tomorrow ? date : undefined;
      const plan = () => this.startDraft("", undefined, suggested);
      if (!phone && +tomorrow > Date.now()) action(heading, "New draft for " + formatDay(day), "plus", plan, true);
      for (const post of posts) this.renderRemotePost(group, post, this.localTime(Date.parse(post.publishDate)));
      for (const { entry, date } of drafts) this.renderDraftRow(group, entry, this.localTime(date));
      if (phone && suggested) {
        const slot = action(group, "Plan post", "plus", plan);
        slot.classList.add("pzd-phone-slot");
        slot.setAttribute("aria-label", "Plan post for " + formatDay(day) + " at " + this.localTime(+date));
        slot.prepend(slot.createSpan({ cls: "pzd-phone-slot-time", text: this.localTime(+date) }));
      }
    }
    if (phone && !grid.childElementCount) this.renderEmpty(grid, "calendar-days", "Nothing scheduled this week");
  }

  private localTime(time: number) {
    return new Date(time).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  }

  private async loadAccounts() {
    const modal = new Modal(this.app);
    const content = modal.contentEl;
    const entry = this.entry;
    modal.setTitle("Postiz accounts");
    modal.modalEl.addClass("pzd-modal");
    const status = content.createEl("p", { text: "Loading connected accounts…", attr: { role: "status" } });
    modal.open();
    try {
      const accounts = await this.plugin.client().accounts();
      this.accounts = accounts;
      this.updateAccountLabels();
      status.setText(accounts.length ? "Choose the accounts for this draft." : "Connect a social account in Postiz.");
      const selected = new Set(entry.draft.accounts);
      for (const account of accounts) {
        const label = content.createEl("label", { cls: "pzd-account" });
        const input = label.createEl("input", { attr: { type: "checkbox" } });
        input.checked = selected.has(account.id);
        input.disabled = Boolean(entry.draft.delivery);
        input.onchange = () => { if (input.checked) selected.add(account.id); else selected.delete(account.id); };
        label.createSpan({ text: accountLabel(account) });
      }
      if (!entry.draft.delivery) action(content, "Apply accounts", "check", () => {
        entry.draft.accounts = accounts.filter(account => selected.has(account.id)).map(account => account.id);
        this.changed();
        this.render();
        modal.close();
      });
    } catch (error) {
      status.setText(describe(error, "Could not load Postiz accounts."));
    }
  }

  private openOptions() {
    const draft = this.entry.draft;
    const modal = new Modal(this.app);
    modal.setTitle("Post options");
    modal.modalEl.addClass("pzd-modal", "pzd-options-modal");
    const audience = modal.contentEl.createEl("label", { cls: "pzd-account", text: "Who can reply on X" });
    const select = audience.createEl("select");
    for (const [value, label] of Object.entries(replyAudiences)) select.createEl("option", { value, text: label });
    select.value = draft.replyAudience;
    const links = modal.contentEl.createEl("label", { cls: "pzd-account" });
    const shorten = links.createEl("input", { attr: { type: "checkbox" } });
    links.createSpan({ text: "Shorten links with Postiz" });
    shorten.checked = draft.shortLinks;
    if (draft.accounts.length) {
      action(modal.contentEl, "Channel settings", "sliders-horizontal", () => {
        modal.close();
        void this.openChannelSettings();
      });
    }
    action(modal.contentEl, "Save options", "check", () => {
      draft.replyAudience = select.value as ReplyAudience;
      draft.shortLinks = shorten.checked;
      this.changed();
      modal.close();
    });
    modal.open();
  }

  private async openChannelSettings() {
    const entry = this.entry;
    try {
      const client = this.plugin.client();
      const accounts = (await client.accounts()).filter(account => entry.draft.accounts.includes(account.id));
      if (entry !== this.entry || entry.draft.delivery) return;
      if (!accounts.length) { new Notice("Choose a connected Postiz account first."); return; }
      new ChannelSettingsModal(this.app, client, entry.draft, accounts, settings => {
        if (this.entry === entry && !entry.draft.delivery) {
          entry.draft.channelSettings = settings;
          this.changed();
        }
      }).open();
    } catch (error) { new Notice(describe(error, "Could not load channel settings.")); }
  }

  private async loadCapabilities(accounts: Account[], client: ReturnType<PostizDrafts["client"]>) {
    const entries = await Promise.all(accounts.map(async account => {
      try { return [account.id, await client.integrationSettings(account.id)] as const; }
      catch (error) {
        if (error instanceof PostizHttpError && [404, 405].includes(error.status)) return undefined;
        throw error;
      }
    }));
    this.capabilityCache = new Map(entries.filter(entry => entry !== undefined));
    this.updateCounts();
  }

  private async reviewDelivery(mode: DeliveryMode) {
    const entry = this.entry;
    const draft = entry.draft;
    if (draft.delivery || this.sending || this.importing) return;
    if (!draft.accounts.length) { await this.loadAccounts(); return; }
    const schedule = mode === "schedule";
    const modal = new Modal(this.app);
    const content = modal.contentEl;
    modal.setTitle(schedule ? "Schedule post" : "Review Postiz draft");
    modal.modalEl.addClass("pzd-modal");
    const status = content.createEl("p", { text: "Checking your selected accounts…", attr: { role: "status" } });
    modal.open();
    try {
      const client = this.plugin.client();
      const accounts = (await client.accounts()).filter(account => draft.accounts.includes(account.id));
      if (schedule) await this.loadCapabilities(accounts, client);
      const payload = createPayload(draft, accounts, undefined, this.capabilityCache, schedule);
      const selectedPaths = new Set(accounts.flatMap(account => attachmentsFor(draft, account.identifier).map(image => image.path)));
      for (const image of draft.images.filter(item => selectedPaths.has(item.path))) {
        if (image.library) {
          if (image.library.endpoint !== client.endpoint) throw Error("Attach library media from the configured Postiz instance.");
          continue;
        }
        const file = this.app.vault.getFileByPath(image.path);
        if (!file) throw Error("Image missing from the vault: " + image.name);
        validateMedia(image.name, file.stat.size);
      }
      const revision = this.revision;
      status.setText(schedule ? "Choose when Postiz should publish this post." : "These posts will be saved as unscheduled drafts in Postiz.");
      let dateInput: HTMLInputElement | undefined;
      let when: HTMLElement | undefined;
      if (schedule) {
        const label = content.createEl("label", { cls: "pzd-schedule-field" });
        label.createSpan({ text: "Date and time" });
        dateInput = label.createEl("input", { attr: { type: "datetime-local", required: "" } });
        when = content.createDiv({ cls: "pzd-schedule-time", attr: { role: "status" },
          text: Intl.DateTimeFormat().resolvedOptions().timeZone });
      }
      payload.posts.forEach((post, index) => {
        content.createEl("h3", { text: accountLabel(accounts[index]) });
        this.renderImages(content, draft, false, accounts[index].identifier);
        post.value.forEach(part => {
          if (part.content.trim()) content.createDiv({ cls: "pzd-preview", text: part.content });
        });
      });
      const oversized = payload.posts.some((post, index) => {
        const channel = accounts[index].identifier;
        const limit = this.capabilityCache.get(accounts[index].id)?.maxLength ?? standardLengths.get(channel);
        return limit !== undefined && post.value.some(part => countText(part.content, channel) > limit);
      });
      if (oversized) content.createEl("p", { cls: "pzd-warning", text: "One or more posts exceed the standard platform character limit." });
      const confirm = action(content, schedule ? "Schedule in Postiz" : "Save as Postiz draft", schedule ? "calendar-check" : "send", async () => {
        if (entry !== this.entry || draft.delivery || this.sending || this.importing) return;
        if (revision !== this.revision) { status.setText("This draft changed. Reopen the review before sending."); return; }
        let request = payload;
        if (dateInput) {
          try {
            request = { ...payload, type: "schedule", date: scheduleDate(dateInput.value).toISOString() };
          } catch (error) {
            status.setText(describe(error, "Choose an available time."));
            return;
          }
        }
        confirm.disabled = true;
        if (dateInput) dateInput.disabled = true;
        await this.send(request, client, modal, status);
      });
      confirm.addClass("pzd-primary");
      if (dateInput && when) {
        const input = dateInput;
        const summary = when;
        confirm.disabled = true;
        input.oninput = () => {
          try {
            summary.setText("Postiz will publish at " + formatSchedule(scheduleDate(input.value).toISOString()));
            summary.removeClass("pzd-warning");
            confirm.disabled = false;
          } catch (error) {
            summary.setText(describe(error, "Choose an available time."));
            summary.addClass("pzd-warning");
            confirm.disabled = true;
          }
        };
        const planned = draft.plannedFor ? new Date(draft.plannedFor) : undefined;
        if (planned && +planned > Date.now()) {
          input.value = localMinute(planned);
          input.dispatchEvent(new Event("input"));
        }
        if (accounts.length === 1) {
          const find = action(content, "Use next Postiz slot", "clock", async () => {
            find.disabled = true;
            try {
              input.value = localMinute(await client.nextSlot(accounts[0].id));
              input.dispatchEvent(new Event("input"));
            } catch (error) {
              summary.setText(describe(error, "Could not load the next slot."));
            } finally { find.disabled = false; }
          });
        }
      }
    } catch (error) {
      status.setText(describe(error, "Could not prepare the post."));
    }
  }

  private async uploadedImages(client: ReturnType<PostizDrafts["client"]>, payload: PostPayload, status: HTMLElement) {
    const draft = this.entry.draft;
    const destinations = payload.posts.map(post => post.integration.id).sort();
    const scope = JSON.stringify([client.endpoint, destinations]);
    const uploaded = new Map<string, UploadedMedia>();
    const paths = new Set(payload.posts.flatMap(post => attachmentsFor(draft, post.settings.__type).map(image => image.path)));
    const attachments = draft.images.filter(image => paths.has(image.path));
    for (const [index, image] of attachments.entries()) {
      if (image.library) {
        if (image.library.endpoint !== client.endpoint) throw Error("Attach library media from the configured Postiz instance.");
        await client.checkMedia(image.library.id);
        uploaded.set(image.path, { id: image.library.id, path: image.library.path });
        continue;
      }
      const file = this.app.vault.getFileByPath(image.path);
      if (!file) throw Error("Image missing from the vault: " + image.name);
      validateMedia(image.name, file.stat.size);
      const bytes = await this.app.vault.readBinary(file);
      const digest = crypto.subtle ? new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)) : undefined;
      const hash = digest ? Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("") : "";
      let receipt = image.upload;
      if (!hash || receipt?.scope !== scope || receipt.hash !== hash) {
        status.setText("Uploading image " + (index + 1) + " of " + attachments.length + "…");
        receipt = { ...await client.uploadMedia(image.name, bytes), scope, hash };
        image.upload = receipt;
        this.changed();
        await this.flush();
      }
      uploaded.set(image.path, { id: receipt.id, path: receipt.path });
    }
    return uploaded;
  }

  private async send(payload: PostPayload, client: ReturnType<PostizDrafts["client"]>, modal: Modal, status: HTMLElement) {
    const draft = this.entry.draft;
    const scheduledFor = payload.type === "schedule" ? payload.date : undefined;
    this.sending = true;
    this.render();
    status.setText("Saving your draft to the vault…");
    const pending = { phase: "pending" as const, at: new Date().toISOString(),
      accounts: payload.posts.map(post => post.integration.id), scheduledFor };
    let attempted = false;
    let message: string;
    try {
      await this.flush();
      if (scheduledFor) requireFuture(new Date(scheduledFor));
      const images = await this.uploadedImages(client, payload, status);
      attachUploadedMedia(payload, draft, images);

      draft.delivery = pending;
      this.changed();
      await this.flush();
      if (scheduledFor) requireFuture(new Date(scheduledFor));
      status.setText(scheduledFor ? "Scheduling in Postiz…" : "Sending draft to Postiz…");
      attempted = true;
      const posts = await client.createPost(payload);
      draft.delivery = { ...pending, phase: "sent", posts };
      message = scheduledFor ? "Scheduled in Postiz for " + formatSchedule(scheduledFor) + "." : "Saved to Postiz as a draft.";
    } catch (error) {
      const detail = describe(error, "Could not complete the Postiz request.");
      if (attempted && !(error instanceof RejectedPost)) {
        draft.delivery = { ...pending, phase: "uncertain" };
        message = detail + " Delivery unconfirmed. Check Postiz before retrying.";
      } else {
        draft.delivery = undefined;
        message = detail;
      }
    }
    this.changed();
    try {
      await this.flush();
      if (draft.delivery?.phase === "sent") {
        this.collection = scheduledFor ? "scheduled" : "history";
        if (scheduledFor) this.calendarWeek = weekStart(new Date(scheduledFor));
        if (this.isPhone()) {
          this.phoneComposerOpen = false;
          this.screen = scheduledFor ? "calendar" : "write";
          this.app.workspace.requestSaveLayout();
        }
        this.remote = undefined;
        modal.close();
        new Notice(message);
      } else status.setText(message);
    } catch {
      status.setText(message + " The delivery record could not be saved to the vault.");
      new Notice("The Postiz delivery record could not be saved to the vault.", 8000);
    } finally {
      this.sending = false;
      this.render();
    }
  }
}

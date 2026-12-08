import { Modal, Setting, type App } from "obsidian";
import type { PostizClient, LibraryMedia } from "./postiz";

export class MediaLibrary extends Modal {
  private sequence = 0;

  constructor(app: App, private readonly client: PostizClient, private readonly select: (media: LibraryMedia) => void) {
    super(app);
    this.setTitle("Postiz media");
    this.modalEl.addClass("pzd-modal");
  }

  onOpen() {
    const search = this.contentEl.createEl("input", { attr: {
      type: "search", placeholder: "Search Postiz media", "aria-label": "Search Postiz media"
    } });
    const list = this.contentEl.createDiv();
    const show = async (page: number) => {
      const sequence = ++this.sequence;
      list.empty();
      list.createEl("p", { text: "Loading media…" });
      try {
        const result = await this.client.listMedia(page, search.value.trim());
        if (this.sequence !== sequence) return;
        list.empty();
        if (!result.items.length) list.createEl("p", { text: "No matching media." });
        for (const media of result.items) {
          new Setting(list).setName(media.name).addButton(button => button.setButtonText("Attach").onClick(() => {
            this.select(media);
            this.close();
          }));
        }
        if (result.pages > 1) {
          new Setting(list).setName("Page " + page + " of " + result.pages)
            .addButton(button => button.setButtonText("Previous").setDisabled(page <= 1).onClick(() => void show(page - 1)))
            .addButton(button => button.setButtonText("Next").setDisabled(page >= result.pages).onClick(() => void show(page + 1)));
        }
      } catch (error) {
        if (this.sequence !== sequence) return;
        list.empty();
        list.createEl("p", { text: error instanceof Error ? error.message : "Could not load the media library." });
      }
    };
    const controls = this.contentEl.createEl("button", { text: "Search", attr: { type: "button" } });
    controls.onclick = () => void show(1);
    search.onkeydown = event => { if (event.key === "Enter") { event.preventDefault(); void show(1); } };
    this.contentEl.appendChild(list);
    void show(1);
  }

  onClose() { this.sequence++; }
}

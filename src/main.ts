import {
  type App, getFrontMatterInfo, normalizePath, Notice, Plugin, PluginSettingTab,
  SecretComponent, Setting
} from "obsidian";
import { Composer, composerType } from "./composer";
import { defaultApiUrl, PostizClient } from "./postiz";
import { getObject } from "./providers";

type Settings = { apiUrl: string; secretName: string; folder: string };
const defaults: Settings = { apiUrl: defaultApiUrl, secretName: "", folder: "Social Drafts" };

export default class PostizDrafts extends Plugin {
  preferences!: Settings;
  private settingsWrites: Promise<void> = Promise.resolve();

  async onload() {
    const stored = getObject(await this.loadData());
    this.preferences = {
      apiUrl: typeof stored?.apiUrl === "string" ? stored.apiUrl : defaults.apiUrl,
      secretName: typeof stored?.secretName === "string" ? stored.secretName : defaults.secretName,
      folder: typeof stored?.folder === "string" ? stored.folder : defaults.folder
    };
    this.registerView(composerType, leaf => new Composer(leaf, this));
    this.addSettingTab(new DraftSettings(this.app, this));
    this.addRibbonIcon("square-pen", "Open Postiz composer", () => void this.openComposer().catch(showError));
    this.addCommand({ id: "open-composer", name: "Open composer", callback: () => void this.openComposer().catch(showError) });
    this.addCommand({
      id: "new-draft", name: "New social draft",
      callback: async () => {
        try { await (await this.openComposer()).startDraft(); }
        catch (error) { showError(error); }
      }
    });
    this.addCommand({
      id: "draft-from-selection", name: "Create draft from selection or note",
      editorCallback: async (editor, context) => {
        const raw = editor.getValue();
        const text = editor.getSelection() || raw.slice(getFrontMatterInfo(raw).contentStart);
        const source = context.file?.path;
        if (!text.trim()) { new Notice("Select or write some text first."); return; }
        try { await (await this.openComposer()).startDraft(text, source); }
        catch (error) { showError(error); }
      }
    });
  }

  async openComposer(): Promise<Composer> {
    const existing = this.app.workspace.getLeavesOfType(composerType)[0];
    const leaf = existing ?? this.app.workspace.getLeaf("tab");
    if (!existing) await leaf.setViewState({ type: composerType, active: true });
    await this.app.workspace.revealLeaf(leaf);
    await leaf.loadIfDeferred();
    if (!(leaf.view instanceof Composer)) throw Error("Postiz Drafts could not open the composer.");
    return leaf.view;
  }

  client() {
    const key = this.app.secretStorage.getSecret(this.preferences.secretName) ?? "";
    return new PostizClient(this.preferences.apiUrl, key);
  }

  saveSettings() {
    const snapshot = { ...this.preferences };
    const write = this.settingsWrites.then(() => this.saveData(snapshot));
    this.settingsWrites = write.catch(showError);
    return write;
  }
}

function showError(error: unknown) {
  new Notice(error instanceof Error ? error.message : "Postiz Drafts could not complete the action.");
}

class DraftSettings extends PluginSettingTab {
  constructor(app: App, private readonly plugin: PostizDrafts) { super(app, plugin); }

  getSettingDefinitions() {
    return [
      {
        name: "Postiz API base URL",
        desc: "Use the full public API base URL for your cloud or self-hosted instance.",
        render: (setting: Setting) => {
          setting.addText(input => input.setValue(this.plugin.preferences.apiUrl).onChange(async value => {
            this.plugin.preferences.apiUrl = value.trim() || defaultApiUrl;
            await this.plugin.saveSettings();
          }));
        }
      }, {
        name: "Postiz API key",
        desc: "Create or select a secret from Obsidian's Secret Storage.",
        render: (setting: Setting) => {
          setting.addComponent(element => new SecretComponent(this.app, element)
            .setValue(this.plugin.preferences.secretName).onChange(async value => {
              this.plugin.preferences.secretName = value ?? "";
              await this.plugin.saveSettings();
            }));
        }
      }, {
        name: "Drafts folder",
        desc: "Vault-relative folder for Markdown drafts. Reopen the composer after changing it.",
        render: (setting: Setting) => {
          setting.addText(input => input.setValue(this.plugin.preferences.folder).onChange(async value => {
            const folder = normalizePath(value.trim());
            if (!folder || folder === "/" || /^[./\\]/.test(folder) || folder.split("/").includes("..")) return;
            this.plugin.preferences.folder = folder;
            await this.plugin.saveSettings();
          }));
        }
      }, {
        name: "Connection",
        render: (setting: Setting) => {
          setting.addButton(button => button.setButtonText("Test connection").onClick(async () => {
            button.setDisabled(true);
            try {
              const accounts = await this.plugin.client().accounts();
              new Notice("Connected to Postiz. " + accounts.length + " account(s) available.");
            } catch (error) { showError(error); }
            finally { button.setDisabled(false); }
          }));
        }
      }
    ];
  }

  // Obsidian 1.11 and 1.12 render the same controls through the imperative API.
  display() {
    this.containerEl.empty();
    for (const row of this.getSettingDefinitions()) {
      row.render(new Setting(this.containerEl).setName(row.name).setDesc(row.desc ?? ""));
    }
  }
}

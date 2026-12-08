import { Modal, Setting, type App } from "obsidian";
import type { Schema } from "@cfworker/json-schema";
import { accountSettings, type PostizClient } from "./postiz";
import type { Draft } from "./drafts";
import { fieldLabel, getObject, isLookupTool, providerName, type Account, type Json, type JsonObject, type ProviderTool } from "./providers";

type Edit = { body: JsonObject; getValue: () => JsonObject };

export class ChannelSettingsModal extends Modal {
  private active = true;
  private readonly edits = new Map<string, Edit>();

  constructor(app: App, private readonly client: PostizClient, private readonly draft: Draft,
    private readonly accounts: Account[], private readonly save: (settings: Record<string, JsonObject>) => void) {
    super(app);
    this.setTitle("Channel settings");
    this.modalEl.addClass("pzd-modal");
  }

  onOpen() {
    const status = this.contentEl.createDiv({ attr: { role: "status" } });
    const panels = this.contentEl.createDiv("pzd-channel-settings");
    for (const account of this.accounts) void this.load(account, panels.createEl("details", { cls: "pzd-channel-panel" }));
    new Setting(this.contentEl).addButton(button => button.setButtonText("Save channel settings").setCta().onClick(() => {
      try {
        const invalid = Array.from(panels.querySelectorAll("textarea")).some(field => !field.validity.valid);
        if (invalid) throw Error("Correct the invalid field before saving channel settings.");
        const values = { ...this.draft.channelSettings };
        for (const [key, edit] of this.edits) values[key] = edit.getValue();
        this.save(values);
        this.close();
      } catch (error) {
        status.setText(error instanceof Error ? error.message : "Enter valid channel settings.");
      }
    }));
  }

  onClose() { this.active = false; }

  private renderLookups(body: HTMLElement, account: Account, tools: ProviderTool[]) {
    const details = body.createEl("details", { cls: "pzd-advanced-settings" });
    details.createEl("summary", { text: "Look up channel options" });
    const menu = details.createEl("select", { attr: { "aria-label": "Postiz lookup" } });
    for (const tool of tools) menu.createEl("option", { value: tool.methodName, text: tool.description || fieldLabel(tool.methodName) });
    const inputs = details.createDiv();
    const output = details.createEl("pre", { cls: "pzd-lookup-output", attr: { role: "status" } });
    let sequence = 0;
    const render = () => {
      sequence++;
      inputs.empty();
      output.empty();
      const tool = tools.find(item => item.methodName === menu.value);
      if (!tool) return;
      const fields = new Map<string, HTMLInputElement>();
      for (const { key, description } of tool.dataSchema ?? []) {
        const label = inputs.createEl("label", { cls: "pzd-config-field", text: description || fieldLabel(key) });
        fields.set(key, label.createEl("input", { attr: { type: "text" } }));
      }
      const lookup = inputs.createEl("button", { text: "Look up", attr: { type: "button" } });
      lookup.onclick = async () => {
        const request = ++sequence;
        lookup.disabled = true;
        output.setText("Looking up values…");
        try {
          const values = Object.fromEntries([...fields].map(([key, field]) => [key, field.value]));
          const result = await this.client.lookup(account, tool.methodName, values);
          if (this.active && request === sequence) output.setText(JSON.stringify(result, null, 2) || "No results");
        } catch (error) {
          if (this.active && request === sequence) output.setText(error instanceof Error ? error.message : "Lookup failed.");
        } finally { lookup.disabled = false; }
      };
    };
    menu.onchange = render;
    render();
  }

  private async load(account: Account, panel: HTMLDetailsElement) {
    panel.open = this.accounts.length === 1;
    panel.createEl("summary", { text: providerName(account.identifier) + " · " + account.name });
    const body = panel.createDiv("pzd-channel-body");
    const status = body.createEl("p", { text: "Loading channel requirements…" });
    const { __type: _, ...initial } = accountSettings(this.draft, account);
    const fields = body.createDiv();
    const advanced = body.createEl("details", { cls: "pzd-advanced-settings" });
    advanced.createEl("summary", { text: "Settings JSON" });
    const json = advanced.createEl("textarea", { attr: { rows: "8", "aria-label": "Settings JSON for " + account.name, spellcheck: "false" } });
    const edit: Edit = {
      body: initial,
      getValue: () => {
        let value: JsonObject | undefined;
        try { value = getObject(JSON.parse(json.value)); }
        catch { throw Error(providerName(account.identifier) + " settings need valid JSON."); }
        if (!value) throw Error(providerName(account.identifier) + " settings need a JSON object.");
        const { __type: _provider, ...settings } = value;
        return settings;
      }
    };
    json.value = JSON.stringify(edit.body, null, 2);
    this.edits.set(account.id, edit);

    const render = (schema?: Schema) => {
      fields.empty();
      for (const [key, spec] of Object.entries(schema?.properties ?? {})) {
        if (key === "__type" || ["__proto__", "prototype", "constructor"].includes(key) || typeof spec !== "object" || spec === null) continue;
        const row = fields.createEl("label", { cls: "pzd-config-field" });
        row.createSpan({ text: (typeof spec.title === "string" ? spec.title : fieldLabel(key)) + (schema?.required?.includes(key) ? " *" : "") });
        if (typeof spec.description === "string") row.createEl("small", { text: spec.description });
        const current = edit.body[key];
        const write = (value: Json | undefined) => {
          if (value === undefined) delete edit.body[key];
          else edit.body[key] = value;
          json.value = JSON.stringify(edit.body, null, 2);
        };
        if (spec.enum?.length || spec.type === "boolean") {
          const select = row.createEl("select");
          select.createEl("option", { value: "", text: "Default" });
          const choices = (spec.enum ?? [true, false]) as unknown[];
          for (const value of choices) select.createEl("option", { value: JSON.stringify(value), text: typeof value === "string" ? value : JSON.stringify(value) });
          select.value = current === undefined ? "" : JSON.stringify(current);
          select.onchange = () => write(select.value ? JSON.parse(select.value) as Json : undefined);
        } else if (spec.type === "string" || spec.type === "number" || spec.type === "integer") {
          const numeric = spec.type !== "string";
          const input = row.createEl("input", { attr: { type: numeric ? "number" : "text" } });
          if (numeric) input.step = spec.type === "integer" ? "1" : "any";
          if (typeof current === "string" || typeof current === "number") input.value = String(current);
          input.oninput = () => write(input.value === "" ? undefined : numeric
            ? (Number.isFinite(input.valueAsNumber) ? input.valueAsNumber : undefined) : input.value);
        } else {
          const input = row.createEl("textarea", { attr: { rows: "3", placeholder: "JSON value", spellcheck: "false" } });
          if (current !== undefined) input.value = JSON.stringify(current, null, 2);
          input.onchange = () => {
            try {
              write(input.value.trim() ? JSON.parse(input.value) as Json : undefined);
              input.setCustomValidity("");
            } catch {
              input.setCustomValidity("Enter a valid JSON value.");
              input.reportValidity();
            }
          };
        }
      }
    };
    try {
      const capabilities = await this.client.integrationSettings(account.id);
      if (!this.active) return;
      if (capabilities.rules) status.setText(capabilities.rules);
      else status.remove();
      render(capabilities.settings);
      json.onchange = () => {
        try { edit.body = edit.getValue(); render(capabilities.settings); }
        catch { /* Save displays the JSON validation error. */ }
      };
      const tools = capabilities.tools.filter(tool => isLookupTool(account.identifier, tool.methodName));
      if (tools.length) this.renderLookups(body, account, tools);
    } catch (error) {
      if (this.active) {
        advanced.open = true;
        status.setText(error instanceof Error ? error.message : "The channel schema could not be loaded.");
      }
    }
  }
}

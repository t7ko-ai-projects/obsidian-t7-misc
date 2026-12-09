import { App, Modal, Notice, Setting, TFile, TFolder } from "obsidian";
import type T7MiscPlugin from "../main";
import {
	caseNotePath,
	caseNameProblem,
	cleanFolder,
	templatePathCandidates,
} from "./names";

/** The part of Templater's internals used here (undocumented). */
interface TemplaterCore {
	create_new_note_from_template(
		template: TFile,
		folder?: TFolder | string,
		filename?: string,
		openNewNote?: boolean,
	): Promise<TFile | undefined>;
}

type CaseKind = "case" | "simple";

/**
 * "Add new case" and "Add new simple case": ask for a name, then create the
 * note in the cases folder from a template through Templater, so the
 * template's <% %> code runs and the cursor jumps to tp.file.cursor().
 */
export class CasesFeature {
	constructor(private readonly plugin: T7MiscPlugin) {}

	load(): void {
		this.plugin.addCommand({
			id: "add-new-case",
			name: "Add new case",
			callback: () => this.ask("case"),
		});
		this.plugin.addCommand({
			id: "add-new-simple-case",
			name: "Add new simple case",
			callback: () => this.ask("simple"),
		});
	}

	private ask(kind: CaseKind): void {
		const title = kind === "case" ? "New case" : "New simple case";
		new CaseNameModal(this.plugin.app, title, (name) =>
			this.create(kind, name),
		).open();
	}

	/** Returns a problem to show in the dialog, or null when done. */
	private async create(kind: CaseKind, name: string): Promise<string | null> {
		const { app, settings } = this.plugin;
		const problem = caseNameProblem(name);
		if (problem) {
			return problem;
		}

		const templateSetting =
			kind === "case"
				? settings.caseTemplate
				: settings.simpleCaseTemplate;
		const template = this.findTemplate(templateSetting);
		if (!template) {
			new Notice(
				templateSetting.trim()
					? `Template not found: ${templateSetting}`
					: "Set the template for this command in the Misc (t7) settings.",
			);
			return null;
		}
		const templater = this.templater();
		if (!templater) {
			new Notice("Templater is not enabled; this command needs it.");
			return null;
		}

		const folder = cleanFolder(settings.casesFolder);
		const path = caseNotePath(folder, name);
		const existing = app.vault.getAbstractFileByPath(path);
		if (existing instanceof TFile) {
			new Notice(`"${name}" already exists; opened it.`);
			await app.workspace.getLeaf(false).openFile(existing);
			return null;
		}
		if (folder && !app.vault.getAbstractFileByPath(folder)) {
			await app.vault.createFolder(folder);
		}
		await templater.create_new_note_from_template(
			template,
			folder || app.vault.getRoot(),
			name,
			true,
		);
		return null;
	}

	private findTemplate(setting: string): TFile | null {
		const { vault, metadataCache } = this.plugin.app;
		for (const candidate of templatePathCandidates(setting)) {
			const file = vault.getAbstractFileByPath(candidate);
			if (file instanceof TFile) {
				return file;
			}
		}
		// Not at that path: look it up like a link, e.g. in the templates folder.
		const name = cleanFolder(setting);
		if (!name) {
			return null;
		}
		const linked = metadataCache.getFirstLinkpathDest(name, "");
		return linked && linked.extension === "md" ? linked : null;
	}

	private templater(): TemplaterCore | null {
		const plugins = (
			this.plugin.app as unknown as {
				plugins?: { plugins?: Record<string, unknown> };
			}
		).plugins?.plugins;
		const templaterPlugin = plugins?.["templater-obsidian"] as
			{ templater?: Partial<TemplaterCore> } | undefined;
		const core = templaterPlugin?.templater;
		return core && typeof core.create_new_note_from_template === "function"
			? (core as TemplaterCore)
			: null;
	}
}

/** One-line "Case name" entry; Enter or the button submits. */
class CaseNameModal extends Modal {
	private value = "";
	private busy = false;

	constructor(
		app: App,
		private readonly heading: string,
		private readonly submit: (name: string) => Promise<string | null>,
	) {
		super(app);
	}

	onOpen(): void {
		this.setTitle(this.heading);
		const errorEl = this.contentEl.createDiv({ cls: "t7-misc-case-error" });
		const run = async () => {
			if (this.busy) {
				return;
			}
			this.busy = true;
			try {
				const problem = await this.submit(this.value.trim());
				if (problem) {
					errorEl.setText(problem);
				} else {
					this.close();
				}
			} catch (error) {
				errorEl.setText(
					`Could not create the note: ${error instanceof Error ? error.message : String(error)}`,
				);
			} finally {
				this.busy = false;
			}
		};

		new Setting(this.contentEl).setName("Case name").addText((text) => {
			text.onChange((value) => {
				this.value = value;
				errorEl.setText("");
			});
			text.inputEl.addEventListener("keydown", (event) => {
				if (event.key === "Enter" && !event.isComposing) {
					event.preventDefault();
					void run();
				}
			});
			window.setTimeout(() => text.inputEl.focus(), 0);
		});

		new Setting(this.contentEl).addButton((button) =>
			button
				.setButtonText("Create")
				.setCta()
				.onClick(() => void run()),
		);
	}

	onClose(): void {
		this.contentEl.empty();
	}
}

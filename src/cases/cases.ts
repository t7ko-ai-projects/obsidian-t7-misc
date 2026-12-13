import {
	App,
	MarkdownView,
	Modal,
	Notice,
	Setting,
	TFile,
	TFolder,
} from "obsidian";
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

/** Templater's editor handler (undocumented): moves to tp.file.cursor(). */
interface TemplaterEditorHandler {
	jump_to_next_cursor_location(
		file?: TFile | null,
		autoJump?: boolean,
	): Promise<void>;
}

interface TemplaterApi {
	core: TemplaterCore;
	editor: TemplaterEditorHandler | null;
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
		// The dialog closes before the note is made, so closing it cannot move
		// the focus away from the new note's cursor.
		new CaseNameModal(this.plugin.app, title, caseNameProblem, (name) => {
			this.create(kind, name).catch((error: unknown) => {
				new Notice(
					`Could not create the note: ${error instanceof Error ? error.message : String(error)}`,
				);
			});
		}).open();
	}

	/** Creates the note; reports problems as notices. */
	private async create(kind: CaseKind, name: string): Promise<void> {
		const { app, settings } = this.plugin;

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
			return;
		}
		const templater = this.templater();
		if (!templater) {
			new Notice("Templater is not enabled; this command needs it.");
			return;
		}

		const folder = cleanFolder(settings.casesFolder);
		const path = caseNotePath(folder, name);
		const existing = app.vault.getAbstractFileByPath(path);
		if (existing instanceof TFile) {
			new Notice(`"${name}" already exists; opened it.`);
			await app.workspace.getLeaf(false).openFile(existing);
			return;
		}
		if (folder && !app.vault.getAbstractFileByPath(folder)) {
			await app.vault.createFolder(folder);
		}
		// Templater opens a note it creates and then, unless its "skip the rename
		// prompt" setting is on, puts the title into rename mode, which takes the
		// cursor away from tp.file.cursor(). The name is already chosen here, so
		// create the note unopened, then open it and jump to the cursor ourselves.
		const created = await templater.core.create_new_note_from_template(
			template,
			folder || app.vault.getRoot(),
			name,
			false,
		);
		if (!created) {
			return; // Templater has reported the error
		}
		const leaf = app.workspace.getLeaf(false);
		await leaf.openFile(created, {
			state: { mode: "source" },
			active: true,
		});
		if (leaf.view instanceof MarkdownView) {
			leaf.view.editor.focus();
		}
		// autoJump false: always jump, whatever Templater's auto-jump setting says.
		await templater.editor?.jump_to_next_cursor_location(created, false);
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

	private templater(): TemplaterApi | null {
		const plugins = (
			this.plugin.app as unknown as {
				plugins?: { plugins?: Record<string, unknown> };
			}
		).plugins?.plugins;
		const templaterPlugin = plugins?.["templater-obsidian"] as
			| {
					templater?: Partial<TemplaterCore>;
					editor_handler?: Partial<TemplaterEditorHandler>;
			  }
			| undefined;
		const core = templaterPlugin?.templater;
		if (!core || typeof core.create_new_note_from_template !== "function") {
			return null;
		}
		const editor = templaterPlugin?.editor_handler;
		return {
			core: core as TemplaterCore,
			editor:
				editor &&
				typeof editor.jump_to_next_cursor_location === "function"
					? (editor as TemplaterEditorHandler)
					: null,
		};
	}
}

/** One-line "Case name" entry; Enter or the button submits. */
class CaseNameModal extends Modal {
	private value = "";

	constructor(
		app: App,
		private readonly heading: string,
		private readonly problemOf: (name: string) => string | null,
		private readonly accept: (name: string) => void,
	) {
		super(app);
	}

	onOpen(): void {
		this.setTitle(this.heading);
		const errorEl = this.contentEl.createDiv({ cls: "t7-misc-case-error" });
		const run = () => {
			const name = this.value.trim();
			const problem = this.problemOf(name);
			if (problem) {
				errorEl.setText(problem);
				return;
			}
			this.close();
			this.accept(name);
		};

		new Setting(this.contentEl).setName("Case name").addText((text) => {
			text.onChange((value) => {
				this.value = value;
				errorEl.setText("");
			});
			text.inputEl.addEventListener("keydown", (event) => {
				if (event.key === "Enter" && !event.isComposing) {
					event.preventDefault();
					run();
				}
			});
			window.setTimeout(() => text.inputEl.focus(), 0);
		});

		new Setting(this.contentEl).addButton((button) =>
			button
				.setButtonText("Create")
				.setCta()
				.onClick(() => run()),
		);
	}

	onClose(): void {
		this.contentEl.empty();
	}
}

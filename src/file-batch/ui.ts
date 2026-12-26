import {
	App,
	ButtonComponent,
	Modal,
	Notice,
	Platform,
	setIcon,
	setTooltip,
	TFile,
} from "obsidian";
import { formatBytes } from "../image-size/format";
import type { FileBatchFeature } from "./file-batch";
import {
	describeOperation,
	remainingJson,
	reportText,
	summarize,
	type BatchLog,
	type LogEntry,
} from "./log";
import { asksAboutLinks, deletionNote } from "./ops";
import {
	hasErrors,
	parsePlan,
	runnable,
	type CheckedOperation,
	type FileInfo,
	type Operation,
} from "./plan";

/** Up to this many entries all groups start expanded; above it, collapsed. */
const EXPANDED_MAX = 14;

const EXAMPLE = `{
  "version": 1,
  "moves": [
    { "from": "Inbox/Note.md", "to": "Projects/Note.md" }
  ],
  "deletes": [
    "Inbox/Old note.md"
  ]
}`;

interface Row {
	/** Path to open on click, or null. */
	path: string | null;
	text: string;
	detail: string;
	/** Lines under the entry, with whether they are errors. */
	notes: { text: string; bad: boolean }[];
}

function describeInfo(info: FileInfo | null): string {
	return info
		? `${formatBytes(info.size)}, ${new Date(info.mtime).toLocaleString()}`
		: "";
}

async function copyText(text: string, what: string): Promise<void> {
	try {
		await navigator.clipboard.writeText(text);
		new Notice(`${what} copied.`);
	} catch {
		new Notice("Could not copy to the clipboard.");
	}
}

/** Shared look: wide window, collapsible groups, path and detail columns. */
abstract class BatchModal extends Modal {
	protected sections: HTMLDetailsElement[] = [];

	constructor(
		app: App,
		protected readonly feature: FileBatchFeature,
	) {
		super(app);
	}

	protected prepare(title: string): void {
		this.contentEl.empty();
		this.sections = [];
		this.setTitle(title);
		this.modalEl.addClass("t7-misc-batch-modal");
		this.addMaximizeButton();
	}

	protected addGroup(
		title: string,
		rows: Row[],
		open: boolean,
	): HTMLDetailsElement | null {
		if (rows.length === 0) {
			return null;
		}
		const section = this.contentEl.createEl("details", {
			cls: "t7-misc-batch-group",
		});
		section.open = open;
		section.createEl("summary", { text: `${title} (${rows.length})` });
		const list = section.createEl("ul", { cls: "t7-misc-batch-list" });
		for (const row of rows) {
			this.addRow(list, row);
		}
		this.sections.push(section);
		return section;
	}

	private addRow(list: HTMLElement, row: Row): void {
		const item = list.createEl("li");
		const main = item.createDiv({ cls: "t7-misc-batch-entry" });
		const { path } = row;
		if (path === null) {
			main.createSpan({ text: row.text });
		} else {
			const link = main.createEl("a", { text: row.text });
			setTooltip(link, "Open the file");
			link.addEventListener("click", (event) => {
				event.preventDefault();
				const file = this.app.vault.getAbstractFileByPath(path);
				if (file instanceof TFile) {
					void this.app.workspace.getLeaf("tab").openFile(file);
				} else {
					new Notice(`File not found: ${path}`);
				}
			});
		}
		for (const note of row.notes) {
			main.createDiv({
				text: note.text,
				cls: note.bad ? "t7-misc-batch-bad" : "t7-misc-batch-warn",
			});
		}
		item.createDiv({
			text: row.detail,
			cls: "t7-misc-batch-detail t7-misc-batch-muted",
		});
	}

	/** "Expand all" while any group is collapsed, else "Collapse all". */
	protected addExpandToggle(actions: HTMLElement): void {
		const { sections } = this;
		if (sections.length === 0) {
			return;
		}
		const button = new ButtonComponent(actions);
		const allOpen = (): boolean => sections.every((s) => s.open);
		const refresh = (): void => {
			button.setButtonText(allOpen() ? "Collapse all" : "Expand all");
		};
		button.onClick(() => {
			const expand = !allOpen();
			for (const section of sections) {
				section.open = expand;
			}
			refresh();
		});
		for (const section of sections) {
			section.addEventListener("toggle", refresh);
		}
		refresh();
	}

	private addMaximizeButton(): void {
		if (
			Platform.isPhone ||
			this.modalEl.querySelector(":scope > .t7-misc-batch-maximize")
		) {
			return;
		}
		const button = this.modalEl.createEl("button", {
			cls: "t7-misc-batch-maximize clickable-icon",
		});
		const apply = (maximized: boolean): void => {
			this.modalEl.toggleClass("t7-misc-batch-maximized", maximized);
			setIcon(button, maximized ? "minimize-2" : "maximize-2");
			setTooltip(button, maximized ? "Restore size" : "Fill the window");
		};
		button.addEventListener("click", () =>
			apply(!this.modalEl.hasClass("t7-misc-batch-maximized")),
		);
		apply(false);
	}

	onClose(): void {
		this.contentEl.empty();
	}
}

/** Step 1: paste the JSON. */
export class BatchInputModal extends BatchModal {
	onOpen(): void {
		this.prepare("Move and delete files");
		const { contentEl, feature } = this;
		contentEl.createEl("p", {
			text: "Paste the list of operations as JSON. The preview shows what would happen and changes nothing.",
			cls: "t7-misc-batch-muted",
		});
		const input = contentEl.createEl("textarea", {
			cls: "t7-misc-batch-input",
			attr: { placeholder: EXAMPLE, spellcheck: "false" },
		});
		input.value = feature.draft;
		const errorsEl = contentEl.createDiv({ cls: "t7-misc-batch-bad" });
		input.addEventListener("input", () => {
			feature.draft = input.value;
			errorsEl.empty();
		});
		const actions = contentEl.createDiv({ cls: "t7-misc-batch-actions" });
		new ButtonComponent(actions)
			.setButtonText("Validate and preview")
			.setCta()
			.onClick(() => {
				errorsEl.empty();
				const parsed = parsePlan(input.value);
				if (!parsed.ok) {
					for (const error of parsed.errors) {
						errorsEl.createDiv({ text: error });
					}
					return;
				}
				this.close();
				new BatchRunModal(this.app, feature, parsed.operations).open();
			});
		window.setTimeout(() => input.focus(), 0);
	}
}

function plural(count: number, one: string, many: string): string {
	return `${count} ${count === 1 ? one : many}`;
}

/** Steps 2 to 4 in one window: dry run, progress, report. */
class BatchRunModal extends BatchModal {
	private isOpen = false;
	private executing = false;
	private log: BatchLog | null = null;
	private progress: {
		bar: HTMLProgressElement;
		text: HTMLElement;
	} | null = null;

	constructor(
		app: App,
		feature: FileBatchFeature,
		private readonly operations: Operation[],
	) {
		super(app, feature);
	}

	onOpen(): void {
		this.isOpen = true;
		this.showPreview(this.feature.check(this.operations));
	}

	onClose(): void {
		this.isOpen = false;
		if (this.executing) {
			this.feature.cancel();
		}
		super.onClose();
	}

	private showPreview(checked: CheckedOperation[]): void {
		this.prepare("Planned changes (dry run)");
		const { contentEl, app } = this;
		const bad = checked.filter((op) => op.errors.length > 0);
		const good = checked.filter((op) => op.errors.length === 0);
		const skipped = good.filter((op) => op.skipped !== null);
		const active = runnable(good);
		const moves = active.filter((op) => op.kind === "move");
		const deletes = active.filter((op) => op.kind === "delete");

		const summary = [
			plural(moves.length, "move", "moves"),
			plural(deletes.length, "deletion", "deletions"),
			...(skipped.length > 0 ? [`${skipped.length} skipped`] : []),
			plural(bad.length, "error", "errors"),
		].join(", ");
		contentEl.createEl("p", {
			text: `${summary}. Nothing has been changed yet. Obsidian also updates links in other notes when files move.`,
			cls: "t7-misc-batch-muted",
		});
		const actions = contentEl.createDiv({ cls: "t7-misc-batch-actions" });
		if (bad.length > 0) {
			contentEl.createEl("p", {
				text: "Fix the errors in the list and preview it again; nothing can be executed until then.",
				cls: "t7-misc-batch-bad",
			});
		}
		if (deletes.length > 0) {
			const note = deletionNote(app);
			contentEl.createEl("p", {
				text: note.text,
				cls: note.permanent
					? "t7-misc-batch-warn"
					: "t7-misc-batch-muted",
			});
		}
		if (moves.length > 0 && asksAboutLinks(app)) {
			contentEl.createEl("p", {
				text: "Automatic link updates are off in Obsidian, so it may ask about each move.",
				cls: "t7-misc-batch-warn",
			});
		}
		const row = (op: CheckedOperation): Row => ({
			path: op.info ? op.from : null,
			text: describeOperation(op),
			detail: describeInfo(op.info),
			notes: [
				...op.errors.map((text) => ({ text, bad: true })),
				...op.warnings.map((text) => ({ text, bad: false })),
				...(op.skipped ? [{ text: op.skipped, bad: false }] : []),
			],
		});
		const open = checked.length <= EXPANDED_MAX;
		this.addGroup("Errors", bad.map(row), true);
		this.addGroup("Moved or renamed", moves.map(row), open);
		this.addGroup("Deleted", deletes.map(row), open);
		this.addGroup("Skipped", skipped.map(row), open);

		new ButtonComponent(actions)
			.setButtonText("Execute")
			.setCta()
			.setDisabled(hasErrors(checked) || active.length === 0)
			.onClick(() => {
				void this.run();
			});
		new ButtonComponent(actions).setButtonText("Edit list").onClick(() => {
			this.close();
			this.feature.open();
		});
		this.addExpandToggle(actions);
	}

	private async run(): Promise<void> {
		if (this.executing) {
			return;
		}
		this.executing = true;
		this.showProgress();
		try {
			const refused = await this.feature.execute(
				this.operations,
				(log) => {
					this.log = log;
					this.updateProgress(log);
				},
			);
			this.executing = false;
			if (!this.isOpen) {
				return;
			}
			if (refused) {
				this.showPreview(refused);
				new Notice(
					"The vault changed since the preview; nothing was executed.",
				);
			} else if (this.log) {
				this.showReport(this.log);
			}
		} catch (error) {
			this.executing = false;
			new Notice(
				`Nothing was executed: ${error instanceof Error ? error.message : String(error)}`,
				0,
			);
			if (this.isOpen) {
				this.showPreview(this.feature.check(this.operations));
			}
		}
	}

	private showProgress(): void {
		this.prepare("Moving and deleting files");
		const { contentEl } = this;
		const text = contentEl.createEl("p", { text: "Starting..." });
		const bar = contentEl.createEl("progress", {
			cls: "t7-misc-batch-progress",
		});
		this.progress = { bar, text };
		const actions = contentEl.createDiv({ cls: "t7-misc-batch-actions" });
		const cancel = new ButtonComponent(actions)
			.setButtonText("Cancel")
			.onClick(() => {
				this.feature.cancel();
				cancel.setDisabled(true).setButtonText("Stopping...");
			});
		contentEl.createEl("p", {
			text: "Cancelling, or closing this window, stops after the current operation. What is done stays done.",
			cls: "t7-misc-batch-muted",
		});
	}

	private updateProgress(log: BatchLog): void {
		if (!this.isOpen || !this.progress) {
			return;
		}
		const done = log.entries.filter((e) => e.status === "done").length;
		const current = log.entries.find((e) => e.status === "running");
		this.progress.bar.max = log.entries.length;
		this.progress.bar.value = done;
		this.progress.text.setText(
			`${done} of ${log.entries.length} done.${current ? ` ${current.kind === "move" ? "Moving" : "Deleting"} ${describeOperation(current)}` : ""}`,
		);
	}

	private showReport(log: BatchLog): void {
		this.progress = null;
		this.prepare("File operations report");
		const { contentEl } = this;
		contentEl.createEl("p", { text: summarize(log) });
		const actions = contentEl.createDiv({ cls: "t7-misc-batch-actions" });
		if (log.state !== "completed") {
			contentEl.createEl("p", {
				text: "Completed operations were not undone.",
				cls: "t7-misc-batch-warn",
			});
		}
		contentEl.createEl("p", {
			text: "The log is kept until Obsidian has been restarted and, if the vault is synced, a sync has completed; then it is checked that no old file came back.",
			cls: "t7-misc-batch-muted",
		});
		this.addLogGroups(log);
		new ButtonComponent(actions)
			.setButtonText("Close")
			.setCta()
			.onClick(() => this.close());
		addCopyButtons(actions, log);
		this.addExpandToggle(actions);
	}

	private addLogGroups(log: BatchLog): void {
		const open = log.entries.length <= EXPANDED_MAX;
		const rows = (status: LogEntry["status"]): Row[] =>
			log.entries.filter((e) => e.status === status).map(entryRow);
		this.addGroup("Failed", rows("failed"), true);
		this.addGroup("Completed", rows("done"), open);
		this.addGroup("Not attempted", rows("pending"), open);
		this.addGroup(
			"Folders left empty",
			log.emptiedFolders.map(textRow),
			open,
		);
	}
}

function textRow(text: string): Row {
	return { path: null, text, detail: "", notes: [] };
}

function entryRow(entry: LogEntry): Row {
	return {
		path: entry.status === "done" ? entry.to : entry.from,
		text: describeOperation(entry),
		detail: entry.kind === "move" ? "move" : "delete",
		notes: entry.error ? [{ text: entry.error, bad: true }] : [],
	};
}

function addCopyButtons(actions: HTMLElement, log: BatchLog): void {
	new ButtonComponent(actions).setButtonText("Copy report").onClick(() => {
		void copyText(reportText(log), "Report");
	});
	const remaining = remainingJson(log);
	if (remaining !== null) {
		new ButtonComponent(actions)
			.setButtonText("Copy remaining as JSON")
			.onClick(() => {
				void copyText(remaining, "Remaining operations");
			});
	}
}

/** The logs still waiting for their check, or needing attention. */
export class BatchLogsModal extends BatchModal {
	onOpen(): void {
		this.render();
	}

	private render(): void {
		this.prepare("File operation logs");
		const { contentEl, feature } = this;
		contentEl.createEl("p", {
			text: "Each log is kept until Obsidian has been restarted and, if the vault is synced, a sync has completed and no old file came back. Logs with failed or unattempted operations stay until you delete them.",
			cls: "t7-misc-batch-muted",
		});
		if (feature.logs.length === 0) {
			contentEl.createEl("p", { text: "No logs." });
			return;
		}
		for (const log of [...feature.logs].reverse()) {
			this.renderLog(log);
		}
	}

	private renderLog(log: BatchLog): void {
		const { contentEl, feature } = this;
		contentEl.createEl("h3", {
			text: new Date(log.started).toLocaleString(),
		});
		const checked =
			log.checkedAt === null
				? "Not checked since."
				: `Checked ${new Date(log.checkedAt).toLocaleString()}: ${log.reappeared.length === 0 ? "nothing came back" : `${log.reappeared.length} file(s) came back`}.`;
		contentEl.createEl("p", {
			text: `${summarize(log)} ${checked}`,
			cls: log.reappeared.length > 0 ? "t7-misc-batch-bad" : "",
		});
		const actions = contentEl.createDiv({ cls: "t7-misc-batch-actions" });
		if (log.state !== "running") {
			new ButtonComponent(actions)
				.setButtonText("Check now")
				.onClick(() => {
					void feature.recheck(log).then(() => this.render());
				});
			addCopyButtons(actions, log);
			new ButtonComponent(actions)
				.setButtonText("Delete log")
				.onClick(() => {
					void feature.deleteLog(log).then(() => this.render());
				});
		}
		const back = new Set(log.reappeared);
		this.addGroup(
			"Came back at the old path",
			log.entries
				.filter((entry) => back.has(entry.from))
				.map((entry) => ({
					path: entry.from,
					text: entry.from,
					detail: this.compare(entry),
					notes: [],
				})),
			true,
		);
		this.addGroup("Operations", log.entries.map(statusRow), false);
	}

	/** Whether the file found is the old one or something new. */
	private compare(entry: LogEntry): string {
		const file = this.app.vault.getAbstractFileByPath(entry.from);
		if (!(file instanceof TFile) || !entry.info) {
			return "";
		}
		const same =
			file.stat.size === entry.info.size &&
			file.stat.mtime === entry.info.mtime;
		return same ? "the old copy" : "size or date differs from the old file";
	}
}

function statusRow(entry: LogEntry): Row {
	const status = {
		done: "done",
		failed: "failed",
		pending: "not attempted",
		running: "running",
	}[entry.status];
	return { ...entryRow(entry), detail: `${entry.kind}, ${status}` };
}

import { Notice } from "obsidian";
import type T7MiscPlugin from "../main";
import { currentSession, liveSyncPlugin, syncPhase } from "./livesync";
import {
	createLog,
	findReappeared,
	parseLogs,
	serializeLogs,
	settleInterrupted,
	stopWatching,
	summarize,
	type BatchLog,
} from "./log";
import { obsidianOps, vaultView } from "./ops";
import {
	checkPlan,
	hasErrors,
	runnable,
	type CheckedOperation,
	type Operation,
} from "./plan";
import { runBatch } from "./runner";
import { BatchInputModal, BatchLogsModal } from "./ui";
import { checkLogs, CheckTimer } from "./verify";

const LOG_FILE = "file-batches.json";
const TICK_MS = 5000;

/**
 * Moves, renames and deletes files from a pasted JSON list, through Obsidian's
 * own API. Each batch leaves a log in the plugin's folder; after a restart and
 * a completed sync it is checked that no old file came back, and the log goes.
 */
export class FileBatchFeature {
	/** The text last typed into the input window, kept until it is executed. */
	draft = "";
	logs: BatchLog[] = [];
	private running = false;
	private cancelled = false;
	private loaded: Promise<void> | null = null;
	private isLoaded = false;
	private saving: Promise<void> = Promise.resolve();
	private readonly timer = new CheckTimer();

	constructor(readonly plugin: T7MiscPlugin) {}

	load(): void {
		const { plugin } = this;
		const { app } = plugin;
		plugin.addCommand({
			id: "file-batch",
			name: "Move and delete files from a list",
			callback: () => this.open(),
		});
		plugin.addCommand({
			id: "file-batch-logs",
			name: "Show file operation logs",
			callback: () => {
				this.ensureLoaded().then(
					() => new BatchLogsModal(app, this).open(),
					(error: unknown) => this.reportLoadError(error),
				);
			},
		});
		app.workspace.onLayoutReady(() => {
			this.ensureLoaded().catch((error: unknown) =>
				this.reportLoadError(error),
			);
			// Registered late: at start-up there are no renames to see yet.
			plugin.registerEvent(
				app.vault.on("rename", (file) => {
					if (stopWatching(this.logs, file.path)) {
						this.saveQuietly();
					}
				}),
			);
			plugin.registerInterval(
				window.setInterval(() => this.tick(), TICK_MS),
			);
		});
	}

	unload(): void {
		// The current operation finishes; no other one starts.
		this.cancelled = true;
	}

	get isRunning(): boolean {
		return this.running;
	}

	open(): void {
		if (this.running) {
			new Notice("A batch of file operations is still running.");
			return;
		}
		new BatchInputModal(this.plugin.app, this).open();
	}

	/** The dry run. */
	check(operations: readonly Operation[]): CheckedOperation[] {
		return checkPlan(operations, vaultView(this.plugin.app));
	}

	cancel(): void {
		this.cancelled = true;
	}

	/**
	 * Checks the plan again and runs it. Resolves with the new check result
	 * when that has errors, else with null once the batch is over.
	 */
	async execute(
		operations: readonly Operation[],
		updated: (log: BatchLog) => void,
	): Promise<CheckedOperation[] | null> {
		if (this.running) {
			throw new Error("Another batch is still running.");
		}
		this.running = true;
		this.cancelled = false;
		try {
			await this.ensureLoaded();
			const checked = this.check(operations);
			const active = runnable(checked);
			if (hasErrors(checked) || active.length === 0) {
				return checked;
			}
			const log = createLog(active, this.session(), Date.now());
			this.logs.push(log);
			this.draft = "";
			await runBatch(log, {
				ops: obsidianOps(this.plugin.app),
				isCancelled: () => this.cancelled,
				changed: () => {
					updated(log);
					return this.save();
				},
				wait: (ms) =>
					new Promise((resolve) => {
						window.setTimeout(resolve, ms);
					}),
				now: () => Date.now(),
			});
			new Notice(summarize(log));
			return null;
		} finally {
			this.running = false;
		}
	}

	/** Checks one log now; it is kept whatever the result. */
	async recheck(log: BatchLog): Promise<void> {
		log.reappeared = findReappeared(log, (path) => this.exists(path));
		log.checkedAt = Date.now();
		await this.save();
	}

	async deleteLog(log: BatchLog): Promise<void> {
		this.logs = this.logs.filter((other) => other !== log);
		await this.save();
	}

	private tick(): void {
		if (!this.isLoaded || this.running || this.logs.length === 0) {
			return;
		}
		const session = this.session();
		if (this.logs.every((log) => log.session === session)) {
			return;
		}
		const kind = this.timer.next(
			syncPhase(liveSyncPlugin(this.plugin.app)),
		);
		const result = checkLogs(
			this.logs,
			session,
			kind,
			(path) => this.exists(path),
			Date.now(),
		);
		if (!result.changed) {
			return;
		}
		this.logs = result.logs;
		this.saveQuietly();
		if (result.found.length > 0) {
			new Notice(
				`${result.found.length} moved or deleted file(s) came back at the old path. Open the file operation logs from the command palette.`,
				0,
			);
		}
		if (result.dropped.length > 0) {
			new Notice(
				"No moved or deleted file came back; the file operation log was removed.",
			);
		}
	}

	private session(): string {
		return currentSession(
			window as unknown as Parameters<typeof currentSession>[0],
			liveSyncPlugin(this.plugin.app),
			Date.now(),
		);
	}

	private exists(path: string): boolean {
		return this.plugin.app.vault.getAbstractFileByPath(path) !== null;
	}

	private get logPath(): string {
		const { manifest, app } = this.plugin;
		const dir =
			manifest.dir ?? `${app.vault.configDir}/plugins/${manifest.id}`;
		return `${dir}/${LOG_FILE}`;
	}

	/** Reads the saved logs once; after a failure the next call tries again. */
	private ensureLoaded(): Promise<void> {
		this.loaded ??= this.readLogs().catch((error: unknown) => {
			this.loaded = null;
			throw error;
		});
		return this.loaded;
	}

	private async readLogs(): Promise<void> {
		const { adapter } = this.plugin.app.vault;
		if (await adapter.exists(this.logPath)) {
			this.logs = parseLogs(await adapter.read(this.logPath));
		}
		this.isLoaded = true;
		const now = Date.now();
		const settled = this.logs.filter((log) =>
			settleInterrupted(log, (path) => this.exists(path), now),
		);
		if (settled.length > 0) {
			await this.save();
			new Notice(
				"A batch of file operations was interrupted. Open the file operation logs from the command palette.",
				0,
			);
		}
	}

	private reportLoadError(error: unknown): void {
		new Notice(
			`Could not read the file operation logs (${this.logPath}): ${error instanceof Error ? error.message : String(error)}`,
			0,
		);
	}

	/** Writes one at a time, always the latest state. */
	private save(): Promise<void> {
		const write = this.saving.then(() =>
			this.plugin.app.vault.adapter.write(
				this.logPath,
				serializeLogs(this.logs),
			),
		);
		this.saving = write.catch(() => undefined);
		return write;
	}

	private saveQuietly(): void {
		this.save().catch((error: unknown) => {
			console.error("t7-misc: could not save the file batch logs", error);
		});
	}
}

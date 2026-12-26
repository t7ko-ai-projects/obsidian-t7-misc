// Carries out a validated batch, one operation at a time.

import type { BatchLog, LogEntry } from "./log";
import { parentFolders } from "./plan";

export const PAUSE_MS = 300;

/** The vault operations the runner needs; see ops.ts for Obsidian's. */
export interface FileOps {
	/** What is at exactly this path according to Obsidian. */
	kind(path: string): "file" | "folder" | null;
	/** Whether anything is at this path, on disk too and whatever its case. */
	occupied(path: string): Promise<boolean>;
	createFolder(path: string): Promise<void>;
	move(from: string, to: string): Promise<void>;
	remove(path: string): Promise<void>;
	/** Those of the given folders that exist and are empty. */
	emptyFolders(paths: string[]): string[];
}

export interface RunOptions {
	ops: FileOps;
	isCancelled: () => boolean;
	/** Called after every change of the log; must save it. Errors stop the run. */
	changed: () => Promise<void>;
	wait: (ms: number) => Promise<void>;
	now: () => number;
}

function messageOf(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

async function perform(entry: LogEntry, ops: FileOps): Promise<void> {
	if (ops.kind(entry.from) !== "file") {
		throw new Error("The source file is no longer there.");
	}
	if (entry.to === null) {
		await ops.remove(entry.from);
		if (ops.kind(entry.from) !== null) {
			throw new Error("Obsidian did not delete the file.");
		}
		return;
	}
	if (await ops.occupied(entry.to)) {
		throw new Error("The destination exists now.");
	}
	for (const folder of parentFolders(entry.to)) {
		const kind = ops.kind(folder);
		if (kind === "file") {
			throw new Error(`"${folder}" is a file, not a folder.`);
		}
		if (kind === null) {
			await ops.createFolder(folder);
		}
	}
	await ops.move(entry.from, entry.to);
	if (ops.kind(entry.from) !== null || ops.kind(entry.to) !== "file") {
		throw new Error("Obsidian did not move the file as asked.");
	}
}

/**
 * Runs the entries in order and records everything in `log`. Stops at the
 * first error, and between operations when cancelled. Never throws.
 */
export async function runBatch(
	log: BatchLog,
	options: RunOptions,
): Promise<void> {
	const { ops, isCancelled, changed, wait, now } = options;
	let current: LogEntry | null = null;
	try {
		for (const [index, entry] of log.entries.entries()) {
			if (index > 0 && !isCancelled()) {
				await wait(PAUSE_MS);
			}
			if (isCancelled()) {
				log.state = "cancelled";
				break;
			}
			current = entry;
			entry.status = "running";
			try {
				// Saved first, so that a crash leaves a trace of this operation.
				await changed();
			} catch (error) {
				entry.status = "pending";
				current = null;
				throw error;
			}
			await perform(entry, ops);
			entry.status = "done";
			entry.watch = true;
			current = null;
			await changed();
		}
		if (log.state === "running") {
			log.state = "completed";
		}
	} catch (error) {
		log.state = "failed";
		if (current) {
			current.status = "failed";
			current.error = messageOf(error);
			// The file may be gone even though Obsidian reported an error.
			if (ops.kind(current.from) === null) {
				current.watch = true;
				current.error += " The file is no longer at its old path.";
			}
		} else {
			const next = log.entries.find((entry) => entry.status !== "done");
			if (next) {
				next.error = `Not started: the log could not be saved (${messageOf(error)}).`;
			}
		}
	}
	log.finished = now();
	const parents = log.entries
		.filter((entry) => entry.watch)
		.map((entry) => parentFolders(entry.from).pop())
		.filter((path): path is string => path !== undefined);
	log.emptiedFolders = ops.emptyFolders([...new Set(parents)]);
	try {
		await changed();
	} catch {
		// Reported through the log shown in the window.
	}
}

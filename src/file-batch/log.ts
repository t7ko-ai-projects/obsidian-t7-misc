// The record of a batch: what was done, what was not, and whether files have
// come back at their old paths. Pure, no Obsidian API.

import type { CheckedOperation, FileInfo, Operation } from "./plan";

export type EntryStatus = "pending" | "running" | "done" | "failed";
export type BatchState =
	"running" | "completed" | "cancelled" | "failed" | "interrupted";

export interface LogEntry extends Operation {
	status: EntryStatus;
	error: string | null;
	/** Size and time before the operation, to recognize a restored old copy. */
	info: FileInfo | null;
	/** The file left `from`, so nothing should be there any more. */
	watch: boolean;
}

export interface BatchLog {
	id: string;
	started: number;
	finished: number | null;
	/** The sync session the batch ran in, or was last checked in. */
	session: string;
	state: BatchState;
	entries: LogEntry[];
	emptiedFolders: string[];
	/** Time of the last check for files that came back. */
	checkedAt: number | null;
	/** Old paths at which a file was found by that check. */
	reappeared: string[];
}

export function createLog(
	operations: readonly CheckedOperation[],
	session: string,
	now: number,
): BatchLog {
	return {
		id: `${now.toString(36)}`,
		started: now,
		finished: null,
		session,
		state: "running",
		entries: operations.map((op) => ({
			kind: op.kind,
			from: op.from,
			to: op.to,
			status: "pending",
			error: null,
			info: op.info,
			watch: false,
		})),
		emptiedFolders: [],
		checkedAt: null,
		reappeared: [],
	};
}

function isLog(value: unknown): value is BatchLog {
	const log = value as Partial<BatchLog> | null;
	return (
		typeof log === "object" &&
		log !== null &&
		typeof log.id === "string" &&
		typeof log.started === "number" &&
		typeof log.session === "string" &&
		typeof log.state === "string" &&
		Array.isArray(log.entries) &&
		log.entries.every(
			(entry) =>
				typeof entry === "object" &&
				entry !== null &&
				typeof entry.from === "string" &&
				typeof entry.status === "string",
		) &&
		Array.isArray(log.emptiedFolders) &&
		Array.isArray(log.reappeared)
	);
}

export function serializeLogs(logs: readonly BatchLog[]): string {
	return JSON.stringify({ version: 1, logs }, null, "\t");
}

/** Throws when the text is not a log file, so that it is never overwritten. */
export function parseLogs(text: string): BatchLog[] {
	const data = JSON.parse(text) as { version?: unknown; logs?: unknown };
	if (data?.version !== 1 || !Array.isArray(data.logs)) {
		throw new Error("Unknown log file format");
	}
	const logs = data.logs as unknown[];
	if (!logs.every(isLog)) {
		throw new Error("Damaged entry in the log file");
	}
	return logs;
}

/**
 * A batch still "running" when the logs are loaded was cut off (Obsidian
 * closed). Works out from the vault whether its current operation happened.
 */
export function settleInterrupted(
	log: BatchLog,
	exists: (path: string) => boolean,
	now: number,
): boolean {
	if (log.state !== "running") {
		return false;
	}
	log.state = "interrupted";
	log.finished = now;
	for (const entry of log.entries) {
		if (entry.status !== "running") {
			continue;
		}
		const gone = !exists(entry.from);
		if (gone && (entry.to === null || exists(entry.to))) {
			entry.status = "done";
			entry.watch = true;
		} else if (gone) {
			entry.status = "failed";
			entry.error = "Interrupted; the file is at neither path.";
		} else {
			entry.status = "pending";
		}
	}
	return true;
}

/** Old paths of moved and deleted files where a file exists again. */
export function findReappeared(
	log: BatchLog,
	exists: (path: string) => boolean,
): string[] {
	return log.entries
		.filter((entry) => entry.watch && exists(entry.from))
		.map((entry) => entry.from);
}

/** Something was deliberately renamed to `path`: it is no restored copy. */
export function stopWatching(logs: BatchLog[], path: string): boolean {
	let changed = false;
	for (const log of logs) {
		for (const entry of log.entries) {
			if (entry.watch && entry.from === path) {
				entry.watch = false;
				log.reappeared = log.reappeared.filter((p) => p !== path);
				changed = true;
			}
		}
	}
	return changed;
}

/** Nothing left to do or to look at once its check has come out clean. */
export function canDrop(log: BatchLog): boolean {
	return (
		log.reappeared.length === 0 &&
		log.entries.every((entry) => entry.status === "done")
	);
}

/** Operations never started, in the input format; null when there are none. */
export function remainingJson(log: BatchLog): string | null {
	const pending = log.entries.filter((entry) => entry.status === "pending");
	if (pending.length === 0) {
		return null;
	}
	return JSON.stringify(
		{
			version: 1,
			moves: pending
				.filter((entry) => entry.kind === "move")
				.map(({ from, to }) => ({ from, to })),
			deletes: pending
				.filter((entry) => entry.kind === "delete")
				.map((entry) => entry.from),
		},
		null,
		2,
	);
}

export function describeOperation(op: Operation): string {
	return op.to === null ? op.from : `${op.from} -> ${op.to}`;
}

const STATE_TEXT: Record<BatchState, string> = {
	running: "Running",
	completed: "Completed",
	cancelled: "Cancelled",
	failed: "Stopped by an error",
	interrupted: "Interrupted (Obsidian or the plugin was closed)",
};

/** "Cancelled: 3 done, 0 failed, 2 not attempted." */
export function summarize(log: BatchLog): string {
	const count = (status: EntryStatus): number =>
		log.entries.filter((entry) => entry.status === status).length;
	return `${STATE_TEXT[log.state]}: ${count("done")} done, ${count("failed")} failed, ${count("pending") + count("running")} not attempted.`;
}

export function reportText(log: BatchLog): string {
	const lines = [
		`File operations started ${new Date(log.started).toLocaleString()}`,
		summarize(log),
	];
	const section = (title: string, items: string[]): void => {
		if (items.length > 0) {
			lines.push("", `${title} (${items.length}):`);
			lines.push(...items.map((item) => `- ${item}`));
		}
	};
	const list = (status: EntryStatus): string[] =>
		log.entries
			.filter((entry) => entry.status === status)
			.map(
				(entry) =>
					`${entry.kind}: ${describeOperation(entry)}${entry.error ? ` (${entry.error})` : ""}`,
			);
	section("Completed", list("done"));
	section("Failed", list("failed"));
	section("Not attempted", list("pending"));
	section("Folders left empty", log.emptiedFolders);
	section("Came back at the old path", log.reappeared);
	if (log.state !== "completed" && log.state !== "running") {
		lines.push("", "Completed operations were not undone.");
	}
	return lines.join("\n");
}

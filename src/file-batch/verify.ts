// Decides when a batch can be checked for files that came back, and what
// happens to its log then. Pure, no Obsidian API.

import type { SyncPhase } from "./livesync";
import { canDrop, findReappeared, type BatchLog } from "./log";

/** Ticks in a row a phase must last: a sync may be between two of its steps. */
export const STABLE_TICKS = 2;
/** Without LiveSync: it may still be loading right after a start. */
export const ABSENT_TICKS = 6;

export type CheckKind = "none" | "early" | "final";

/** Turns the phase seen at each tick into the check that is possible now. */
export class CheckTimer {
	private phase: SyncPhase | null = null;
	private ticks = 0;

	next(phase: SyncPhase): CheckKind {
		this.ticks = phase === this.phase ? this.ticks + 1 : 1;
		this.phase = phase;
		switch (phase) {
			case "synced":
				return this.ticks >= STABLE_TICKS ? "final" : "early";
			case "absent":
				return this.ticks >= ABSENT_TICKS ? "final" : "none";
			case "scanned":
				return "early";
			case "unknown":
				// The state cannot be read, so the logs are never dropped.
				return this.ticks >= ABSENT_TICKS ? "early" : "none";
			default:
				return "none";
		}
	}
}

export interface CheckResult {
	/** Logs to keep. */
	logs: BatchLog[];
	/** Logs that came out clean and are done with. */
	dropped: BatchLog[];
	/** Files newly found back at their old paths. */
	found: string[];
	changed: boolean;
}

/**
 * Checks the batches run in an earlier session. An early check only reports.
 * The final one, after a restart and a sync, drops the clean ones; the others
 * are checked again after the next restart and sync.
 */
export function checkLogs(
	logs: readonly BatchLog[],
	session: string,
	kind: CheckKind,
	exists: (path: string) => boolean,
	now: number,
): CheckResult {
	const result: CheckResult = {
		logs: [],
		dropped: [],
		found: [],
		changed: false,
	};
	for (const log of logs) {
		if (
			kind === "none" ||
			log.session === session ||
			log.state === "running"
		) {
			result.logs.push(log);
			continue;
		}
		const back = findReappeared(log, exists);
		const known = new Set(log.reappeared);
		const news = back.filter((path) => !known.has(path));
		result.found.push(...news);
		if (news.length > 0 || back.length !== known.size) {
			log.reappeared = back;
			log.checkedAt = now;
			result.changed = true;
		}
		if (kind === "final") {
			log.checkedAt = now;
			log.session = session;
			result.changed = true;
			if (canDrop(log)) {
				result.dropped.push(log);
				continue;
			}
		}
		result.logs.push(log);
	}
	return result;
}

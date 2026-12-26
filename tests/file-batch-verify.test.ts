import { test } from "node:test";
import assert from "node:assert/strict";
import {
	currentSession,
	syncPhase,
	type SyncPhase,
} from "../src/file-batch/livesync";
import {
	createLog,
	parseLogs,
	serializeLogs,
	settleInterrupted,
	stopWatching,
	type BatchLog,
	type EntryStatus,
} from "../src/file-batch/log";
import { checkLogs, CheckTimer } from "../src/file-batch/verify";

function makeLog(status: EntryStatus = "done"): BatchLog {
	const base = { errors: [], warnings: [], skipped: null, info: null };
	const log = createLog(
		[
			{ ...base, kind: "move", from: "a.md", to: "x/a.md" },
			{ ...base, kind: "delete", from: "b.md", to: null },
		],
		"old",
		1,
	);
	log.state = "completed";
	for (const entry of log.entries) {
		entry.status = status;
		entry.watch = status === "done";
	}
	return log;
}

const nothing = (): boolean => false;

test("logs are dropped only by the final check of a later session", () => {
	assert.equal(
		checkLogs([makeLog()], "old", "final", nothing, 5).logs.length,
		1,
	);
	assert.equal(
		checkLogs([makeLog()], "new", "none", nothing, 5).logs.length,
		1,
	);
	assert.equal(
		checkLogs([makeLog()], "new", "early", nothing, 5).logs.length,
		1,
	);
	const result = checkLogs([makeLog()], "new", "final", nothing, 5);
	assert.equal(result.logs.length, 0);
	assert.equal(result.dropped.length, 1);
});

test("files that came back are reported once and keep the log", () => {
	const log = makeLog();
	const back = (path: string): boolean => path === "b.md";
	const early = checkLogs([log], "new", "early", back, 5);
	assert.deepEqual(early.found, ["b.md"]);
	const final = checkLogs(early.logs, "new", "final", back, 6);
	assert.deepEqual(final.found, []);
	assert.equal(final.logs.length, 1);
	assert.deepEqual(log.reappeared, ["b.md"]);
	// Cleaned up by the user: gone after the next restart and sync.
	assert.equal(checkLogs([log], "new", "final", nothing, 7).logs.length, 1);
	assert.equal(checkLogs([log], "later", "final", nothing, 8).logs.length, 0);
});

test("logs with unfinished operations are never dropped", () => {
	const log = makeLog("pending");
	assert.equal(checkLogs([log], "new", "final", nothing, 5).logs.length, 1);
});

test("a deliberate rename back is not a file that came back", () => {
	const log = makeLog();
	assert.equal(stopWatching([log], "a.md"), true);
	assert.equal(stopWatching([log], "other.md"), false);
	const result = checkLogs([log], "new", "final", (p) => p === "a.md", 5);
	assert.equal(result.dropped.length, 1);
});

test("the final check waits for a steady state", () => {
	const kinds = (phases: SyncPhase[]): string[] => {
		const timer = new CheckTimer();
		return phases.map((phase) => timer.next(phase));
	};
	assert.deepEqual(kinds(["starting", "scanned", "synced", "synced"]), [
		"none",
		"early",
		"early",
		"final",
	]);
	assert.deepEqual(kinds(["synced", "scanned", "synced"]), [
		"early",
		"early",
		"early",
	]);
	const absent = kinds(new Array<SyncPhase>(6).fill("absent"));
	assert.deepEqual(absent.slice(4), ["none", "final"]);
	assert.equal(
		kinds(new Array<SyncPhase>(50).fill("unknown")).at(-1),
		"early",
	);
});

function liveSync(ready: boolean, status: string, queued = 0): object {
	return {
		core: {
			services: {
				appLifecycle: { isReady: () => ready },
				replicator: {
					replicationStatics: { value: { syncStatus: status } },
				},
				replication: { storageApplyingCount: { value: queued } },
			},
		},
	};
}

test("syncPhase reads LiveSync's state and survives a changed one", () => {
	assert.equal(syncPhase(null), "absent");
	assert.equal(syncPhase({}), "unknown");
	assert.equal(syncPhase(liveSync(false, "COMPLETED")), "starting");
	assert.equal(syncPhase(liveSync(true, "NOT_CONNECTED")), "scanned");
	assert.equal(syncPhase(liveSync(true, "ERRORED")), "scanned");
	assert.equal(syncPhase(liveSync(true, "COMPLETED", 2)), "scanned");
	assert.equal(syncPhase(liveSync(true, "COMPLETED")), "synced");
});

test("a session lasts until Obsidian or LiveSync restarts", () => {
	const window = {};
	const plugin = {};
	const id = currentSession(window, plugin, 1);
	assert.equal(currentSession(window, plugin, 2), id);
	assert.equal(currentSession(window, null, 3), id);
	assert.notEqual(currentSession(window, {}, 4), id);
	assert.notEqual(currentSession({}, plugin, 5), id);
});

test("an interrupted batch is settled from what the vault shows", () => {
	const cut = (): BatchLog => {
		const log = makeLog("pending");
		log.state = "running";
		(log.entries[0] as { status: string }).status = "running";
		return log;
	};
	const moved = cut();
	settleInterrupted(moved, (p) => p === "x/a.md", 9);
	assert.equal(moved.state, "interrupted");
	assert.equal(moved.entries[0]?.status, "done");
	const untouched = cut();
	settleInterrupted(untouched, (p) => p === "a.md", 9);
	assert.equal(untouched.entries[0]?.status, "pending");
	const lost = cut();
	settleInterrupted(lost, nothing, 9);
	assert.equal(lost.entries[0]?.status, "failed");
});

test("the log file survives a round trip and damage is noticed", () => {
	const logs = [makeLog()];
	assert.deepEqual(parseLogs(serializeLogs(logs)), logs);
	assert.throws(() => parseLogs('{"version":1,"logs":[{}]}'), /Damaged/);
	assert.throws(() => parseLogs("{}"), /Unknown/);
});

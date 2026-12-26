import { test } from "node:test";
import assert from "node:assert/strict";
import type { App } from "obsidian";
import { FileBatchFeature } from "../src/file-batch/file-batch";
import {
	createLog,
	remainingJson,
	reportText,
	type BatchLog,
} from "../src/file-batch/log";
import { obsidianOps, vaultView } from "../src/file-batch/ops";
import { checkPlan, runnable, type Operation } from "../src/file-batch/plan";
import { PAUSE_MS, runBatch } from "../src/file-batch/runner";
import type T7MiscPlugin from "../src/main";
import { FakeApp } from "./helpers/fake-app";

const move = (from: string, to: string): Operation => ({
	kind: "move",
	from,
	to,
});
const del = (from: string): Operation => ({ kind: "delete", from, to: null });

const PLAN = [
	move("In/a.md", "New/Sub/a.md"),
	move("In/b.md", "New/b.md"),
	del("In/c.md"),
];
const FILES = ["In/a.md", "In/b.md", "In/c.md"];

function start(app: FakeApp, plan = PLAN): BatchLog {
	return createLog(
		runnable(checkPlan(plan, vaultView(app as unknown as App))),
		"s1",
		1,
	);
}

async function run(
	app: FakeApp,
	log: BatchLog,
	extra: Partial<Parameters<typeof runBatch>[1]> = {},
): Promise<number[]> {
	const waits: number[] = [];
	await runBatch(log, {
		ops: obsidianOps(app as unknown as App),
		isCancelled: () => false,
		changed: () => Promise.resolve(),
		wait: (ms) => {
			waits.push(ms);
			return Promise.resolve();
		},
		now: () => 2,
		...extra,
	});
	return waits;
}

const statuses = (log: BatchLog): string[] => log.entries.map((e) => e.status);

test("operations run one at a time, in order, with pauses", async () => {
	const app = new FakeApp(FILES);
	const log = start(app);
	const waits = await run(app, log);
	assert.deepEqual(app.calls, [
		"folder New",
		"folder New/Sub",
		"move In/a.md -> New/Sub/a.md",
		"move In/b.md -> New/b.md",
		"delete In/c.md",
	]);
	assert.equal(app.maxActive, 1);
	assert.deepEqual(waits, [PAUSE_MS, PAUSE_MS]);
	assert.equal(log.state, "completed");
	assert.deepEqual(log.emptiedFolders, ["In"]);
	assert.equal(remainingJson(log), null);
});

test("cancelling stops between operations", async () => {
	const app = new FakeApp(FILES);
	const log = start(app);
	await run(app, log, {
		// Cancelled while the first operation is running.
		isCancelled: () => app.calls.some((call) => call.startsWith("move")),
	});
	assert.equal(log.state, "cancelled");
	assert.deepEqual(statuses(log), ["done", "pending", "pending"]);
	assert.deepEqual(JSON.parse(remainingJson(log) ?? ""), {
		version: 1,
		moves: [{ from: "In/b.md", to: "New/b.md" }],
		deletes: ["In/c.md"],
	});
	assert.match(reportText(log), /Cancelled: 1 done, 0 failed, 2 not att/);
	assert.match(reportText(log), /not undone/);
});

test("a failing operation stops the batch", async () => {
	const app = new FakeApp(FILES);
	app.failOn = "move In/b.md -> New/b.md";
	const log = start(app);
	await run(app, log);
	assert.equal(log.state, "failed");
	assert.deepEqual(statuses(log), ["done", "failed", "pending"]);
	assert.match(log.entries[1]?.error ?? "", /Simulated failure/);
	assert.equal(app.items.has("In/c.md"), true);
	// Only what was never attempted is offered again.
	assert.deepEqual(JSON.parse(remainingJson(log) ?? ""), {
		version: 1,
		moves: [],
		deletes: ["In/c.md"],
	});
});

test("source and destination are checked again before each operation", async () => {
	const gone = new FakeApp(FILES);
	const goneLog = start(gone);
	gone.items.delete("In/a.md");
	await run(gone, goneLog);
	assert.deepEqual(statuses(goneLog), ["failed", "pending", "pending"]);
	assert.deepEqual(gone.calls, []);

	const taken = new FakeApp(FILES);
	const takenLog = start(taken);
	taken.addFile("new/B.md");
	await run(taken, takenLog);
	assert.match(takenLog.entries[1]?.error ?? "", /destination exists now/);
	assert.equal(
		taken.calls.some((c) => c.includes("In/b.md")),
		false,
	);
});

test("nothing is attempted when the log cannot be saved", async () => {
	const app = new FakeApp(FILES);
	const log = start(app);
	await run(app, log, { changed: () => Promise.reject(new Error("disk")) });
	assert.deepEqual(app.calls, []);
	assert.equal(log.state, "failed");
	assert.match(reportText(log), /could not be saved \(disk\)/);
});

function feature(app: FakeApp): FileBatchFeature {
	(globalThis as { window?: unknown }).window = {
		setTimeout: (callback: () => void) => setImmediate(callback),
	};
	return new FileBatchFeature({
		app,
		manifest: { id: "x", dir: ".obsidian/plugins/x" },
	} as unknown as T7MiscPlugin);
}

test("execute saves the log and refuses a second batch meanwhile", async () => {
	const app = new FakeApp(FILES);
	const batch = feature(app);
	const first = batch.execute(PLAN, () => undefined);
	await assert.rejects(
		batch.execute(PLAN, () => undefined),
		/still running/,
	);
	assert.equal(await first, null);
	assert.equal(batch.isRunning, false);
	const saved = app.written.get(".obsidian/plugins/x/file-batches.json");
	assert.match(saved ?? "", /"state": "completed"/);
});

test("execute changes nothing when the plan has become invalid", async () => {
	const app = new FakeApp(FILES);
	app.addFile("New/b.md");
	const batch = feature(app);
	const refused = await batch.execute(PLAN, () => undefined);
	assert.equal(refused?.length, 3);
	assert.deepEqual(app.calls, []);
	assert.equal(batch.logs.length, 0);
	assert.equal(batch.isRunning, false);
});

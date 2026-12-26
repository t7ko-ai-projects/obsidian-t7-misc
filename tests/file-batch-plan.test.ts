import { test } from "node:test";
import assert from "node:assert/strict";
import type { App } from "obsidian";
import { deletionNote, vaultView } from "../src/file-batch/ops";
import {
	checkPlan,
	hasErrors,
	parsePlan,
	runnable,
	type CheckedOperation,
} from "../src/file-batch/plan";
import { FakeApp } from "./helpers/fake-app";

function parseErrors(value: unknown): string {
	const text = typeof value === "string" ? value : JSON.stringify(value);
	const result = parsePlan(text);
	return result.ok ? "" : result.errors.join("\n");
}

const FILES = ["In/a.md", "In/b.md", "In/img/фото 1.jpg", "Out/taken.md"];

function dryRun(
	plan: { moves?: [string, string][]; deletes?: string[] },
	app = new FakeApp(FILES),
): CheckedOperation[] {
	const parsed = parsePlan(
		JSON.stringify({
			version: 1,
			moves: (plan.moves ?? []).map(([from, to]) => ({ from, to })),
			deletes: plan.deletes ?? [],
		}),
	);
	assert.ok(parsed.ok);
	const checked = checkPlan(
		parsed.operations,
		vaultView(app as unknown as App),
	);
	assert.deepEqual(app.calls, [], "a dry run changes nothing");
	return checked;
}

function moveErrors(from: string, to: string): string {
	return dryRun({ moves: [[from, to]] })
		.flatMap((op) => op.errors)
		.join("\n");
}

test("parsePlan reads the format, also inside a code fence", () => {
	const json = '{"version":1,"deletes":["In/a.md"]}';
	for (const text of [
		json,
		`\ufeff${json}`,
		`\`\`\`json\r\n${json}\r\n\`\`\``,
	]) {
		assert.deepEqual(parsePlan(text), {
			ok: true,
			operations: [{ kind: "delete", from: "In/a.md", to: null }],
		});
	}
});

test("parsePlan rejects malformed input", () => {
	assert.match(parseErrors(""), /Paste/);
	assert.match(parseErrors("{oops"), /Not valid JSON/);
	assert.match(parseErrors([]), /must be an object/);
	assert.match(parseErrors({ deletes: ["a.md"] }), /"version" is missing/);
	assert.match(parseErrors({ version: 2 }), /Unsupported version 2/);
	assert.match(parseErrors({ version: "1" }), /Unsupported version "1"/);
	assert.match(parseErrors({ version: 1 }), /no moves and no deletions/);
	assert.match(parseErrors({ version: 1, moves: {} }), /must be an array/);
	assert.match(parseErrors({ version: 1, moves: null }), /must be an array/);
	assert.match(parseErrors({ version: 1, deletes: [3] }), /must be text/);
	assert.match(
		parseErrors({ version: 1, moves: [{ from: "a.md" }] }),
		/must both be text/,
	);
	// A misspelled field must not silently do nothing.
	assert.match(
		parseErrors({ version: 1, delete: ["a.md"] }),
		/unknown field "delete"/,
	);
	assert.match(
		parseErrors({ version: 1, moves: [{ from: "a", to: "b", x: 1 }] }),
		/unknown field "x"/,
	);
});

test("a valid plan passes and runs moves before deletions", () => {
	const checked = dryRun({
		moves: [
			["In/img/фото 1.jpg", "New/Папка/фото 1.jpg"],
			["In/a.md", "In/renamed.md"],
		],
		deletes: ["In/b.md"],
	});
	assert.equal(hasErrors(checked), false);
	assert.deepEqual(
		runnable([...checked].reverse()).map((op) => op.kind),
		["move", "move", "delete"],
	);
	assert.deepEqual(checked[0]?.info, { size: 10, mtime: 1000 });
});

test("unsafe paths are rejected", () => {
	const bad: [string, RegExp][] = [
		["", /empty/],
		["/x.md", /relative/],
		["C:/x.md", /relative/],
		["../x.md", /segments/],
		["In/../../x.md", /segments/],
		["In//x.md", /empty folder/],
		["In\\x.md", /must use/],
		["In/", /folder/],
		[".obsidian/x.md", /configuration/],
		[".OBSIDIAN/x.md", /configuration/],
	];
	for (const [path, pattern] of bad) {
		assert.match(moveErrors("In/a.md", path), pattern, path);
		assert.match(
			dryRun({ deletes: [path] })[0]?.errors.join() ?? "",
			pattern,
			path,
		);
	}
});

test("destination names must work on Windows and Android", () => {
	for (const name of ["a?.md", "a:b.md", "CON.md", ".hidden.md", " a.md"]) {
		assert.notEqual(moveErrors("In/a.md", `Out/${name}`), "", name);
	}
	assert.match(moveErrors("In/a.md", "Out./a.md"), /ends with a dot/);
	assert.match(moveErrors("In/a.md", `${"ж".repeat(130)}.md`), /too long/);
	assert.match(moveErrors("In/a.md", "Out/a"), /no file extension/);
});

test("sources must be existing files", () => {
	assert.match(moveErrors("In/none.md", "Out/n.md"), /not found/);
	assert.match(moveErrors("in/A.md", "Out/n.md"), /the vault has "In\/a.md"/);
	assert.match(moveErrors("In/none.md", "Out/taken.md"), /moved already/);
	assert.match(moveErrors("In/img", "Out/img.md"), /This is a folder/);
});

test("destinations are never overwritten", () => {
	assert.match(moveErrors("In/a.md", "Out/taken.md"), /already exists/);
	assert.match(moveErrors("In/a.md", "Out/TAKEN.md"), /already exists/);
	assert.match(moveErrors("In/a.md", "In/a.md"), /are the same/);
	assert.match(moveErrors("In/a.md", "Out/taken.md/a.md"), /not a folder/);
	assert.match(moveErrors("In/a.md", "out/a.md"), /already exists as "Out"/);
});

test("a rename that only changes case is skipped, not an error", () => {
	const checked = dryRun({
		moves: [["In/a.md", "In/A.md"]],
		deletes: ["In/b.md"],
	});
	assert.equal(hasErrors(checked), false);
	assert.match(checked[0]?.skipped ?? "", /case/);
	assert.deepEqual(
		runnable(checked).map((op) => op.from),
		["In/b.md"],
	);
});

test("conflicts inside the plan are found", () => {
	const errors = (plan: Parameters<typeof dryRun>[0]): string =>
		dryRun(plan)
			.flatMap((op) => op.errors)
			.join("\n");
	assert.match(errors({ deletes: ["In/a.md", "In/a.md"] }), /more than once/);
	assert.match(
		errors({ moves: [["In/a.md", "x.md"]], deletes: ["In/a.md"] }),
		/both moving and deletion/,
	);
	assert.match(
		errors({
			moves: [
				["In/a.md", "New/x.md"],
				["In/b.md", "New/X.md"],
			],
		}),
		/same destination/,
	);
	assert.match(
		errors({
			moves: [
				["In/a.md", "In/b.md"],
				["In/b.md", "x.md"],
			],
		}),
		/source of another operation/,
	);
	assert.match(
		errors({
			moves: [
				["In/a.md", "New/x.md"],
				["In/b.md", "New/x.md/y.md"],
			],
		}),
		/as a folder/,
	);
	assert.match(
		errors({
			moves: [
				["In/a.md", "New/x.md"],
				["In/b.md", "new/y.md"],
			],
		}),
		/different upper and lower case/,
	);
});

test("deleting a file that is still linked gives a warning", () => {
	const app = new FakeApp(FILES);
	app.metadataCache.resolvedLinks = {
		"In/a.md": { "In/img/фото 1.jpg": 1 },
		"In/b.md": { "In/img/фото 1.jpg": 2 },
	};
	const [photo] = dryRun({ deletes: ["In/img/фото 1.jpg", "In/b.md"] }, app);
	assert.deepEqual(photo?.errors, []);
	assert.match(photo?.warnings.join() ?? "", /from 1 note\(s\): In\/a.md/);
});

test("the preview says what the deletion setting does", () => {
	const app = new FakeApp([]);
	const note = () => deletionNote(app as unknown as App);
	assert.equal(note().permanent, false);
	app.config.trashOption = "none";
	assert.equal(note().permanent, true);
	assert.match(note().text, /permanently/);
});

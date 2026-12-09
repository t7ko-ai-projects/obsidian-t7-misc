import { test } from "node:test";
import assert from "node:assert/strict";
import {
	caseNameProblem,
	caseNotePath,
	cleanFolder,
	templatePathCandidates,
} from "../src/cases/names";
import { DEFAULT_SETTINGS, normalizeSettings } from "../src/settings";

test("caseNameProblem accepts ordinary names", () => {
	assert.equal(caseNameProblem("Fix the roof"), null);
	assert.equal(caseNameProblem("2026-12 taxes (draft)"), null);
});

test("caseNameProblem refuses empty, forbidden characters and a leading dot", () => {
	assert.equal(caseNameProblem(""), "Enter a name.");
	for (const bad of [
		"a/b",
		"a\\b",
		"a:b",
		"a?",
		"a#b",
		"a|b",
		"[a]",
		"a^b",
	]) {
		assert.ok(caseNameProblem(bad), bad);
	}
	assert.ok(caseNameProblem(".hidden"));
});

test("cleanFolder normalizes slashes and spaces", () => {
	assert.equal(cleanFolder("/A/B/"), "A/B");
	assert.equal(cleanFolder("A\\B"), "A/B");
	assert.equal(cleanFolder(" A / B "), "A/B");
	assert.equal(cleanFolder("/"), "");
});

test("caseNotePath puts the note in the folder or at the root", () => {
	assert.equal(caseNotePath("/A/B", "x"), "A/B/x.md");
	assert.equal(caseNotePath("", "x"), "x.md");
});

test("templatePathCandidates adds .md when missing", () => {
	assert.deepEqual(templatePathCandidates("/tpl"), ["tpl.md", "tpl"]);
	assert.deepEqual(templatePathCandidates("T/tpl.md"), ["T/tpl.md"]);
	assert.deepEqual(templatePathCandidates(" "), []);
});

test("normalizeSettings reads the case settings", () => {
	assert.equal(DEFAULT_SETTINGS.caseTemplate, "");
	const settings = normalizeSettings({
		casesFolder: " X/Y ",
		caseTemplate: "/t1",
		simpleCaseTemplate: 5,
	});
	assert.equal(settings.casesFolder, "X/Y");
	assert.equal(settings.caseTemplate, "/t1");
	assert.equal(settings.simpleCaseTemplate, "");
});

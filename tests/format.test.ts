import { test } from "node:test";
import assert from "node:assert/strict";
import {
	describeImage,
	embedAtCursor,
	findEmbeds,
	formatBytes,
	isImageExtension,
} from "../src/image-size/format";
import { DEFAULT_SETTINGS, normalizeSettings } from "../src/settings";

test("formatBytes uses binary units like Windows Explorer", () => {
	assert.equal(formatBytes(0), "0 B");
	assert.equal(formatBytes(812), "812 B");
	assert.equal(formatBytes(1024), "1.0 KB");
	assert.equal(formatBytes(4300), "4.2 KB");
	assert.equal(formatBytes(15 * 1024 + 300), "15.3 KB");
	assert.equal(formatBytes(312 * 1024), "312 KB");
	assert.equal(formatBytes(2.3 * 1024 * 1024), "2.3 MB");
	assert.equal(formatBytes(1.05 * 1024 ** 3), "1.05 GB");
	assert.equal(formatBytes(-1), "?");
	assert.equal(formatBytes(Number.NaN), "?");
});

test("isImageExtension is case-insensitive", () => {
	assert.ok(isImageExtension("PNG"));
	assert.ok(isImageExtension("jpeg"));
	assert.ok(!isImageExtension("md"));
	assert.ok(!isImageExtension("pdf"));
});

test("findEmbeds reads wiki and markdown embeds", () => {
	const line =
		'a ![[photo.jpg|300]] b ![alt](<sub dir/pic%201.png> "t") ![](https://x/y.png) ![[note#head]]';
	const embeds = findEmbeds(line);
	assert.deepEqual(
		embeds.map((e) => e.target),
		["photo.jpg", "sub dir/pic 1.png", "note"],
	);
	const first = embeds[0];
	assert.ok(first);
	assert.equal(line.slice(first.from, first.to), "![[photo.jpg|300]]");
});

test("findEmbeds ignores plain links", () => {
	assert.deepEqual(findEmbeds("[[photo.jpg]] [x](y.png)"), []);
});

test("embedAtCursor picks the embed under or just after the cursor", () => {
	const line = "![[a.png]] text ![[b.png]]";
	assert.equal(embedAtCursor(line, 3)?.target, "a.png");
	assert.equal(embedAtCursor(line, 10)?.target, "a.png");
	assert.equal(embedAtCursor(line, line.length)?.target, "b.png");
	assert.equal(embedAtCursor(line, 13), null);
});

test("embedAtCursor falls back to the only embed on the line", () => {
	assert.equal(embedAtCursor("see ![[a.png]] here", 0)?.target, "a.png");
	assert.equal(embedAtCursor("no embeds here", 3), null);
});

test("describeImage adds dimensions only when known", () => {
	assert.equal(describeImage("a.png", 2048, null), "a.png: 2.0 KB");
	assert.equal(
		describeImage("a.png", 2048, { width: 40, height: 30 }),
		"a.png: 2.0 KB, 40 \u00d7 30",
	);
	assert.equal(
		describeImage("a.svg", 2048, { width: 0, height: 0 }),
		"a.svg: 2.0 KB",
	);
});

test("normalizeSettings keeps valid values and drops the rest", () => {
	assert.deepEqual(normalizeSettings(null), DEFAULT_SETTINGS);
	assert.deepEqual(
		normalizeSettings({
			explorerSizes: "all",
			warnAboveKb: 250.7,
			statusBar: false,
			hoverTooltip: "yes",
		}),
		{
			...DEFAULT_SETTINGS,
			explorerSizes: "all",
			warnAboveKb: 250,
			statusBar: false,
		},
	);
	assert.deepEqual(
		normalizeSettings({ explorerSizes: "bogus", warnAboveKb: -5 }),
		DEFAULT_SETTINGS,
	);
});

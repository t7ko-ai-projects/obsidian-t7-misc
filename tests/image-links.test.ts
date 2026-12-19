import { test } from "node:test";
import assert from "node:assert/strict";
import { cutRange, embedForWidget } from "../src/image-links/link-text";

test("embedForWidget picks the embed at or nearest to the widget", () => {
	const line = "![[a.png]] text ![[b.png]]";
	assert.equal(embedForWidget(line, 0, null)?.target, "a.png");
	assert.equal(embedForWidget(line, 25, null)?.target, "b.png");
	assert.equal(embedForWidget("no embeds", 0, null), null);
});

test("embedForWidget prefers the embed with the widget's target", () => {
	const line = "![[a.png]] ![[Folder/B.png|200]]";
	const span = embedForWidget(line, 0, "folder/b.png");
	assert.equal(span?.target, "Folder/B.png");
	assert.equal(line.slice(span?.from, span?.to), "![[Folder/B.png|200]]");
	// Unknown target: fall back to the nearest.
	assert.equal(embedForWidget(line, 0, "c.png")?.target, "a.png");
});

test("embedForWidget handles markdown embeds", () => {
	const line = "see ![x](img/c.png)";
	const span = embedForWidget(line, 4, "img/c.png");
	assert.equal(line.slice(span?.from, span?.to), "![x](img/c.png)");
});

test("cutRange removes a lone embed with its line", () => {
	// "one\n![[a.png]]\ntwo": the embed line starts at 4; doc length 18.
	const span = { target: "a.png", from: 0, to: 10 };
	assert.deepEqual(cutRange({ text: "![[a.png]]", from: 4 }, 18, span), {
		from: 4,
		to: 15,
	});
	// Last line: takes the line break before it.
	assert.deepEqual(cutRange({ text: "![[a.png]]", from: 4 }, 14, span), {
		from: 3,
		to: 14,
	});
	// Only line.
	assert.deepEqual(cutRange({ text: "![[a.png]]", from: 0 }, 10, span), {
		from: 0,
		to: 10,
	});
});

test("cutRange inside text keeps single spaces", () => {
	const text = "a ![[x.png]] b";
	const span = { target: "x.png", from: 2, to: 12 };
	const r = cutRange({ text, from: 0 }, text.length, span);
	assert.equal(text.slice(0, r.from) + text.slice(r.to), "a b");
	const tail = "a ![[x.png]]";
	const r2 = cutRange({ text: tail, from: 0 }, tail.length, span);
	assert.equal(tail.slice(0, r2.from) + tail.slice(r2.to), "a");
	const head = "![[x.png]] b";
	const r3 = cutRange({ text: head, from: 0 }, head.length, {
		...span,
		from: 0,
		to: 10,
	});
	assert.equal(head.slice(0, r3.from) + head.slice(r3.to), " b");
});

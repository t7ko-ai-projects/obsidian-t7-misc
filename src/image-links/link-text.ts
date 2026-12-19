import { findEmbeds, type EmbedSpan } from "../image-size/format";

/** Link target as the editor's embed element gives it: no alias, no subpath. */
function cleanTarget(raw: string): string {
	const pipe = raw.indexOf("|");
	const noAlias = pipe >= 0 ? raw.slice(0, pipe) : raw;
	const hash = noAlias.indexOf("#");
	return (hash >= 0 ? noAlias.slice(0, hash) : noAlias).trim().toLowerCase();
}

function distance(span: EmbedSpan, ch: number): number {
	if (ch >= span.from && ch <= span.to) {
		return 0;
	}
	return ch < span.from ? span.from - ch : ch - span.to;
}

/**
 * The embed on `line` that a rendered image near column `ch` stands for.
 * `target` is the link target the rendered element carries, when known: among
 * several embeds on the line, ones with that target win, then the nearest.
 */
export function embedForWidget(
	line: string,
	ch: number,
	target: string | null,
): EmbedSpan | null {
	const spans = findEmbeds(line);
	const wanted = target === null ? "" : cleanTarget(target);
	const named = wanted
		? spans.filter((span) => cleanTarget(span.target) === wanted)
		: [];
	const pool = named.length > 0 ? named : spans;
	let best: EmbedSpan | null = null;
	for (const span of pool) {
		if (best === null || distance(span, ch) < distance(best, ch)) {
			best = span;
		}
	}
	return best;
}

export interface LineInfo {
	/** Line text without its line break. */
	text: string;
	/** Document offset of the line's first character. */
	from: number;
}

/**
 * Document range to delete when the embed is cut. An embed alone on its line
 * takes the whole line with it; otherwise only the embed goes, plus one space
 * before it when spaces would otherwise double up.
 */
export function cutRange(
	line: LineInfo,
	docLength: number,
	span: EmbedSpan,
): { from: number; to: number } {
	const before = line.text.slice(0, span.from);
	const after = line.text.slice(span.to);
	const lineTo = line.from + line.text.length;
	if ((before + after).trim() === "") {
		if (lineTo < docLength) {
			return { from: line.from, to: lineTo + 1 };
		}
		if (line.from > 0) {
			return { from: line.from - 1, to: lineTo };
		}
		return { from: line.from, to: lineTo };
	}
	let from = line.from + span.from;
	if (before.endsWith(" ") && (after === "" || after.startsWith(" "))) {
		from -= 1;
	}
	return { from, to: line.from + span.to };
}

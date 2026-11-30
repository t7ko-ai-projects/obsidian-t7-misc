// Pure helpers for the image-size feature: no Obsidian API, unit-tested.

export const IMAGE_EXTENSIONS: ReadonlySet<string> = new Set([
	"avif",
	"bmp",
	"gif",
	"heic",
	"jpeg",
	"jpg",
	"png",
	"svg",
	"tif",
	"tiff",
	"webp",
]);

export function isImageExtension(extension: string): boolean {
	return IMAGE_EXTENSIONS.has(extension.toLowerCase());
}

/**
 * Human-readable size in binary units, the way Windows Explorer shows it:
 * "812 B", "4.2 KB", "312 KB", "2.3 MB", "1.05 GB".
 */
export function formatBytes(bytes: number): string {
	if (!Number.isFinite(bytes) || bytes < 0) {
		return "?";
	}
	const units = ["B", "KB", "MB", "GB", "TB"];
	let value = bytes;
	let unit = 0;
	while (value >= 1024 && unit < units.length - 1) {
		value /= 1024;
		unit++;
	}
	if (unit === 0) {
		return `${bytes} B`;
	}
	const digits = value >= 100 ? 0 : value >= 10 ? 1 : unit >= 3 ? 2 : 1;
	return `${value.toFixed(digits)} ${units[unit]}`;
}

export interface EmbedSpan {
	/** Link target as written, without alias, size or subpath. */
	target: string;
	from: number;
	to: number;
}

const WIKI_EMBED = /!\[\[([^\]\n]+?)\]\]/g;
const MD_EMBED = /!\[[^\]\n]*\]\(([^)\n]+)\)/g;

function cleanWikiTarget(raw: string): string {
	const pipe = raw.indexOf("|");
	const noAlias = pipe >= 0 ? raw.slice(0, pipe) : raw;
	const hash = noAlias.indexOf("#");
	return (hash >= 0 ? noAlias.slice(0, hash) : noAlias).trim();
}

function cleanMarkdownTarget(raw: string): string | null {
	let target = raw.trim();
	if (target.startsWith("<")) {
		const close = target.indexOf(">");
		target = close > 0 ? target.slice(1, close) : target.slice(1);
	} else {
		// Drop an optional title: ![x](path "title")
		const space = target.search(/\s/);
		if (space > 0) {
			target = target.slice(0, space);
		}
	}
	if (/^[a-z][a-z0-9+.-]*:/i.test(target)) {
		return null; // http:, https:, data:, app: ... not a vault file
	}
	try {
		target = decodeURI(target);
	} catch {
		// keep the raw text
	}
	const hash = target.indexOf("#");
	return (hash >= 0 ? target.slice(0, hash) : target).trim() || null;
}

/** All embeds (`![[...]]` and `![](...)`) on one line, in order. */
export function findEmbeds(line: string): EmbedSpan[] {
	const spans: EmbedSpan[] = [];
	for (const match of line.matchAll(WIKI_EMBED)) {
		const target = cleanWikiTarget(match[1] ?? "");
		if (target) {
			spans.push({
				target,
				from: match.index,
				to: match.index + match[0].length,
			});
		}
	}
	for (const match of line.matchAll(MD_EMBED)) {
		const target = cleanMarkdownTarget(match[1] ?? "");
		if (target) {
			spans.push({
				target,
				from: match.index,
				to: match.index + match[0].length,
			});
		}
	}
	return spans.sort((a, b) => a.from - b.from);
}

/**
 * The embed the cursor is on: the one whose text contains `ch` (its end
 * included, since the cursor sits right after a pasted embed), otherwise the
 * only embed on the line, otherwise null.
 */
export function embedAtCursor(line: string, ch: number): EmbedSpan | null {
	const spans = findEmbeds(line);
	const hit = spans.find((span) => ch >= span.from && ch <= span.to);
	if (hit) {
		return hit;
	}
	return spans.length === 1 ? (spans[0] ?? null) : null;
}

/** "name.png: 2.3 MB, 4000 x 3000" (dimensions only when known). */
export function describeImage(
	name: string,
	bytes: number,
	dimensions: { width: number; height: number } | null,
): string {
	const size = formatBytes(bytes);
	const dims =
		dimensions && dimensions.width > 0 && dimensions.height > 0
			? `, ${dimensions.width} × ${dimensions.height}`
			: "";
	return `${name}: ${size}${dims}`;
}

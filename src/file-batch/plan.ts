// Parsing and validation of a pasted file-operation list. No Obsidian API and
// no changes to anything: the vault is seen through the read-only VaultView.

export interface FileInfo {
	size: number;
	mtime: number;
}

/** Read-only view of the vault used by the validation. */
export interface VaultView {
	/** Configuration folder, e.g. the value of `vault.configDir`. */
	configDir: string;
	/** What is at exactly this path. */
	kind(path: string): "file" | "folder" | null;
	/** The path as it exists in the vault, ignoring case, or null. */
	actualPath(path: string): string | null;
	info(path: string): FileInfo | null;
	/** Paths of the notes that link to or embed this file. */
	linkedFrom(path: string): string[];
}

export interface Operation {
	kind: "move" | "delete";
	from: string;
	/** Destination; only for moves. */
	to: string | null;
}

export interface CheckedOperation extends Operation {
	errors: string[];
	warnings: string[];
	/** Why the operation is left out without blocking the plan, or null. */
	skipped: string | null;
	info: FileInfo | null;
}

export type ParseResult =
	{ ok: true; operations: Operation[] } | { ok: false; errors: string[] };

const MAX_NAME_BYTES = 255;
const RESERVED_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

/** Same character clean-up as Obsidian's own path normalization. */
function cleanUnicode(path: string): string {
	return path.replace(/[\u00a0\u202f]/g, " ").normalize("NFC");
}

/** Two paths with the same key are the same file on Windows and Android. */
export function pathKey(path: string): string {
	return cleanUnicode(path).toLowerCase();
}

/** Every folder above a path, outermost first: "a/b/c.md" -> ["a", "a/b"]. */
export function parentFolders(path: string): string[] {
	const parts = path.split("/").slice(0, -1);
	return parts.map((_, index) => parts.slice(0, index + 1).join("/"));
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function unknownFields(
	record: Record<string, unknown>,
	known: string[],
	where: string,
): string[] {
	return Object.keys(record)
		.filter((key) => !known.includes(key))
		.map((key) => `${where}: unknown field "${key}".`);
}

/** Drop the byte order mark and the code fence that assistants like to add. */
function unwrap(text: string): string {
	const trimmed = text.replace(/^\ufeff/, "").trim();
	const fenced = /^```[a-z]*[ \t]*\r?\n([\s\S]*?)\r?\n?```$/i.exec(trimmed);
	return (fenced?.[1] ?? trimmed).trim();
}

/** Reads the pasted text strictly as data. */
export function parsePlan(text: string): ParseResult {
	const source = unwrap(text);
	if (!source) {
		return { ok: false, errors: ["Paste the JSON first."] };
	}
	let data: unknown;
	try {
		data = JSON.parse(source);
	} catch (error) {
		const reason = error instanceof Error ? error.message : String(error);
		return { ok: false, errors: [`Not valid JSON: ${reason}`] };
	}
	if (!isRecord(data)) {
		return { ok: false, errors: ["The JSON must be an object."] };
	}
	const errors = unknownFields(
		data,
		["version", "moves", "deletes"],
		"Top level",
	);
	if (data.version !== 1) {
		errors.push(
			data.version === undefined
				? '"version" is missing; it must be 1.'
				: `Unsupported version ${JSON.stringify(data.version)}; it must be 1.`,
		);
	}
	const moves = data.moves === undefined ? [] : data.moves;
	const deletes = data.deletes === undefined ? [] : data.deletes;
	const operations: Operation[] = [];
	if (Array.isArray(moves)) {
		moves.forEach((item: unknown, index) => {
			const where = `moves[${index}]`;
			if (!isRecord(item)) {
				errors.push(`${where} must be an object with "from" and "to".`);
				return;
			}
			errors.push(...unknownFields(item, ["from", "to"], where));
			const { from, to } = item;
			if (typeof from !== "string" || typeof to !== "string") {
				errors.push(`${where}: "from" and "to" must both be text.`);
				return;
			}
			operations.push({ kind: "move", from, to: cleanUnicode(to) });
		});
	} else {
		errors.push('"moves" must be an array.');
	}
	if (Array.isArray(deletes)) {
		deletes.forEach((item: unknown, index) => {
			if (typeof item !== "string") {
				errors.push(`deletes[${index}] must be text.`);
				return;
			}
			operations.push({ kind: "delete", from: item, to: null });
		});
	} else {
		errors.push('"deletes" must be an array.');
	}
	if (errors.length === 0 && operations.length === 0) {
		errors.push("The list has no moves and no deletions.");
	}
	return errors.length > 0 ? { ok: false, errors } : { ok: true, operations };
}

/** Why a path cannot be used at all, or null. */
export function pathProblem(path: string, configDir: string): string | null {
	if (!path.trim()) {
		return "is empty";
	}
	if (path.includes("\\")) {
		return 'must use "/" between folders, not "\\"';
	}
	if (path.startsWith("/") || /^[a-z]:/i.test(path)) {
		return "must be relative to the vault, not absolute";
	}
	if (path.endsWith("/")) {
		return "is a folder; only single files are supported";
	}
	const parts = path.split("/");
	if (parts.includes("..") || parts.includes(".")) {
		return 'must not contain "." or ".." segments';
	}
	if (parts.includes("")) {
		return "has an empty folder name";
	}
	const key = pathKey(path);
	const config = pathKey(configDir);
	if (key === config || key.startsWith(`${config}/`)) {
		return "is inside Obsidian's configuration folder";
	}
	return null;
}

/** Why a new file or folder name would not work on every device, or null. */
function nameProblem(name: string): string | null {
	// eslint-disable-next-line no-control-regex -- control characters are the point
	const bad = /[:*?"<>|\u0000-\u001f]/.exec(name);
	if (bad) {
		return `"${name}" contains ${JSON.stringify(bad[0])}, which file names cannot have`;
	}
	if (name.startsWith(".")) {
		return `"${name}" starts with a dot, so Obsidian would hide it`;
	}
	if (/^\s|[\s.]$/.test(name)) {
		return `"${name}" starts or ends with a space, or ends with a dot`;
	}
	if (RESERVED_NAME.test(name)) {
		return `"${name}" is a name reserved by Windows`;
	}
	if (new TextEncoder().encode(name).length > MAX_NAME_BYTES) {
		return `"${name}" is too long for a file name on Android`;
	}
	return null;
}

function extension(path: string): string {
	const name = path.slice(path.lastIndexOf("/") + 1);
	const dot = name.lastIndexOf(".");
	return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}

function checkSource(op: CheckedOperation, vault: VaultView): void {
	const problem = pathProblem(op.from, vault.configDir);
	if (problem) {
		op.errors.push(`Source path ${problem}.`);
		return;
	}
	if (vault.kind(op.from) === null) {
		// A name may differ only in how its characters are encoded.
		const clean = cleanUnicode(op.from);
		if (vault.kind(clean) !== null) {
			op.from = clean;
		}
	}
	const kind = vault.kind(op.from);
	if (kind === "folder") {
		op.errors.push("This is a folder; only single files are supported.");
	} else if (kind === null) {
		const actual = vault.actualPath(op.from);
		if (actual !== null) {
			op.errors.push(`File not found; the vault has "${actual}".`);
		} else if (op.to !== null && vault.kind(op.to) === "file") {
			op.errors.push(
				"File not found, but the destination exists: it may have been moved already.",
			);
		} else {
			op.errors.push("File not found.");
		}
	} else {
		op.info = vault.info(op.from);
	}
}

function checkDestination(
	op: CheckedOperation,
	to: string,
	vault: VaultView,
): void {
	const problem = pathProblem(to, vault.configDir);
	if (problem) {
		op.errors.push(`Destination path ${problem}.`);
		return;
	}
	if (to === op.from) {
		op.errors.push("Source and destination are the same.");
		return;
	}
	if (pathKey(to) === pathKey(op.from)) {
		op.skipped = "Only upper and lower case differ; not supported.";
		return;
	}
	for (const part of to.split("/")) {
		const bad = nameProblem(part);
		if (bad) {
			op.errors.push(`Destination: ${bad}.`);
		}
	}
	const ext = extension(to);
	if (!ext) {
		op.errors.push("The destination has no file extension.");
	} else if (ext !== extension(op.from)) {
		op.warnings.push("The file extension changes.");
	}
	if (/[#^[\]]/.test(to)) {
		op.warnings.push(
			"The new path has characters (# ^ [ ]) that break links.",
		);
	}
	const existing = vault.actualPath(to);
	if (existing !== null) {
		op.errors.push(`The destination already exists: "${existing}".`);
	}
	for (const folder of parentFolders(to)) {
		const actual = vault.actualPath(folder);
		if (actual === null) {
			continue;
		}
		if (vault.kind(actual) === "file") {
			op.errors.push(`"${actual}" is a file, not a folder.`);
			break;
		}
		if (actual !== folder) {
			op.errors.push(
				`The folder "${folder}" already exists as "${actual}".`,
			);
			break;
		}
	}
}

/** Conflicts between operations of the same plan. */
function checkConflicts(operations: CheckedOperation[]): void {
	const sources = new Map<string, CheckedOperation[]>();
	const targets = new Map<string, CheckedOperation[]>();
	const folders = new Map<string, Set<string>>();
	const add = (
		map: Map<string, CheckedOperation[]>,
		key: string,
		op: CheckedOperation,
	): void => {
		map.set(key, [...(map.get(key) ?? []), op]);
	};
	for (const op of operations) {
		add(sources, pathKey(op.from), op);
		if (op.to !== null) {
			add(targets, pathKey(op.to), op);
			for (const folder of parentFolders(op.to)) {
				const key = pathKey(folder);
				folders.set(key, (folders.get(key) ?? new Set()).add(folder));
			}
		}
	}
	for (const op of operations) {
		const same = sources.get(pathKey(op.from)) ?? [];
		if (same.length > 1) {
			op.errors.push(
				same.some((other) => other.kind !== op.kind)
					? "This file is listed for both moving and deletion."
					: "This file is listed more than once.",
			);
		}
		if (op.to === null) {
			continue;
		}
		const key = pathKey(op.to);
		if ((targets.get(key) ?? []).length > 1) {
			op.errors.push("Another move has the same destination.");
		}
		if ((sources.get(key) ?? []).some((other) => other !== op)) {
			op.errors.push(
				"The destination is the source of another operation; do that one in a separate list first.",
			);
		}
		if (folders.has(key)) {
			op.errors.push(
				"Another move uses this destination file as a folder.",
			);
		}
		if (
			parentFolders(op.to).some(
				(folder) => (folders.get(pathKey(folder))?.size ?? 0) > 1,
			)
		) {
			op.errors.push(
				"Another move spells the same destination folder with different upper and lower case.",
			);
		}
	}
}

/** Dry run: checks the whole plan and changes nothing. */
export function checkPlan(
	operations: readonly Operation[],
	vault: VaultView,
): CheckedOperation[] {
	const checked = operations.map((op): CheckedOperation => ({
		...op,
		errors: [],
		warnings: [],
		skipped: null,
		info: null,
	}));
	for (const op of checked) {
		checkSource(op, vault);
		if (op.to !== null) {
			checkDestination(op, op.to, vault);
		}
	}
	checkConflicts(checked);
	const deleted = new Set(
		checked.filter((op) => op.kind === "delete").map((op) => op.from),
	);
	for (const op of checked) {
		if (op.kind === "delete" && op.errors.length === 0) {
			const notes = vault
				.linkedFrom(op.from)
				.filter((path) => path !== op.from && !deleted.has(path));
			if (notes.length > 0) {
				const shown = notes.slice(0, 3).join(", ");
				const more =
					notes.length > 3 ? ` and ${notes.length - 3} more` : "";
				op.warnings.push(
					`Still linked from ${notes.length} note(s): ${shown}${more}.`,
				);
			}
		}
	}
	return checked;
}

export function hasErrors(operations: readonly CheckedOperation[]): boolean {
	return operations.some((op) => op.errors.length > 0);
}

/** The operations a valid plan will carry out: all moves, then all deletions. */
export function runnable(
	operations: readonly CheckedOperation[],
): CheckedOperation[] {
	const active = operations.filter((op) => op.skipped === null);
	return [
		...active.filter((op) => op.kind === "move"),
		...active.filter((op) => op.kind === "delete"),
	];
}

// Pure helpers for the case commands: no Obsidian API, unit-tested.

/** Characters Obsidian refuses in file names, or that break links to the note. */
const FORBIDDEN = /[\\/:*?"<>|#^[\]]/;

/**
 * Why a case name cannot be used as a note name, or null when it can.
 * The name is expected to be trimmed already.
 */
export function caseNameProblem(name: string): string | null {
	if (!name) {
		return "Enter a name.";
	}
	const bad = FORBIDDEN.exec(name);
	if (bad) {
		return `A note name cannot contain "${bad[0]}".`;
	}
	if (name.startsWith(".")) {
		return "A note name cannot start with a dot.";
	}
	return null;
}

/** "a/b/" or "/a/b" -> "a/b"; backslashes become slashes. */
export function cleanFolder(folder: string): string {
	return folder
		.replace(/\\/g, "/")
		.split("/")
		.map((part) => part.trim())
		.filter(Boolean)
		.join("/");
}

/** Path of the new note: "<folder>/<name>.md", or "<name>.md" at the root. */
export function caseNotePath(folder: string, name: string): string {
	const clean = cleanFolder(folder);
	return clean ? `${clean}/${name}.md` : `${name}.md`;
}

/**
 * Vault paths to try for a template given as "/case-template",
 * "Templates/case-template" or "case-template.md": the path itself, with ".md"
 * added when it has no extension.
 */
export function templatePathCandidates(template: string): string[] {
	const clean = cleanFolder(template);
	if (!clean) {
		return [];
	}
	return /\.md$/i.test(clean) ? [clean] : [`${clean}.md`, clean];
}

import { TFile, TFolder, type App } from "obsidian";
import { pathKey, type VaultView } from "./plan";
import type { FileOps } from "./runner";

function kindOf(app: App, path: string): "file" | "folder" | null {
	const item = app.vault.getAbstractFileByPath(path);
	if (item instanceof TFile) {
		return "file";
	}
	return item instanceof TFolder ? "folder" : null;
}

/** A read-only snapshot for the dry run. */
export function vaultView(app: App): VaultView {
	const byKey = new Map<string, string>();
	for (const item of app.vault.getAllLoadedFiles()) {
		byKey.set(pathKey(item.path), item.path);
	}
	const linked = new Map<string, string[]>();
	for (const [note, targets] of Object.entries(
		app.metadataCache.resolvedLinks,
	)) {
		for (const target of Object.keys(targets)) {
			const notes = linked.get(target);
			if (notes) {
				notes.push(note);
			} else {
				linked.set(target, [note]);
			}
		}
	}
	return {
		configDir: app.vault.configDir,
		kind: (path) => kindOf(app, path),
		actualPath: (path) => byKey.get(pathKey(path)) ?? null,
		info: (path) => {
			const file = app.vault.getAbstractFileByPath(path);
			return file instanceof TFile
				? { size: file.stat.size, mtime: file.stat.mtime }
				: null;
		},
		linkedFrom: (path) => linked.get(path) ?? [],
	};
}

/** Every change goes through Obsidian, so that sync plugins see it. */
export function obsidianOps(app: App): FileOps {
	const fileAt = (path: string): TFile => {
		const file = app.vault.getAbstractFileByPath(path);
		if (!(file instanceof TFile)) {
			throw new Error(`File not found: ${path}`);
		}
		return file;
	};
	return {
		kind: (path) => kindOf(app, path),
		occupied: async (path) => {
			const key = pathKey(path);
			return (
				app.vault
					.getAllLoadedFiles()
					.some((item) => pathKey(item.path) === key) ||
				(await app.vault.adapter.exists(path))
			);
		},
		createFolder: async (path) => {
			await app.vault.createFolder(path);
		},
		move: (from, to) => app.fileManager.renameFile(fileAt(from), to),
		remove: (path) => app.fileManager.trashFile(fileAt(path)),
		emptyFolders: (paths) =>
			paths.filter((path) => {
				const folder = app.vault.getAbstractFileByPath(path);
				return (
					folder instanceof TFolder && folder.children.length === 0
				);
			}),
	};
}

function vaultConfig(app: App, key: string): unknown {
	const vault = app.vault as unknown as {
		getConfig?: (key: string) => unknown;
	};
	return typeof vault.getConfig === "function"
		? vault.getConfig(key)
		: undefined;
}

/** What the user's "Deleted files" setting does (undocumented, so guarded). */
export function deletionNote(app: App): { text: string; permanent: boolean } {
	switch (vaultConfig(app, "trashOption")) {
		case "none":
			return {
				text: "Your Obsidian setting deletes files permanently, not to a trash.",
				permanent: true,
			};
		case "local":
			return {
				text: "Deleted files go to the vault's .trash folder.",
				permanent: false,
			};
		case "system":
			return {
				text: "Deleted files go to the system trash.",
				permanent: false,
			};
		default:
			return {
				text: 'Deleted files are handled by the "Deleted files" setting of Obsidian.',
				permanent: false,
			};
	}
}

/** With automatic link updates off, Obsidian may ask about every move. */
export function asksAboutLinks(app: App): boolean {
	return vaultConfig(app, "alwaysUpdateLinks") === false;
}

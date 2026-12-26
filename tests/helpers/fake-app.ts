import { TFile, TFolder } from "obsidian";

interface Item {
	path: string;
	stat?: { size: number; mtime: number };
	children?: unknown[];
}

/** An in-memory vault with the Obsidian API the file operations use. */
export class FakeApp {
	readonly items = new Map<string, Item>();
	/** Every changing API call, in order. */
	readonly calls: string[] = [];
	/** Contents written through the adapter (the plugin's own log file). */
	readonly written = new Map<string, string>();
	failOn: string | null = null;
	active = 0;
	maxActive = 0;
	commands = new Map<string, () => void>();
	plugins = { plugins: {} as Record<string, unknown> };
	config: Record<string, unknown> = { trashOption: "system" };
	metadataCache = { resolvedLinks: {} as Record<string, object> };

	constructor(files: string[]) {
		for (const path of files) {
			this.addFile(path);
		}
	}

	addFile(path: string): void {
		const parts = path.split("/").slice(0, -1);
		parts.forEach((_, i) =>
			this.addFolder(parts.slice(0, i + 1).join("/")),
		);
		const file = new (TFile as unknown as new () => Item)();
		file.path = path;
		file.stat = { size: 10, mtime: 1000 };
		this.items.set(path, file);
	}

	addFolder(path: string): void {
		if (this.items.has(path)) {
			return;
		}
		const folder = new (TFolder as unknown as new () => Item)();
		folder.path = path;
		const { items } = this;
		Object.defineProperty(folder, "children", {
			get: () =>
				[...items.keys()].filter((key) => key.startsWith(`${path}/`)),
		});
		items.set(path, folder);
	}

	private async change(call: string, action: () => void): Promise<void> {
		this.calls.push(call);
		this.active++;
		this.maxActive = Math.max(this.maxActive, this.active);
		await new Promise((resolve) => setImmediate(resolve));
		this.active--;
		if (this.failOn === call) {
			throw new Error("Simulated failure");
		}
		action();
	}

	vault = {
		configDir: ".obsidian",
		getAbstractFileByPath: (path: string) => this.items.get(path) ?? null,
		getAllLoadedFiles: () => [...this.items.values()],
		getConfig: (key: string) => this.config[key],
		createFolder: (path: string) =>
			this.change(`folder ${path}`, () => this.addFolder(path)),
		on: () => ({}),
		adapter: {
			exists: (path: string) =>
				Promise.resolve(this.items.has(path) || this.written.has(path)),
			read: (path: string) => Promise.resolve(this.written.get(path)),
			write: (path: string, text: string) => {
				this.written.set(path, text);
				return Promise.resolve();
			},
		},
	};

	fileManager = {
		renameFile: (file: Item, to: string) =>
			this.change(`move ${file.path} -> ${to}`, () => {
				this.items.delete(file.path);
				this.addFile(to);
			}),
		trashFile: (file: Item) =>
			this.change(`delete ${file.path}`, () => {
				this.items.delete(file.path);
			}),
	};
}

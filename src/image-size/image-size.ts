import {
	debounce,
	MarkdownView,
	Platform,
	TFile,
	type App,
	type TAbstractFile,
} from "obsidian";
import { EditorView, type ViewUpdate } from "@codemirror/view";
import type T7MiscPlugin from "../main";
import {
	describeImage,
	embedAtCursor,
	formatBytes,
	isImageExtension,
} from "./format";

const BADGE_CLASS = "t7-misc-size";
const WARN_CLASS = "t7-misc-size-warn";

interface Dimensions {
	width: number;
	height: number;
}

/** Internal shape of the core file explorer's items (undocumented). */
interface ExplorerItem {
	file?: TAbstractFile;
	selfEl?: HTMLElement;
	titleEl?: HTMLElement;
}

/**
 * Image sizes at a glance: a size label in the file explorer, the size of the
 * image under the cursor in the status bar, and a tooltip on embedded images.
 * Reads only file metadata (`TFile.stat`) and, for dimensions, loads the image
 * through Obsidian's resource URL. Never writes anything.
 */
export class ImageSizeFeature {
	private statusEl: HTMLElement | null = null;
	private statusFile: TFile | null = null;
	private readonly dimensionCache = new Map<
		string,
		{ mtime: number; dims: Promise<Dimensions | null> }
	>();
	private explorerObserver: MutationObserver | null = null;
	private observedContainers = new WeakSet<HTMLElement>();

	private readonly refreshExplorerSoon = debounce(
		() => this.refreshExplorer(),
		200,
		true,
	);
	private readonly refreshStatusSoon = debounce(
		() => this.refreshStatus(),
		100,
		true,
	);

	constructor(private readonly plugin: T7MiscPlugin) {}

	private get app(): App {
		return this.plugin.app;
	}

	load(): void {
		const { plugin, app } = this;

		app.workspace.onLayoutReady(() => {
			this.refreshExplorer();
			this.refreshStatus();
		});
		plugin.registerEvent(
			app.workspace.on("layout-change", () => this.refreshExplorerSoon()),
		);
		const changed = (file: TAbstractFile) => this.onFileChanged(file);
		plugin.registerEvent(app.vault.on("create", changed));
		plugin.registerEvent(app.vault.on("modify", changed));
		plugin.registerEvent(app.vault.on("delete", changed));
		plugin.registerEvent(
			app.vault.on("rename", (file, oldPath) => {
				this.dimensionCache.delete(oldPath);
				this.onFileChanged(file);
			}),
		);

		// Status bar (desktop only: mobile has none).
		if (!Platform.isMobile) {
			this.statusEl = plugin.addStatusBarItem();
			this.statusEl.addClass("t7-misc-status", "mod-clickable");
			this.statusEl.hide();
			plugin.registerDomEvent(this.statusEl, "click", () =>
				this.revealStatusFile(),
			);
			plugin.registerEvent(
				app.workspace.on("active-leaf-change", () =>
					this.refreshStatusSoon(),
				),
			);
			plugin.registerEvent(
				app.workspace.on("editor-change", () =>
					this.refreshStatusSoon(),
				),
			);
			plugin.registerEditorExtension(
				EditorView.updateListener.of((update: ViewUpdate) => {
					if (update.selectionSet || update.docChanged) {
						this.refreshStatusSoon();
					}
				}),
			);
		}

		plugin.registerDomEvent(document, "mouseover", (event) =>
			this.onMouseOver(event),
		);
	}

	unload(): void {
		this.explorerObserver?.disconnect();
		this.explorerObserver = null;
		document
			.querySelectorAll(`.${BADGE_CLASS}`)
			.forEach((el) => el.remove());
	}

	/** Called by the plugin after any settings change. */
	settingsChanged(): void {
		this.refreshExplorer();
		this.refreshStatus();
	}

	private onFileChanged(file: TAbstractFile): void {
		if (file instanceof TFile) {
			this.dimensionCache.delete(file.path);
		}
		this.refreshExplorerSoon();
		this.refreshStatusSoon();
	}

	private warnBytes(): number {
		const kb = this.plugin.settings.warnAboveKb;
		return kb > 0 ? kb * 1024 : Number.POSITIVE_INFINITY;
	}

	private showsInExplorer(file: TFile): boolean {
		const mode = this.plugin.settings.explorerSizes;
		if (mode === "off") {
			return false;
		}
		if (mode === "all") {
			return file.extension !== "md" && file.extension !== "canvas";
		}
		return isImageExtension(file.extension);
	}

	// ---- File explorer ----------------------------------------------------

	private refreshExplorer(): void {
		for (const leaf of this.app.workspace.getLeavesOfType(
			"file-explorer",
		)) {
			const view = leaf.view as unknown as {
				fileItems?: Record<string, ExplorerItem>;
				containerEl: HTMLElement;
			};
			this.observeExplorer(view.containerEl);
			const items = view.fileItems;
			if (items && typeof items === "object") {
				for (const item of Object.values(items)) {
					const file = item.file;
					const el = item.selfEl ?? item.titleEl;
					if (file instanceof TFile && el) {
						this.decorate(el, file);
					}
				}
			} else {
				// Fallback if the internal changes: decorate what is rendered.
				view.containerEl
					.querySelectorAll<HTMLElement>(".nav-file-title[data-path]")
					.forEach((el) => {
						const file = this.app.vault.getAbstractFileByPath(
							el.dataset.path ?? "",
						);
						if (file instanceof TFile) {
							this.decorate(el, file);
						}
					});
			}
		}
	}

	/** Folders render their children lazily; re-run when new rows appear. */
	private observeExplorer(container: HTMLElement): void {
		if (this.observedContainers.has(container)) {
			return;
		}
		this.observedContainers.add(container);
		if (!this.explorerObserver) {
			this.explorerObserver = new MutationObserver((mutations) => {
				const foreign = mutations.some((m) =>
					Array.from(m.addedNodes).some(
						(node) =>
							!(
								node instanceof HTMLElement &&
								node.hasClass(BADGE_CLASS)
							) &&
							!(
								node.parentElement?.hasClass(BADGE_CLASS) ??
								false
							),
					),
				);
				if (foreign) {
					this.refreshExplorerSoon();
				}
			});
		}
		this.explorerObserver.observe(container, {
			childList: true,
			subtree: true,
		});
	}

	private decorate(titleEl: HTMLElement, file: TFile): void {
		let badge = titleEl.querySelector<HTMLElement>(
			`:scope > .${BADGE_CLASS}`,
		);
		if (!this.showsInExplorer(file)) {
			badge?.remove();
			return;
		}
		const text = formatBytes(file.stat.size);
		const warn =
			isImageExtension(file.extension) &&
			file.stat.size > this.warnBytes();
		if (!badge) {
			badge = titleEl.createSpan({ cls: BADGE_CLASS });
		}
		if (badge.textContent !== text) {
			badge.textContent = text;
		}
		badge.toggleClass(WARN_CLASS, warn);
	}

	// ---- Status bar -------------------------------------------------------

	private currentImage(): TFile | null {
		const workspace = this.app.workspace;
		const markdown = workspace.getActiveViewOfType(MarkdownView);
		if (markdown && markdown.file && markdown.getMode() === "source") {
			const editor = markdown.editor;
			const cursor = editor.getCursor();
			const embed = embedAtCursor(editor.getLine(cursor.line), cursor.ch);
			if (!embed) {
				return null;
			}
			const file = this.app.metadataCache.getFirstLinkpathDest(
				embed.target,
				markdown.file.path,
			);
			return file && isImageExtension(file.extension) ? file : null;
		}
		const active = workspace.getActiveFile();
		return active && isImageExtension(active.extension) && !markdown
			? active
			: null;
	}

	private refreshStatus(): void {
		const el = this.statusEl;
		if (!el) {
			return;
		}
		const file = this.plugin.settings.statusBar
			? this.currentImage()
			: null;
		this.statusFile = file;
		if (!file) {
			el.hide();
			return;
		}
		this.renderStatus(el, file, null);
		el.show();
		void this.dimensionsOf(file).then((dims) => {
			if (this.statusFile === file && dims) {
				this.renderStatus(el, file, dims);
			}
		});
	}

	private renderStatus(
		el: HTMLElement,
		file: TFile,
		dims: Dimensions | null,
	): void {
		el.setText(describeImage(file.name, file.stat.size, dims));
		el.toggleClass(WARN_CLASS, file.stat.size > this.warnBytes());
		el.setAttribute(
			"aria-label",
			"Click to show the file in the system file manager",
		);
	}

	private revealStatusFile(): void {
		const file = this.statusFile;
		const app = this.app as unknown as {
			showInFolder?: (path: string) => void;
		};
		if (file && typeof app.showInFolder === "function") {
			app.showInFolder(file.path);
		}
	}

	// ---- Hover tooltip ----------------------------------------------------

	private onMouseOver(event: MouseEvent): void {
		if (!this.plugin.settings.hoverTooltip) {
			return;
		}
		const target = event.target;
		if (!(target instanceof HTMLImageElement)) {
			return;
		}
		const embed = target.closest<HTMLElement>(".internal-embed[src]");
		const linkText = embed?.getAttribute("src");
		const sourcePath = this.app.workspace.getActiveFile()?.path ?? "";
		if (!linkText) {
			return;
		}
		const file = this.app.metadataCache.getFirstLinkpathDest(
			linkText.split("#")[0] ?? linkText,
			sourcePath,
		);
		if (!file || !isImageExtension(file.extension)) {
			return;
		}
		target.title = describeImage(file.name, file.stat.size, null);
		void this.dimensionsOf(file).then((dims) => {
			target.title = describeImage(file.name, file.stat.size, dims);
		});
	}

	// ---- Dimensions -------------------------------------------------------

	private dimensionsOf(file: TFile): Promise<Dimensions | null> {
		const cached = this.dimensionCache.get(file.path);
		if (cached && cached.mtime === file.stat.mtime) {
			return cached.dims;
		}
		const dims = new Promise<Dimensions | null>((resolve) => {
			const img = new Image();
			const done = (value: Dimensions | null) => {
				img.onload = null;
				img.onerror = null;
				resolve(value);
			};
			img.onload = () =>
				done({ width: img.naturalWidth, height: img.naturalHeight });
			img.onerror = () => done(null);
			img.src = this.app.vault.getResourcePath(file);
		});
		this.dimensionCache.set(file.path, { mtime: file.stat.mtime, dims });
		return dims;
	}
}

import { EditorView } from "@codemirror/view";
import { Menu, Notice, Platform } from "obsidian";
import type T7MiscPlugin from "../main";
import { cutRange, embedForWidget } from "./link-text";

/** Where an image's link text sits in an editor. */
interface LinkSpot {
	view: EditorView;
	/** The link text, e.g. `![[photo.jpg]]`. */
	text: string;
	from: number;
	to: number;
}

/**
 * "Cut image link" and "Copy image link" in the context menu of an image
 * embedded in a note open in the editor (Live Preview). They work on the link
 * text only; the image file is never touched. Desktop only.
 *
 * The items go into the menu `Menu.forEvent` returns for the right-click, the
 * same one other plugins (such as Image Context Menus) fill, so they show up
 * next to theirs.
 */
export class ImageLinksFeature {
	constructor(private readonly plugin: T7MiscPlugin) {}

	load(): void {
		if (!Platform.isDesktop) {
			return;
		}
		this.plugin.registerDomEvent(
			document,
			"contextmenu",
			(event) => this.onContextMenu(event),
			{ capture: true },
		);
	}

	private onContextMenu(event: MouseEvent): void {
		if (!this.plugin.settings.imageLinkMenu) {
			return;
		}
		const spot = this.findSpot(event.target);
		if (!spot) {
			return;
		}
		event.preventDefault();
		const menu = Menu.forEvent(event);
		menu.addItem((item) =>
			item
				.setTitle("Cut image link")
				.setIcon("scissors")
				.onClick(() => {
					void this.copy(spot, true);
				}),
		);
		menu.addItem((item) =>
			item
				.setTitle("Copy image link")
				.setIcon("copy")
				.onClick(() => {
					void this.copy(spot, false);
				}),
		);
		menu.showAtMouseEvent(event);
	}

	/** The link text behind a right-clicked image, or null if not in an editor. */
	private findSpot(target: EventTarget | null): LinkSpot | null {
		if (!(target instanceof HTMLImageElement)) {
			return null;
		}
		const editorEl = target.closest<HTMLElement>(".cm-editor");
		if (!editorEl) {
			return null; // reading view, canvas, image tab ...
		}
		const view = EditorView.findFromDOM(editorEl);
		if (!view) {
			return null;
		}
		const embedEl =
			target.closest<HTMLElement>(".internal-embed, .image-embed") ??
			target;
		let pos: number;
		try {
			pos = view.posAtDOM(embedEl);
		} catch {
			return null;
		}
		const line = view.state.doc.lineAt(pos);
		const span = embedForWidget(
			line.text,
			pos - line.from,
			embedEl.getAttribute("src"),
		);
		if (!span) {
			return null;
		}
		return {
			view,
			text: line.text.slice(span.from, span.to),
			from: line.from + span.from,
			to: line.from + span.to,
		};
	}

	private async copy(spot: LinkSpot, cut: boolean): Promise<void> {
		const { view } = spot;
		if (view.state.sliceDoc(spot.from, spot.to) !== spot.text) {
			new Notice("The note changed since the menu opened; try again.");
			return;
		}
		try {
			await navigator.clipboard.writeText(spot.text);
		} catch {
			new Notice("Could not copy to the clipboard.");
			return;
		}
		if (!cut) {
			return;
		}
		// The note may have changed while the clipboard was written.
		if (view.state.sliceDoc(spot.from, spot.to) !== spot.text) {
			new Notice(
				"Copied, but the note changed, so the link was not removed.",
			);
			return;
		}
		const doc = view.state.doc;
		const line = doc.lineAt(spot.from);
		const range = cutRange(
			{ text: line.text, from: line.from },
			doc.length,
			{
				target: "",
				from: spot.from - line.from,
				to: spot.to - line.from,
			},
		);
		view.dispatch({
			changes: { from: range.from, to: range.to, insert: "" },
			selection: { anchor: range.from },
			userEvent: "delete.cut",
		});
		view.focus();
	}
}

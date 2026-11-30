import { App, PluginSettingTab, Setting } from "obsidian";
import type T7MiscPlugin from "./main";

export type ExplorerSizes = "images" | "all" | "off";

export interface T7MiscSettings {
	/** Which files get a size label in the file explorer. */
	explorerSizes: ExplorerSizes;
	/** Images above this many KB are highlighted; 0 turns highlighting off. */
	warnAboveKb: number;
	/** Status bar: size of the image at the cursor or of the open image. */
	statusBar: boolean;
	/** Tooltip with size and dimensions on images embedded in notes. */
	hoverTooltip: boolean;
}

export const DEFAULT_SETTINGS: T7MiscSettings = {
	explorerSizes: "images",
	warnAboveKb: 500,
	statusBar: true,
	hoverTooltip: true,
};

/** Merge stored data over the defaults, dropping anything malformed. */
export function normalizeSettings(data: unknown): T7MiscSettings {
	const raw = (data && typeof data === "object" ? data : {}) as Record<
		string,
		unknown
	>;
	const settings = { ...DEFAULT_SETTINGS };
	if (
		raw.explorerSizes === "images" ||
		raw.explorerSizes === "all" ||
		raw.explorerSizes === "off"
	) {
		settings.explorerSizes = raw.explorerSizes;
	}
	if (
		typeof raw.warnAboveKb === "number" &&
		Number.isFinite(raw.warnAboveKb) &&
		raw.warnAboveKb >= 0
	) {
		settings.warnAboveKb = Math.floor(raw.warnAboveKb);
	}
	if (typeof raw.statusBar === "boolean") {
		settings.statusBar = raw.statusBar;
	}
	if (typeof raw.hoverTooltip === "boolean") {
		settings.hoverTooltip = raw.hoverTooltip;
	}
	return settings;
}

export class T7MiscSettingTab extends PluginSettingTab {
	constructor(
		app: App,
		private readonly plugin: T7MiscPlugin,
	) {
		super(app, plugin);
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();
		const settings = this.plugin.settings;

		new Setting(containerEl).setName("Image sizes").setHeading();

		new Setting(containerEl)
			.setName("Sizes in the file explorer")
			.setDesc("Show the file size next to the file name.")
			.addDropdown((dropdown) =>
				dropdown
					.addOption("images", "Images only")
					.addOption("all", "All files except notes")
					.addOption("off", "Off")
					.setValue(settings.explorerSizes)
					.onChange(async (value) => {
						settings.explorerSizes = value as ExplorerSizes;
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName("Highlight images larger than, in kilobytes")
			.setDesc(
				"Sizes above this are shown in the warning color. 0 turns it off.",
			)
			.addText((text) =>
				text
					.setPlaceholder(String(DEFAULT_SETTINGS.warnAboveKb))
					.setValue(String(settings.warnAboveKb))
					.onChange(async (value) => {
						const parsed = Number(value.trim());
						if (Number.isFinite(parsed) && parsed >= 0) {
							settings.warnAboveKb = Math.floor(parsed);
							await this.plugin.saveSettings();
						}
					}),
			);

		new Setting(containerEl)
			.setName("Size in the status bar")
			.setDesc(
				"Size and dimensions of the image embed at the cursor, or of the image open in the active tab. Click it to show the file in the system file manager. Desktop only.",
			)
			.addToggle((toggle) =>
				toggle.setValue(settings.statusBar).onChange(async (value) => {
					settings.statusBar = value;
					await this.plugin.saveSettings();
				}),
			);

		new Setting(containerEl)
			.setName("Size on hover over embedded images")
			.setDesc("Tooltip with size and dimensions. Desktop only.")
			.addToggle((toggle) =>
				toggle
					.setValue(settings.hoverTooltip)
					.onChange(async (value) => {
						settings.hoverTooltip = value;
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName("Version")
			.setDesc(this.plugin.manifest.version);
	}
}

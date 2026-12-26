import { Plugin } from "obsidian";
import { CasesFeature } from "./cases/cases";
import { FileBatchFeature } from "./file-batch/file-batch";
import { ImageLinksFeature } from "./image-links/image-links";
import { ImageSizeFeature } from "./image-size/image-size";
import {
	normalizeSettings,
	T7MiscSettingTab,
	type T7MiscSettings,
} from "./settings";

export default class T7MiscPlugin extends Plugin {
	settings!: T7MiscSettings;
	private imageSize: ImageSizeFeature | null = null;
	private fileBatch: FileBatchFeature | null = null;

	async onload(): Promise<void> {
		this.settings = normalizeSettings(await this.loadData());
		this.addSettingTab(new T7MiscSettingTab(this.app, this));

		this.imageSize = new ImageSizeFeature(this);
		this.imageSize.load();

		new ImageLinksFeature(this).load();
		new CasesFeature(this).load();

		this.fileBatch = new FileBatchFeature(this);
		this.fileBatch.load();
	}

	onunload(): void {
		this.imageSize?.unload();
		this.imageSize = null;
		this.fileBatch?.unload();
		this.fileBatch = null;
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
		this.imageSize?.settingsChanged();
	}
}

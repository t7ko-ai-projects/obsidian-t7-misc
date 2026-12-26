// How far Self-hosted LiveSync has got since it started. Reads undocumented
// internals (checked against 1.0.57), so everything is probed and read-only.

/**
 * absent: not running. unknown: running, but its state cannot be read.
 * starting: its start-up scan, which can restore old files, is not finished.
 * scanned: scan finished, no completed sync yet. synced: also synced.
 */
export type SyncPhase =
	"absent" | "unknown" | "starting" | "scanned" | "synced";

interface Counter {
	value?: unknown;
}

interface LiveSyncShape {
	core?: {
		services?: {
			appLifecycle?: { isReady?: () => unknown };
			replicator?: {
				replicationStatics?: { value?: { syncStatus?: unknown } };
			};
			replication?: Record<string, Counter | undefined>;
			fileProcessing?: Record<string, Counter | undefined>;
		};
	};
}

/** The status starts as NOT_CONNECTED each time LiveSync starts. */
const FINISHED = new Set(["COMPLETED", "PAUSED"]);

export function liveSyncPlugin(app: unknown): object | null {
	const plugins = (app as { plugins?: { plugins?: Record<string, unknown> } })
		.plugins?.plugins;
	const plugin = plugins?.["obsidian-livesync"];
	return typeof plugin === "object" && plugin !== null ? plugin : null;
}

export function syncPhase(plugin: object | null): SyncPhase {
	if (!plugin) {
		return "absent";
	}
	try {
		const services = (plugin as LiveSyncShape).core?.services;
		const lifecycle = services?.appLifecycle;
		const status = services?.replicator?.replicationStatics?.value;
		if (
			typeof lifecycle?.isReady !== "function" ||
			typeof status?.syncStatus !== "string"
		) {
			return "unknown";
		}
		if (lifecycle.isReady() !== true) {
			return "starting";
		}
		const waiting = [
			services?.replication?.replicationResultCount,
			services?.replication?.databaseQueueCount,
			services?.replication?.storageApplyingCount,
			services?.fileProcessing?.processing,
			services?.fileProcessing?.totalQueued,
		].some(
			(counter) =>
				typeof counter?.value === "number" && counter.value > 0,
		);
		return FINISHED.has(status.syncStatus) && !waiting
			? "synced"
			: "scanned";
	} catch {
		return "unknown";
	}
}

interface Session {
	id: string;
	plugin: object | null;
}

/**
 * Identifies one run of LiveSync. Kept on the window, which survives a reload
 * of this plugin but not of Obsidian; a LiveSync reload starts a new one too,
 * because its start-up scan runs again.
 */
export function currentSession(
	holder: { t7MiscSyncSession?: Session },
	plugin: object | null,
	now: number,
): string {
	const held = holder.t7MiscSyncSession;
	if (held && (plugin === null || held.plugin === plugin)) {
		return held.id;
	}
	const id = now.toString(36);
	holder.t7MiscSyncSession = { id, plugin };
	return id;
}

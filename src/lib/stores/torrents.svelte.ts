import { pipelineOf, type Pipeline } from '$lib/pipeline';
import type {
	ClientConfig,
	CleanupDeleteResult,
	CleanupFailure,
	SessionInfo,
	Torrent
} from '$lib/types';

const POLL_MS = 2000;

class TorrentStore {
	// raw: every poll replaces these wholesale, so deep proxies over ~1000
	// torrents would only cost time
	torrents = $state.raw<Torrent[]>([]);
	session = $state<SessionInfo | null>(null);
	config = $state<ClientConfig | null>(null);
	/** Torrent ids manually removed from the HR group. */
	hrExcluded = $state<number[]>([]);
	/** Download locations enabled for junk cleanup (persisted server-side). */
	locations = $state<string[]>([]);
	/** Real on-disk junk bytes per torrent (server sweep; absent id = none). */
	junk = $state.raw<Record<number, { bytes: number; count: number }>>({});
	detail = $state.raw<Torrent | null>(null);
	connected = $state(false);
	error = $state<string | null>(null);
	lastUpdated = $state(0);
	flash = $state<{ message: string; tone: 'ok' | 'error' } | null>(null);

	/** Where every torrent stands on the pipeline, recomputed once per poll. */
	pipelines = $derived.by(() => {
		const excluded = new Set(this.hrExcluded);
		const destination = this.config?.moveDestination ?? '';
		const m = new Map<number, Pipeline>();
		for (const t of this.torrents) {
			m.set(
				t.id,
				pipelineOf(t, {
					hrExcluded: excluded.has(t.id),
					junkBytes: this.junk[t.id]?.bytes ?? 0,
					destination
				})
			);
		}
		return m;
	});

	#timer: ReturnType<typeof setInterval> | null = null;
	#inFlight = false;
	#junkInFlight = false;
	#detailId: number | null = null;
	// the interval already idles while hidden; coming back catches up at once
	#onVisibility = () => {
		if (!document.hidden) void this.refresh();
	};

	refresh = async () => {
		if (this.#inFlight) return;
		this.#inFlight = true;
		try {
			const res = await fetch('/api/state');
			const body = await res.json();
			if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
			this.torrents = body.torrents;
			this.session = body.session;
			this.config = body.config;
			this.hrExcluded = body.hr?.excluded ?? [];
			this.locations = body.locations?.enabled ?? [];
			this.connected = true;
			this.error = null;
			this.lastUpdated = Date.now();
			if (this.#detailId !== null) void this.refreshDetail(this.#detailId);
		} catch (e) {
			this.connected = false;
			this.error = e instanceof Error ? e.message : String(e);
		} finally {
			this.#inFlight = false;
		}
	};

	refreshDetail = async (id: number) => {
		try {
			const res = await fetch(`/api/torrents/${id}`);
			if (res.status === 404) {
				if (this.#detailId === id) this.detail = null;
				return;
			}
			const body = await res.json();
			if (res.ok && this.#detailId === id) this.detail = body.torrent;
		} catch {
			// transient — the next poll retries
		}
	};

	/** Junk indicators for the list rows (server-side sweep, cached there —
	 *  independent of the 2s poll). */
	refreshJunk = async () => {
		if (this.#junkInFlight) return;
		this.#junkInFlight = true;
		try {
			const res = await fetch('/api/junk');
			const body = await res.json();
			if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
			const junk: Record<number, { bytes: number; count: number }> = {};
			for (const e of body.entries ?? []) junk[e.id] = { bytes: e.bytes, count: e.count };
			this.junk = junk;
		} catch {
			// auxiliary signal — keep the last badges on transient failures
		} finally {
			this.#junkInFlight = false;
		}
	};

	startPolling = () => {
		if (this.#timer) return;
		this.#timer = setInterval(() => {
			if (!document.hidden) void this.refresh();
		}, POLL_MS);
		document.addEventListener('visibilitychange', this.#onVisibility);
		void this.refresh();
	};

	stopPolling = () => {
		if (this.#timer) clearInterval(this.#timer);
		this.#timer = null;
		document.removeEventListener('visibilitychange', this.#onVisibility);
	};

	/** Wire detail-page tracking; pass null when leaving the page. */
	watchDetail = (id: number | null) => {
		this.#detailId = id;
		if (id === null) this.detail = null;
		else void this.refreshDetail(id);
	};

	start = () => {
		this.startPolling();
		void this.refreshJunk();
		return () => this.stopPolling();
	};

	setFlash = (message: string, tone: 'ok' | 'error' = 'ok') => {
		this.flash = { message, tone };
		setTimeout(() => {
			if (this.flash?.message === message) this.flash = null;
		}, 4500);
	};

	act = async (id: number, body: Record<string, unknown>): Promise<boolean> => {
		try {
			const res = await fetch(`/api/torrents/${id}/action`, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify(body)
			});
			const json = await res.json().catch(() => null);
			if (!res.ok) throw new Error(json?.error ?? `HTTP ${res.status}`);
			this.setFlash(json?.message ?? 'Done');
			await this.refresh();
			if (body.action === 'set-files') void this.refreshJunk(); // deselection changed the junk set
			return true;
		} catch (e) {
			this.setFlash(e instanceof Error ? e.message : String(e), 'error');
			return false;
		}
	};

	add = async (url: string): Promise<boolean> => {
		try {
			const res = await fetch('/api/torrents/add', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ url })
			});
			const json = await res.json().catch(() => null);
			if (!res.ok) throw new Error(json?.error ?? `HTTP ${res.status}`);
			this.setFlash(json?.message ?? 'Added');
			await this.refresh();
			return true;
		} catch (e) {
			this.setFlash(e instanceof Error ? e.message : String(e), 'error');
			return false;
		}
	};

	/** Read-only junk scan, for one torrent; the caller shows the result. */
	scan = async (id: number): Promise<CleanupDeleteResult | { error: string }> =>
		this.#cleanupRequest(id, 'scan');

	/** Delete junk from several torrents, one after another. Each request goes
	 *  through the same server guards as a single cleanup. */
	cleanupMany = async (
		ids: number[],
		onProgress: (done: number) => void
	): Promise<{ deleted: number; freed: number; failed: CleanupFailure[] }> => {
		const total = { deleted: 0, freed: 0, failed: [] as CleanupFailure[] };
		for (const [i, id] of ids.entries()) {
			const r = await this.#cleanupRequest(id, 'delete');
			if ('error' in r) {
				total.failed.push({ name: this.byId(id)?.name ?? `Torrent ${id}`, error: r.error });
			} else {
				total.deleted += r.deleted;
				total.freed += r.freed;
				total.failed.push(...r.failed);
			}
			onProgress(i + 1);
		}
		await Promise.all([this.refresh(), this.refreshJunk()]);
		return total;
	};

	#cleanupRequest = async (
		id: number,
		mode: 'scan' | 'delete'
	): Promise<CleanupDeleteResult | { error: string }> => {
		try {
			const res = await fetch(`/api/torrents/${id}/cleanup`, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ mode })
			});
			const json = await res.json();
			if (!res.ok) throw new Error(json.error ?? `HTTP ${res.status}`);
			return json;
		} catch (e) {
			return { error: e instanceof Error ? e.message : String(e) };
		}
	};

	/** Bulk action on several torrents at once (list multi-select). */
	actMany = async (ids: number[], body: Record<string, unknown>): Promise<boolean> => {
		if (ids.length === 0) return false;
		try {
			const res = await fetch('/api/torrents/action', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ ...body, ids })
			});
			const json = await res.json().catch(() => null);
			if (!res.ok) throw new Error(json?.error ?? `HTTP ${res.status}`);
			this.setFlash(json?.message ?? 'Done');
			await this.refresh();
			return true;
		} catch (e) {
			this.setFlash(e instanceof Error ? e.message : String(e), 'error');
			return false;
		}
	};

	/** Manually remove from / restore to the HR group (persisted server-side). */
	setHr = async (ids: number[], op: 'exclude' | 'include'): Promise<boolean> => {
		if (ids.length === 0) return false;
		try {
			const res = await fetch('/api/hr', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ ids, op })
			});
			const json = await res.json().catch(() => null);
			if (!res.ok) throw new Error(json?.error ?? `HTTP ${res.status}`);
			if (Array.isArray(json?.excluded)) this.hrExcluded = json.excluded;
			this.setFlash(json?.message ?? 'Done');
			return true;
		} catch (e) {
			this.setFlash(e instanceof Error ? e.message : String(e), 'error');
			return false;
		}
	};

	/** Enable/disable a download location for junk cleanup (persisted server-side). */
	setLocation = async (path: string, on: boolean): Promise<boolean> => {
		try {
			const res = on
				? await fetch('/api/locations', {
						method: 'POST',
						headers: { 'content-type': 'application/json' },
						body: JSON.stringify({ path })
					})
				: await fetch(`/api/locations?path=${encodeURIComponent(path)}`, { method: 'DELETE' });
			const json = await res.json().catch(() => null);
			if (!res.ok) throw new Error(json?.error ?? `HTTP ${res.status}`);
			if (Array.isArray(json?.enabled)) {
				this.locations = json.enabled;
				void this.refreshJunk(); // enabling a location can surface new junk
			}
			this.setFlash(json?.message ?? 'Done');
			return true;
		} catch (e) {
			this.setFlash(e instanceof Error ? e.message : String(e), 'error');
			return false;
		}
	};

	byId = (id: number): Torrent | undefined => this.torrents.find((t) => t.id === id);
}

export const store = new TorrentStore();

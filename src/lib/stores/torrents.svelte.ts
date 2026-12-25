import { messageOf, request } from '$lib/api';
import { isInside } from '$lib/path';
import { pipelineOf, type Pipeline } from '$lib/pipeline';
import type {
	ClientConfig,
	CleanupDeleteResult,
	CleanupFailure,
	CleanupScanResult,
	SessionInfo,
	Torrent
} from '$lib/types';

const POLL_MS = 2000;
/** When txdl's own server gives no answer, so nothing said how long to wait. */
const LOST_MS = 5000;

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
	/** Transmission is running but too occupied to answer. */
	busy = $state(false);
	/** When the next try is due while disconnected (epoch ms). */
	nextTry = $state(0);
	/** For display; `#inFlight` is the guard, so that no effect tracks it. */
	checking = $state(false);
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

	#timer: ReturnType<typeof setTimeout> | null = null;
	#polling = false;
	#inFlight = false;
	#junkLoaded = false;
	#junkInFlight = false;
	#detailId: number | null = null;
	// polling idles while hidden; coming back catches up at once
	#onVisibility = () => {
		if (!document.hidden) void this.refresh();
	};

	/** `now` skips the wait the server keeps after a failure. */
	refresh = async (now = false) => {
		if (this.#inFlight) return;
		this.#inFlight = true;
		this.checking = true;
		let wait = POLL_MS;
		try {
			const res = await fetch(now ? '/api/state?now' : '/api/state');
			const body = await res.json();
			if (!res.ok) {
				this.busy = body.busy === true;
				wait = Math.max(POLL_MS, body.retryIn ?? LOST_MS);
				throw new Error(body.error ?? `HTTP ${res.status}`);
			}
			this.torrents = body.torrents;
			this.session = body.session;
			this.config = body.config;
			this.hrExcluded = body.hr?.excluded ?? [];
			this.locations = body.locations?.enabled ?? [];
			// rows are only as true as their junk figures: load them with the
			// first answer, and again after an outage
			if (!this.connected || !this.#junkLoaded) void this.refreshJunk();
			this.connected = true;
			this.busy = false;
			this.error = null;
			this.lastUpdated = Date.now();
			if (this.#detailId !== null) void this.refreshDetail(this.#detailId);
		} catch (e) {
			if (e instanceof TypeError) {
				// fetch itself failed: this is txdl's server, not Transmission
				this.busy = false;
				this.error = 'txdl’s own server isn’t answering.';
				wait = LOST_MS;
			} else {
				this.error = messageOf(e);
			}
			this.connected = false;
			this.nextTry = Date.now() + wait;
		} finally {
			this.#inFlight = false;
			this.checking = false;
			this.#schedule(wait);
		}
	};

	#schedule = (wait: number) => {
		if (!this.#polling) return;
		if (this.#timer) clearTimeout(this.#timer);
		this.#timer = setTimeout(() => {
			if (document.hidden) this.#schedule(wait);
			else void this.refresh();
		}, wait);
	};

	refreshDetail = async (id: number) => {
		try {
			const res = await fetch(`/api/torrents/${id}`);
			const body = res.ok ? await res.json() : null;
			if (this.#detailId !== id) return;
			if (res.ok) this.detail = body.torrent;
			else if (res.status === 404) this.detail = null;
		} catch {
			// the next poll retries
		}
	};

	/** Junk per torrent, from the server's disk sweep. Not part of the 2 s poll. */
	refreshJunk = async () => {
		if (this.#junkInFlight) return;
		this.#junkInFlight = true;
		try {
			const { entries } = await request<{ entries: { id: number; bytes: number; count: number }[] }>(
				'/api/junk'
			);
			this.junk = Object.fromEntries(entries.map(({ id, bytes, count }) => [id, { bytes, count }]));
			this.#junkLoaded = true;
		} catch {
			// keep the last figures
		} finally {
			this.#junkInFlight = false;
		}
	};

	startPolling = () => {
		if (this.#polling) return;
		this.#polling = true;
		document.addEventListener('visibilitychange', this.#onVisibility);
		void this.refresh();
	};

	stopPolling = () => {
		this.#polling = false;
		if (this.#timer) clearTimeout(this.#timer);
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
		return () => this.stopPolling();
	};

	setFlash = (message: string, tone: 'ok' | 'error' = 'ok') => {
		this.flash = { message, tone };
		// an error may carry advice, so leave time to read it
		setTimeout(
			() => {
				if (this.flash?.message === message) this.flash = null;
			},
			tone === 'error' ? 9000 : 4500
		);
	};

	/** Sends a change and shows how it went. Null when it failed. */
	#change = async <T extends { message: string }>(
		url: string,
		method: string,
		body?: unknown
	): Promise<T | null> => {
		try {
			const json = await request<T>(url, method, body);
			this.setFlash(json.message);
			return json;
		} catch (e) {
			this.setFlash(messageOf(e), 'error');
			return null;
		}
	};

	/** start, stop, verify, move or remove. */
	act = async (ids: number[], action: string, options: Record<string, unknown> = {}) => {
		const done = await this.#change('/api/torrents/action', 'POST', { ...options, action, ids });
		if (done) await this.refresh();
		return done !== null;
	};

	add = async (url: string) => {
		const done = await this.#change('/api/torrents/add', 'POST', { url });
		if (done) await this.refresh();
		return done !== null;
	};

	/** The checkbox or card already shows the result, so only a failure speaks. */
	setWanted = async (id: number, index: number, wanted: boolean) => {
		try {
			await request(`/api/torrents/${id}/files`, 'POST', { indices: [index], wanted });
		} catch (e) {
			this.setFlash(messageOf(e), 'error');
			return false;
		}
		void this.refresh();
		void this.refreshJunk();
		return true;
	};

	/** Skip or restore the seed-time rule for these torrents. */
	setHr = async (ids: number[], op: 'exclude' | 'include') => {
		const done = await this.#change<{ message: string; excluded: number[] }>('/api/hr', 'POST', {
			ids,
			op
		});
		if (done) this.hrExcluded = done.excluded;
	};

	/** Allow or forbid deleting junk below a folder. */
	setCleanup = async (path: string, on: boolean) => {
		const done = on
			? await this.#change<{ message: string; enabled: string[] }>('/api/locations', 'POST', { path })
			: await this.#change<{ message: string; enabled: string[] }>(
					`/api/locations?path=${encodeURIComponent(path)}`,
					'DELETE'
				);
		if (!done) return false;
		this.locations = done.enabled;
		void this.refreshJunk();
		return true;
	};

	canClean = (dir: string) => this.locations.some((root) => isInside(dir, root));

	scan = (id: number) =>
		request<CleanupScanResult>(`/api/torrents/${id}/cleanup`, 'POST', { mode: 'scan' });

	/** One request per torrent, so each passes the server's checks on fresh data. */
	clean = async (ids: number[], onProgress: (done: number) => void) => {
		const total = { deleted: 0, freed: 0, failed: [] as CleanupFailure[] };
		for (const [i, id] of ids.entries()) {
			try {
				const r = await request<CleanupDeleteResult>(`/api/torrents/${id}/cleanup`, 'POST', {
					mode: 'delete'
				});
				total.deleted += r.deleted;
				total.freed += r.freed;
				total.failed.push(...r.failed);
			} catch (e) {
				total.failed.push({ name: this.byId(id)?.name ?? `Torrent ${id}`, error: messageOf(e) });
			}
			onProgress(i + 1);
		}
		await Promise.all([this.refresh(), this.refreshJunk()]);
		return total;
	};

	byId = (id: number): Torrent | undefined => this.torrents.find((t) => t.id === id);
}

export const store = new TorrentStore();

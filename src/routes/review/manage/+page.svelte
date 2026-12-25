<script lang="ts">
	import { onMount } from 'svelte';
	import Icon from '$lib/components/Icon.svelte';
	import Modal from '$lib/components/Modal.svelte';
	import { fmtBytes, plural } from '$lib/format';
	import { readReviewPrefs, reviewKey, writeReviewPrefs } from '$lib/review';
	import { store } from '$lib/stores/torrents.svelte';
	import type { ReviewClearResult, ReviewItem } from '$lib/types';

	/* Every reviewable media file with its current decision:
	 * undecided (wanted), kept (wanted + kept mask), rejected (deselected,
	 * still on disk), deleted (deselected + deleted from disk — Transmission
	 * keeps listing it until the torrent goes away). */

	type RowState = 'undecided' | 'kept' | 'rejected' | 'deleted';

	interface Row {
		item: ReviewItem;
		state: RowState;
	}

	const STATE_LABEL: Record<RowState, string> = {
		undecided: 'Undecided',
		kept: 'Kept',
		rejected: 'Rejected',
		deleted: 'Deleted'
	};

	let loading = $state(true);
	let loadError = $state('');
	let rows = $state<Row[]>([]);
	let filter = $state<'all' | 'undecided' | 'kept' | 'rejected'>('all');
	let search = $state('');
	/** key of the row with an action in flight — disables just that row */
	let busyKey = $state<string | null>(null);

	let kept = new Set<string>();
	let cleared = new Set<string>();

	function savePrefs() {
		writeReviewPrefs({ kept: [...kept], cleared: [...cleared] });
	}

	async function load() {
		loading = true;
		loadError = '';
		try {
			const res = await fetch('/api/review');
			const body = await res.json();
			if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
			const deck = body.deck as ReviewItem[];
			const rejected = body.rejected as ReviewItem[];

			const next: Row[] = [];
			const seen = new Set<string>();
			for (const item of deck) {
				const k = reviewKey(item);
				seen.add(k);
				next.push({ item, state: kept.has(k) ? 'kept' : 'undecided' });
			}
			for (const item of rejected) {
				const k = reviewKey(item);
				seen.add(k);
				next.push({ item, state: cleared.has(k) ? 'deleted' : 'rejected' });
			}
			rows = next;

			// prune decision keys whose files vanished (torrent removed etc.)
			const keptSize = kept.size;
			const clearedSize = cleared.size;
			kept = new Set([...kept].filter((k) => seen.has(k)));
			cleared = new Set([...cleared].filter((k) => seen.has(k)));
			if (kept.size !== keptSize || cleared.size !== clearedSize) savePrefs();
		} catch (e) {
			loadError = e instanceof Error ? e.message : String(e);
		} finally {
			loading = false;
		}
	}

	onMount(() => {
		const p = readReviewPrefs();
		kept = new Set(p.kept);
		cleared = new Set(p.cleared);
		void load();
	});

	const counts = $derived({
		all: rows.length,
		undecided: rows.filter((r) => r.state === 'undecided').length,
		kept: rows.filter((r) => r.state === 'kept').length,
		rejected: rows.filter((r) => r.state === 'rejected' || r.state === 'deleted').length
	});

	const visible = $derived(
		rows.filter((r) => {
			if (filter === 'undecided' && r.state !== 'undecided') return false;
			if (filter === 'kept' && r.state !== 'kept') return false;
			if (filter === 'rejected' && r.state !== 'rejected' && r.state !== 'deleted') return false;
			const q = search.trim().toLowerCase();
			if (q && !r.item.name.toLowerCase().includes(q) && !r.item.torrentName.toLowerCase().includes(q)) {
				return false;
			}
			return true;
		})
	);

	const rejectedBytes = $derived(
		rows.filter((r) => r.state === 'rejected').reduce((s, r) => s + r.item.length, 0)
	);

	/* ---------- row actions ---------- */

	function patch(key: string, state: RowState) {
		rows = rows.map((r) => (reviewKey(r.item) === key ? { ...r, state } : r));
	}

	async function run(key: string, fn: () => Promise<void> | void) {
		if (busyKey) return;
		busyKey = key;
		try {
			await fn();
		} finally {
			busyKey = null;
		}
	}

	async function setWanted(item: ReviewItem, wanted: boolean): Promise<boolean> {
		try {
			const res = await fetch(`/api/torrents/${item.torrentId}/action`, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ action: 'set-files', indices: [item.index], wanted })
			});
			const json = await res.json().catch(() => null);
			if (!res.ok) throw new Error(json?.error ?? `HTTP ${res.status}`);
			return true;
		} catch (e) {
			store.setFlash(e instanceof Error ? e.message : String(e), 'error');
			return false;
		}
	}

	function keep(row: Row) {
		const k = reviewKey(row.item);
		void run(k, () => {
			kept.add(k);
			savePrefs();
			patch(k, 'kept');
		});
	}

	function unkeep(row: Row) {
		const k = reviewKey(row.item);
		void run(k, () => {
			kept.delete(k);
			savePrefs();
			patch(k, 'undecided');
		});
	}

	function reject(row: Row) {
		const k = reviewKey(row.item);
		void run(k, async () => {
			if (!(await setWanted(row.item, false))) return;
			void store.refreshJunk();
			patch(k, 'rejected');
		});
	}

	function restore(row: Row) {
		const k = reviewKey(row.item);
		void run(k, async () => {
			if (!(await setWanted(row.item, true))) return;
			if (cleared.delete(k)) savePrefs();
			void store.refreshJunk();
			patch(k, 'undecided');
		});
	}

	function deleteOne(row: Row) {
		const k = reviewKey(row.item);
		void run(k, async () => {
			try {
				const res = await fetch('/api/review', {
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify({ items: [{ id: row.item.torrentId, index: row.item.index }] })
				});
				const json = await res.json();
				if (!res.ok) throw new Error(json.error ?? `HTTP ${res.status}`);
				if (json.deleted === 1) {
					store.setFlash(`Deleted ${displayName(row.item)}, freed ${fmtBytes(json.freed)}`);
				} else if (json.skipped?.length || json.failed?.length) {
					const why = json.skipped?.[0]?.reason ?? json.failed?.[0]?.error ?? 'not deleted';
					store.setFlash(why, 'error');
					return;
				}
				// deleted=0 without failures: nothing on disk — still counts as cleared
				cleared.add(k);
				savePrefs();
				patch(k, 'deleted');
				void store.refreshJunk();
			} catch (e) {
				store.setFlash(e instanceof Error ? e.message : String(e), 'error');
			}
		});
	}

	/** Deleting is permanent, so a single row asks first as well. */
	let deleteTarget = $state<Row | null>(null);

	/* ---------- delete all rejected ---------- */

	let clearOpen = $state(false);
	let clearing = $state(false);

	const clearable = $derived(rows.filter((r) => r.state === 'rejected'));

	function locationAllowed(dir: string): boolean {
		return store.locations.some((loc) => {
			const l = loc.replace(/\/+$/, '') || '/';
			return dir === l || dir.startsWith(l + '/');
		});
	}

	const blockedClearable = $derived(clearable.filter((r) => !locationAllowed(r.item.downloadDir)));

	async function doClear() {
		if (clearable.length === 0 || clearing) return;
		clearing = true;
		try {
			const res = await fetch('/api/review', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					items: clearable.map((r) => ({ id: r.item.torrentId, index: r.item.index }))
				})
			});
			const json = (await res.json()) as ReviewClearResult & { error?: string };
			if (!res.ok) throw new Error(json.error ?? `HTTP ${res.status}`);
			if (json.failed.length === 0 && json.skipped.length === 0) {
				store.setFlash(`Deleted ${plural(json.deleted, 'file')}, freed ${fmtBytes(json.freed)}`);
				for (const r of clearable) cleared.add(reviewKey(r.item));
				savePrefs();
			} else {
				store.setFlash(
					`Deleted ${json.deleted}, freed ${fmtBytes(json.freed)}. ${json.failed.length + json.skipped.length} not deleted.`,
					'error'
				);
			}
			clearOpen = false;
			await load();
			void store.refreshJunk();
		} catch (e) {
			store.setFlash(e instanceof Error ? e.message : String(e), 'error');
		} finally {
			clearing = false;
		}
	}

	/* ---------- display ---------- */

	function displayName(item: ReviewItem): string {
		const p = `${item.torrentName}/`;
		return item.name.startsWith(p) ? item.name.slice(p.length) : item.name;
	}

	const FILTERS = [
		{ key: 'all', label: 'All' },
		{ key: 'undecided', label: 'Undecided' },
		{ key: 'kept', label: 'Kept' },
		{ key: 'rejected', label: 'Rejected' }
	] as const;
</script>

<svelte:head><title>Review decisions, txdl</title></svelte:head>

<div class="band head on-band">
	<div>
		<a class="back" href="/review"><Icon name="chevronLeft" size={14} />Review media</a>
		<h1>Decisions</h1>
	</div>
	<div class="filters">
		<div class="tabs" role="group" aria-label="Filter by decision">
			{#each FILTERS as f (f.key)}
				<button aria-pressed={filter === f.key} onclick={() => (filter = f.key)}>
					{f.label} <span>{counts[f.key]}</span>
				</button>
			{/each}
		</div>
	</div>
</div>

<div class="sheet">
	<div class="tools">
		<input type="search" placeholder="Search files or torrents" aria-label="Search files or torrents" bind:value={search} />
		<button class="btn" onclick={() => void load()}>Refresh</button>
		{#if clearable.length > 0}
			<span class="dim">{plural(clearable.length, 'rejected file')}, about {fmtBytes(rejectedBytes)}, still on disk.</span>
			<button class="btn go" onclick={() => (clearOpen = true)}>Delete…</button>
		{/if}
	</div>

	{#if loading}
		<p class="dim" role="status">Loading decisions…</p>
	{:else if loadError}
		<div class="empty">
			<h2>Can’t load the decisions</h2>
			<p>{loadError}</p>
			<button class="btn" onclick={() => void load()}>Try again</button>
		</div>
	{:else if visible.length === 0}
		<div class="empty">
			<h2>{rows.length === 0 ? 'No media files' : 'Nothing matches'}</h2>
			<p>
				{rows.length === 0
					? 'Videos and images show up here once they have fully downloaded.'
					: 'Try another decision or a shorter search.'}
			</p>
		</div>
	{:else}
		<div class="wrap">
			<table class="data-table">
				<thead>
					<tr>
						<th class="col-state">Decision</th>
						<th>File</th>
						<th class="num col-size">Size</th>
						<th class="num col-act"><span class="visually-hidden">Change</span></th>
					</tr>
				</thead>
				<tbody>
					{#each visible as row (reviewKey(row.item))}
						{@const busy = busyKey === reviewKey(row.item)}
						<tr>
							<td><span class="state {row.state}">{STATE_LABEL[row.state]}</span></td>
							<td class="file">
								{#if row.state !== 'deleted'}
									<a href={`/torrent/${row.item.torrentId}/play?file=${row.item.index}`} title={row.item.name}>{displayName(row.item)}</a>
								{:else}
									<s title={row.item.name}>{displayName(row.item)}</s>
								{/if}
								<span class="dim">{row.item.torrentName}</span>
							</td>
							<td class="num">{fmtBytes(row.item.length)}</td>
							<td class="num">
								<span class="change">
									{#if row.state === 'undecided'}
										<button class="btn small" onclick={() => keep(row)} disabled={busy}>Keep</button>
										<button class="btn small danger" onclick={() => reject(row)} disabled={busy}>Reject</button>
									{:else if row.state === 'kept'}
										<button class="btn small" onclick={() => unkeep(row)} disabled={busy} title="Put it back in the review deck">Undo keep</button>
									{:else if row.state === 'rejected'}
										<button class="btn small" onclick={() => restore(row)} disabled={busy}>Restore</button>
										<button class="btn small danger" onclick={() => (deleteTarget = row)} disabled={busy}>Delete…</button>
									{:else}
										<button class="btn small" onclick={() => restore(row)} disabled={busy} title="Transmission downloads the file again">Download again</button>
									{/if}
								</span>
							</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	{/if}
</div>

{#if clearOpen}
	<Modal title={`Delete ${plural(clearable.length, 'rejected file')}?`} onclose={() => (clearOpen = false)} busy={clearing}>
		<p>This frees about {fmtBytes(rejectedBytes)} and can’t be undone.</p>
		{#if blockedClearable.length > 0}
			<p class="note">
				{plural(blockedClearable.length, 'file')} will stay: cleanup is off for {blockedClearable.length === 1 ? 'its' : 'their'}
				folder. Turn it on from the torrent’s page.
			</p>
		{/if}
		{#snippet footer()}
			<button class="btn" onclick={() => (clearOpen = false)} disabled={clearing}>Cancel</button>
			<button class="btn destroy" onclick={() => void doClear()} disabled={clearing}>
				{clearing ? 'Deleting…' : `Delete ${plural(clearable.length, 'file')}`}
			</button>
		{/snippet}
	</Modal>
{/if}

{#if deleteTarget}
	{@const row = deleteTarget}
	<Modal title={`Delete ${displayName(row.item)}?`} onclose={() => (deleteTarget = null)}>
		<p>This frees about {fmtBytes(row.item.length)} and can’t be undone.</p>
		{#snippet footer()}
			<button class="btn" onclick={() => (deleteTarget = null)}>Cancel</button>
			<button
				class="btn destroy"
				onclick={() => {
					deleteTarget = null;
					deleteOne(row);
				}}
			>
				Delete file
			</button>
		{/snippet}
	</Modal>
{/if}

<style>
	.head {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-end;
		justify-content: space-between;
		gap: 12px 24px;
		padding: 4px var(--gutter) 14px;
	}

	.back {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		margin-left: -3px;
		color: var(--band-dim);
	}

	.back:hover {
		color: var(--band-ink);
	}

	h1 {
		margin-top: 4px;
		font-size: 21px;
		font-weight: 600;
		letter-spacing: -0.015em;
		line-height: 1.3;
	}

	.tabs {
		display: flex;
		flex-wrap: wrap;
		gap: 2px;
	}

	.tabs button {
		min-height: 30px;
		padding: 0 12px;
		border: 0;
		border-radius: 8px;
		background: none;
		color: var(--band-dim);
		font-weight: 500;
		cursor: pointer;
	}

	.tabs button:hover {
		background: var(--band-raise);
		color: var(--band-ink);
	}

	.tabs button[aria-pressed='true'] {
		background: var(--sheet);
		color: var(--ink);
	}

	.tabs span {
		margin-left: 2px;
		font-weight: 400;
	}

	.tools {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px 10px;
		margin-bottom: 14px;
	}

	.tools input {
		width: min(260px, 100%);
	}

	.tools .dim {
		margin-left: auto;
	}

	/* cell padding hangs in the gutter, so text lines up with the title */
	.wrap {
		margin-inline: -10px;
		overflow-x: auto;
	}

	.data-table {
		min-width: 640px;
		table-layout: fixed;
	}

	.col-state {
		width: 104px;
	}

	.col-size {
		width: 90px;
	}

	.col-act {
		width: 190px;
	}

	.state {
		font-weight: 500;
	}

	.state.undecided,
	.state.deleted {
		color: var(--ink-2);
	}

	.state.kept {
		color: var(--blue);
	}

	.state.rejected {
		color: light-dark(oklch(0.5 0.11 75), var(--yellow));
	}

	.file {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.file a {
		color: var(--ink);
		font-weight: 500;
	}

	.file .dim {
		margin-left: 10px;
	}

	s {
		color: var(--ink-2);
	}

	.change {
		display: inline-flex;
		gap: 6px;
	}
</style>

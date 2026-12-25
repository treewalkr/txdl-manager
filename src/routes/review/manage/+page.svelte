<script lang="ts">
	import { onMount } from 'svelte';
	import { messageOf, request } from '$lib/api';
	import DeleteFilesDialog from '$lib/components/DeleteFilesDialog.svelte';
	import Icon from '$lib/components/Icon.svelte';
	import { fmtBytes, plural } from '$lib/format';
	import { withoutFolder } from '$lib/path';
	import { loadDecisions, reviewKey } from '$lib/review';
	import { store } from '$lib/stores/torrents.svelte';
	import type { ReviewItem, ReviewMedia } from '$lib/types';

	/** Deleted files stay in Transmission's list until their torrent goes. */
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
	let busyKey = $state<string | null>(null);

	let decisions: ReturnType<typeof loadDecisions>;

	async function load() {
		loading = true;
		loadError = '';
		try {
			const { deck, rejected } = await request<ReviewMedia>('/api/review');
			const { kept, cleared } = decisions;
			rows = [
				...deck.map((item): Row => ({ item, state: kept.has(reviewKey(item)) ? 'kept' : 'undecided' })),
				...rejected.map((item): Row => ({
					item,
					state: cleared.has(reviewKey(item)) ? 'deleted' : 'rejected'
				}))
			];
			// forget decisions about files that no longer exist
			const listed = new Set(rows.map((r) => reviewKey(r.item)));
			for (const set of [kept, cleared]) for (const k of set) if (!listed.has(k)) set.delete(k);
			decisions.save();
		} catch (e) {
			loadError = messageOf(e);
		} finally {
			loading = false;
		}
	}

	onMount(() => {
		decisions = loadDecisions();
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

	function patch(row: Row, state: RowState) {
		rows = rows.map((r) => (r.item === row.item ? { ...r, state } : r));
	}

	function setKept(row: Row, on: boolean) {
		if (on) decisions.kept.add(reviewKey(row.item));
		else decisions.kept.delete(reviewKey(row.item));
		decisions.save();
		patch(row, on ? 'kept' : 'undecided');
	}

	async function setWanted(row: Row, wanted: boolean) {
		busyKey = reviewKey(row.item);
		if (await store.setWanted(row.item.torrentId, row.item.index, wanted)) {
			if (wanted && decisions.cleared.delete(reviewKey(row.item))) decisions.save();
			patch(row, wanted ? 'undecided' : 'rejected');
		}
		busyKey = null;
	}

	let deleting = $state.raw<ReviewItem[]>([]);
	const rejected = $derived(rows.filter((r) => r.state === 'rejected').map((r) => r.item));

	const rejectedBytes = $derived(
		rejected.reduce((s, i) => s + i.length, 0)
	);

	function onDeleted() {
		for (const item of deleting) decisions.cleared.add(reviewKey(item));
		decisions.save();
		void load();
	}

	const displayName = (item: ReviewItem) => withoutFolder(item.name, item.torrentName);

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
		{#if rejected.length > 0}
			<span class="dim">{plural(rejected.length, 'rejected file')}, about {fmtBytes(rejectedBytes)}, still on disk.</span>
			<button class="btn go" onclick={() => (deleting = rejected)}>Delete…</button>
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
										<button class="btn small" onclick={() => setKept(row, true)} disabled={busy}>Keep</button>
										<button class="btn small danger" onclick={() => void setWanted(row, false)} disabled={busy}>Reject</button>
									{:else if row.state === 'kept'}
										<button class="btn small" onclick={() => setKept(row, false)} disabled={busy} title="Put it back in the review deck">Undo keep</button>
									{:else if row.state === 'rejected'}
										<button class="btn small" onclick={() => void setWanted(row, true)} disabled={busy}>Restore</button>
										<button class="btn small danger" onclick={() => (deleting = [row.item])} disabled={busy}>Delete…</button>
									{:else}
										<button class="btn small" onclick={() => void setWanted(row, true)} disabled={busy} title="Transmission downloads the file again">Download again</button>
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

{#if deleting.length > 0}
	<DeleteFilesDialog items={deleting} onclose={() => (deleting = [])} ondeleted={onDeleted} />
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
		border-radius: var(--r);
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
		color: var(--yellow-text);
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

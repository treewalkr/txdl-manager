<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import ConnectionNotice from '$lib/components/ConnectionNotice.svelte';
	import CleanDialog from '$lib/components/CleanDialog.svelte';
	import Icon from '$lib/components/Icon.svelte';
	import MoveDialog from '$lib/components/MoveDialog.svelte';
	import RemoveDialog from '$lib/components/RemoveDialog.svelte';
	import Track from '$lib/components/Track.svelte';
	import { fmtBytes, fmtDate, fmtDay, fmtDuration, fmtHours, fmtRatio, fmtSpeed, plural } from '$lib/format';
	import { isPlayableMedia } from '$lib/media';
	import { isStopped, standing } from '$lib/pipeline';
	import { statusInfo } from '$lib/status';
	import { store } from '$lib/stores/torrents.svelte';
	import type { CleanupScanResult } from '$lib/types';

	const id = $derived(Number(page.params?.id ?? Number.NaN));

	const summary = $derived(store.byId(id));
	const detail = $derived(store.detail && store.detail.id === id ? store.detail : null);
	const torrent = $derived(detail ?? summary ?? null);
	const pipeline = $derived(store.pipelines.get(id) ?? null);
	const files = $derived(detail?.files ?? []);
	const stats = $derived(detail?.fileStats ?? []);

	let dialog = $state<'clean' | 'move' | 'relocate' | 'remove' | null>(null);

	$effect(() => {
		store.watchDetail(Number.isInteger(id) ? id : null);
		return () => store.watchDetail(null);
	});

	// when the torrent disappears (removed here or elsewhere) after at least one
	// successful state fetch, go back to the list
	$effect(() => {
		if (store.lastUpdated > 0 && store.connected && !summary && !detail) void goto('/');
	});

	// ---------- deselected files still on disk ----------

	let scan = $state.raw<CleanupScanResult | null>(null);
	let scanError = $state('');

	/** Changes whenever the deselected set does, and with nothing else. */
	const deselected = $derived(
		stats.flatMap((s, i) => (s.wanted === false ? [i] : [])).join(',')
	);
	const onDisk = $derived(new Map((scan?.junk ?? []).map((j) => [j.index, j])));

	// reading the disk is free of side effects, so do it without being asked
	$effect(() => {
		void store.junk[id]?.bytes; // a finished cleanup changes this
		if (deselected) void rescan(id);
		else scan = null;
	});

	async function rescan(forId: number) {
		const r = await store.scan(forId);
		if (forId !== id) return;
		scanError = 'error' in r ? r.error : '';
		scan = 'error' in r ? null : r;
	}

	async function setCleanup(on: boolean) {
		if (torrent && (await store.setLocation(torrent.downloadDir, on))) await rescan(id);
	}

	async function setWanted(index: number, wanted: boolean) {
		await store.act(id, { action: 'set-files', indices: [index], wanted });
	}

	// ---------- the next step ----------

	const stopped = $derived(torrent ? isStopped(torrent) : false);

	const why = $derived.by(() => {
		if (!torrent || !pipeline) return '';
		const hr = pipeline.hr;
		switch (pipeline.stage) {
			case 'attention':
				return 'If the drive is unplugged, reconnect it and resume. If the files moved, set their new folder.';
			case 'download':
				return `${fmtBytes(torrent.leftUntilDone)} left to fetch.`;
			case 'seed':
				return `${fmtBytes(torrent.sizeWhenDone)} has to seed for ${fmtHours(hr.required)}. Time only counts while seeding.`;
			case 'clean':
				return 'You deselected these files, but they still take up space.';
			case 'move':
				return hr.excluded
					? 'You skipped its seed time, and nothing is left to clean.'
					: 'Its seed time is done, and nothing is left to clean.';
			case 'remove':
				return 'Transmission no longer needs this one. Removing it keeps the files.';
		}
	});

	const fileRows = $derived.by(() => {
		const nested = files.length > 1 && files.some((f) => f.name.includes('/'));
		return files.map((f, i) => {
			const path = nested ? f.name.split('/').slice(1).join('/') || f.name : f.name;
			const cut = path.lastIndexOf('/') + 1;
			const done = stats[i]?.bytesCompleted ?? f.bytesCompleted;
			return {
				i,
				path,
				folder: path.slice(0, cut),
				name: path.slice(cut),
				length: f.length,
				wanted: stats[i]?.wanted ?? true,
				share: f.length > 0 ? done / f.length : 1,
				playable: isPlayableMedia(f.name),
				complete: done >= f.length
			};
		});
	});
	const wantedCount = $derived(fileRows.filter((r) => r.wanted).length);
</script>

<svelte:head>
	<title>{torrent ? `${torrent.name}, txdl` : 'txdl'}</title>
</svelte:head>

<div class="band head">
	<a class="back" href="/"><Icon name="chevronLeft" size={14} />Torrents</a>
	{#if torrent}
		<h1>{torrent.name}</h1>
		{#if pipeline}
			<Track {pipeline} {torrent} large />
		{/if}
	{:else}
		<h1>{store.error ? 'Torrent' : 'Loading…'}</h1>
	{/if}
</div>

{#if !store.connected && store.error}
	<ConnectionNotice full={!torrent} />
{/if}

{#if torrent && pipeline}
	<div class="sheet">
		<section class="next">
			<div>
				<h2 class:bad={pipeline.stage === 'attention'}>{standing(torrent, pipeline)}</h2>
				<p class="dim">{why}</p>
			</div>
			<div class="actions">
				{#if pipeline.stage === 'clean'}
					<button class="btn go" onclick={() => (dialog = 'clean')}>Clean up…</button>
				{/if}
				<button
					class="btn"
					class:primary={stopped && (pipeline.stage === 'download' || pipeline.stage === 'seed')}
					onclick={() => void store.act(id, { action: stopped ? 'start' : 'stop' })}
				>
					<Icon name={stopped ? 'play' : 'pause'} size={14} />{stopped ? 'Resume' : 'Pause'}
				</button>
				<button class="btn" onclick={() => void store.act(id, { action: 'verify' })}>Verify files</button>
				{#if pipeline.stage === 'attention'}
					<button class="btn" onclick={() => (dialog = 'relocate')}>Set folder…</button>
				{:else}
					<button class="btn" class:go={pipeline.stage === 'move'} onclick={() => (dialog = 'move')}>Move…</button>
				{/if}
				<button class="btn" class:go={pipeline.stage === 'remove'} class:danger={pipeline.stage !== 'remove'} onclick={() => (dialog = 'remove')}>
					Remove…
				</button>
			</div>
		</section>

		{#if torrent.error !== 0}
			<p class="note error">Transmission says: {torrent.errorString}</p>
		{/if}

		<div class="columns">
			<section>
				<div class="section-head">
					<h2>Files</h2>
					{#if fileRows.length > 0}
						<span class="dim">
							{wantedCount} of {plural(fileRows.length, 'file')} selected.
							{#if fileRows.length > 1}
								{torrent.percentDone < 1 ? 'Uncheck one to stop downloading it.' : 'Uncheck one to clean it up.'}
							{/if}
						</span>
					{/if}
					{#if pipeline.junkBytes > 0 && pipeline.stage !== 'clean'}
						<button class="btn small" onclick={() => (dialog = 'clean')}>Clean up {fmtBytes(pipeline.junkBytes)}…</button>
					{/if}
				</div>

				{#if scan && !scan.mapped}
					<p class="note">
						txdl can’t check the deselected files: it doesn’t see <code>{scan.downloadDir}</code>. Add a
						folder covering it to <code>HOST_DOWNLOAD_ROOTS</code> in <code>.env</code>, mount it at the
						same path in docker-compose.yml, then restart.
					</p>
				{:else if scan && !scan.enabled}
					<div class="note gate">
						<span>Cleanup is off for <code>{scan.downloadDir}</code>. Turning it on lets txdl delete deselected files there.</span>
						<button class="btn small" onclick={() => void setCleanup(true)}>Turn on</button>
					</div>
				{:else if scanError}
					<p class="note error">Couldn’t check the disk for deselected files: {scanError}</p>
				{/if}

				{#if fileRows.length === 0}
					<p class="dim">{detail ? 'No file list yet. Magnet links fetch it first.' : 'Loading files…'}</p>
				{:else}
					<table class="data-table">
						<thead>
							<tr>
								<th class="want"><span class="visually-hidden">Selected</span></th>
								<th>Name</th>
								<th class="num">Size</th>
								<th class="num">Done</th>
							</tr>
						</thead>
						<tbody>
							{#each fileRows as row (row.i)}
								{@const left = onDisk.get(row.i)}
								<tr class:off={!row.wanted}>
									<td class="want">
										<input
											type="checkbox"
											checked={row.wanted}
											onchange={(e) => void setWanted(row.i, e.currentTarget.checked)}
											aria-label="Download {row.path}"
										/>
									</td>
									<td class="file" title={row.path}>
										<span class="file-line">
											{#if row.playable && row.complete}
												<a href={`/torrent/${id}/play?file=${row.i}`} aria-label="Play {row.path}">
													<Icon name="watch" />
													<span class="path"><span class="dim">{row.folder}</span>{row.name}</span>
												</a>
											{:else}
												<span class="path"><span class="dim">{row.folder}</span>{row.name}</span>
											{/if}
											{#if left && left.sizeOnDisk > 0}
												<span class="tag">{fmtBytes(left.sizeOnDisk)} {left.partial ? 'partial ' : ''}on disk</span>
											{/if}
										</span>
									</td>
									<td class="num">{fmtBytes(row.length)}</td>
									<td class="num" class:dim={!row.wanted || row.complete}>{Math.floor(row.share * 100)}%</td>
								</tr>
							{/each}
						</tbody>
					</table>
				{/if}
			</section>

			<aside>
				<h2>Details</h2>
				<dl>
					<dt>Status</dt>
					<dd>{statusInfo(torrent).label}</dd>
					<dt>Speed</dt>
					<dd>
						{#if torrent.rateDownload + torrent.rateUpload > 0}
							{fmtSpeed(torrent.rateDownload)} down, {fmtSpeed(torrent.rateUpload)} up
						{:else}
							Idle
						{/if}
					</dd>
					<dt>Peers</dt>
					<dd>{torrent.peersSendingToUs} sending, {torrent.peersGettingFromUs} receiving</dd>
					<dt>Uploaded</dt>
					<dd>{fmtBytes(torrent.uploadedEver)}, ratio {fmtRatio(torrent.uploadRatio)}</dd>
					<dt>Seeded</dt>
					<dd>
						{fmtDuration(torrent.secondsSeeding)}
						{#if pipeline.hr.inGroup}
							<button class="link" onclick={() => void store.setHr([id], 'exclude')}>Skip seed time</button>
						{:else if pipeline.hr.excluded && !pipeline.hr.met}
							<button class="link" onclick={() => void store.setHr([id], 'include')}>Restore seed time</button>
						{/if}
					</dd>
					<dt>Added</dt>
					<dd title={fmtDate(torrent.dateAdded)}>{fmtDay(torrent.dateAdded)}</dd>
					<dt>Finished</dt>
					<dd title={fmtDate(torrent.dateDone)}>{fmtDay(torrent.dateDone)}</dd>
					<dt>Active</dt>
					<dd>{fmtDate(torrent.activityDate)}</dd>
					<dt>Folder</dt>
					<dd>
						<code>{torrent.downloadDir}</code>
						{#if scan?.enabled}
							<span class="allowed">Cleanup is on here. <button class="link" onclick={() => void setCleanup(false)}>Turn off</button></span>
						{/if}
					</dd>
				</dl>
			</aside>
		</div>
	</div>
{/if}

{#if torrent && dialog === 'clean'}
	<CleanDialog ids={[id]} onclose={() => (dialog = null)} />
{:else if torrent && dialog === 'remove'}
	<RemoveDialog ids={[id]} onclose={() => (dialog = null)} />
{:else if torrent && dialog}
	<MoveDialog ids={[id]} relocate={dialog === 'relocate'} onclose={() => (dialog = null)} />
{/if}

<style>
	.head {
		padding: 4px var(--gutter) 18px;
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
		margin: 4px 0 16px;
		font-size: 21px;
		font-weight: 600;
		letter-spacing: -0.015em;
		line-height: 1.3;
		overflow-wrap: anywhere;
	}

	.next {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 12px 24px;
		padding-bottom: 18px;
	}

	.next h2 {
		font-size: 17px;
	}

	h2 {
		font-size: 15px;
		font-weight: 600;
		letter-spacing: -0.005em;
	}

	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}

	.columns {
		display: grid;
		grid-template-columns: minmax(0, 1fr) 300px;
		gap: 40px;
		align-items: start;
		margin-top: 12px;
	}

	.section-head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px 12px;
		min-height: 28px;
		margin-bottom: 6px;
	}

	.section-head .btn {
		margin-left: auto;
	}

	.columns .note {
		margin-bottom: 10px;
	}

	.gate {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 14px;
	}

	.gate .btn {
		flex: none;
	}

	.data-table {
		table-layout: fixed;
	}

	.data-table .want {
		width: 28px;
		padding-inline: 2px 0;
	}

	.data-table th.num {
		width: 88px;
	}

	.data-table th.num:last-child {
		width: 64px;
	}

	.file-line {
		display: flex;
		align-items: center;
		gap: 10px;
		min-width: 0;
	}

	.file a {
		display: flex;
		align-items: center;
		gap: 7px;
		min-width: 0;
	}

	.file a .path {
		color: var(--ink);
	}

	.path {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.off .path {
		color: var(--ink-2);
		text-decoration: line-through;
		text-decoration-color: color-mix(in oklab, var(--ink-2) 60%, transparent);
	}

	aside h2 {
		min-height: 28px;
		margin-bottom: 6px;
		line-height: 28px;
	}

	dl {
		display: grid;
		grid-template-columns: auto 1fr;
		gap: 7px 16px;
		margin: 0;
		padding-top: 7px;
		border-top: 1px solid var(--line);
	}

	dt {
		color: var(--ink-2);
	}

	dd {
		margin: 0;
	}

	.allowed {
		display: block;
		color: var(--ink-2);
	}

	.link {
		padding: 0;
		border: 0;
		background: none;
		color: var(--blue);
		cursor: pointer;
	}

	.link:hover {
		text-decoration: underline;
		text-underline-offset: 2px;
	}

	@media (max-width: 720px) {
		.file-line {
			flex-wrap: wrap;
			gap: 2px 10px;
		}
	}

	@media (max-width: 960px) {
		.columns {
			grid-template-columns: minmax(0, 1fr);
			gap: 28px;
		}
	}
</style>

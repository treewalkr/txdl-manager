<script lang="ts">
	import Icon, { type IconName } from '$lib/components/Icon.svelte';
	import PipelineNav from '$lib/components/PipelineNav.svelte';
	import Track from '$lib/components/Track.svelte';
	import ConnectionNotice from '$lib/components/ConnectionNotice.svelte';
	import CleanDialog from '$lib/components/CleanDialog.svelte';
	import Menu from '$lib/components/Menu.svelte';
	import MoveDialog from '$lib/components/MoveDialog.svelte';
	import RemoveDialog from '$lib/components/RemoveDialog.svelte';
	import { request } from '$lib/api';
	import { browser } from '$app/environment';
	import { goto } from '$app/navigation';
	import { onMount, tick } from 'svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import { fmtBytes, fmtDuration, fmtRatio, fmtSpeed, plural } from '$lib/format';
	import { hrRuleHint } from '$lib/hr';
	import { isVideoFile } from '$lib/media';
	import {
		inStage,
		isStopped,
		progressRank,
		standing,
		type Pipeline,
		type StageFilter
	} from '$lib/pipeline';
	import { applySelection } from '$lib/selection';
	import {
		ACTIONS_WIDTH,
		COLUMNS,
		DEFAULT_NAME_WIDTH,
		DEFAULT_PREFS,
		NAME_WIDTH_MAX,
		NAME_WIDTH_MIN,
		PREFS_STORAGE_KEY,
		clampNameWidth,
		parsePrefs,
		serializePrefs,
		tableMinWidth,
		visibleDataColumns,
		type ColumnDef,
		type ColumnKey,
		type ColumnPrefs
	} from '$lib/columns';
	import {
		DEFAULT_GROUPING,
		GROUPING_STORAGE_KEY,
		groupTorrents,
		parseGroupingPrefs,
		serializeGroupingPrefs,
		type GroupingPrefs,
		type TorrentGroup
	} from '$lib/grouping';
	import { matchesFilter, statusInfo, type FilterKey } from '$lib/status';
	import { store } from '$lib/stores/torrents.svelte';
	import { view } from '$lib/stores/view.svelte';
	import type { Torrent } from '$lib/types';

	/** The list has no file data, so look the files up and play the largest video. */
	async function playVideo(id: number) {
		try {
			const { torrent } = await request<{ torrent: Torrent }>(`/api/torrents/${id}`);
			let best = -1;
			const files = torrent.files ?? [];
			files.forEach((f, i) => {
				const done = torrent.fileStats?.[i]?.bytesCompleted ?? f.bytesCompleted;
				if (!isVideoFile(f.name) || done < f.length) return;
				if (best < 0 || f.length > files[best].length) best = i;
			});
			if (best < 0) store.setFlash('No finished video in this torrent', 'error');
			else await goto(`/torrent/${id}/play?file=${best}`);
		} catch {
			store.setFlash('Couldn’t load the file list', 'error');
		}
	}

	let prefs = $state<ColumnPrefs>(
		browser ? parsePrefs(localStorage.getItem(PREFS_STORAGE_KEY)) : DEFAULT_PREFS
	);

	$effect(() => {
		if (browser) localStorage.setItem(PREFS_STORAGE_KEY, serializePrefs(prefs));
	});

	const initialGrouping = browser
		? parseGroupingPrefs(localStorage.getItem(GROUPING_STORAGE_KEY))
		: DEFAULT_GROUPING;
	let grouping = $state<GroupingPrefs>(initialGrouping);
	const collapsedDirs = new SvelteSet<string>(initialGrouping.collapsed);

	$effect(() => {
		if (browser)
			localStorage.setItem(
				GROUPING_STORAGE_KEY,
				serializeGroupingPrefs({ groupBy: grouping.groupBy, collapsed: [...collapsedDirs] })
			);
	});

	const dataCols = $derived(visibleDataColumns(prefs));

	const NAME_COL = COLUMNS[0];

	function sortBy(col: ColumnDef) {
		if (!col.sortKey) return;
		if (view.sortKey === col.sortKey) view.sortDir = -view.sortDir;
		else {
			view.sortKey = col.sortKey;
			view.sortDir = col.sortKey === 'name' ? 1 : -1;
		}
	}

	function ariaSortOf(col: ColumnDef): 'ascending' | 'descending' | 'none' {
		if (!col.sortKey || view.sortKey !== col.sortKey) return 'none';
		return view.sortDir === 1 ? 'ascending' : 'descending';
	}

	const selection = new SvelteSet<number>();
	let anchorId: number | null = $state(null);

	const MENU_WIDTH = 230;
	let menu = $state.raw<{
		kind: 'row' | 'view';
		ids: number[];
		x: number;
		y: number;
		opener: HTMLElement | null;
	} | null>(null);

	type DialogKind = 'clean' | 'move' | 'relocate' | 'remove';
	let dialog = $state.raw<{ kind: DialogKind; ids: number[] } | null>(null);

	const STATUSES: { key: FilterKey; label: string }[] = [
		{ key: 'all', label: 'Any status' },
		{ key: 'downloading', label: 'Downloading' },
		{ key: 'seeding', label: 'Seeding' },
		{ key: 'paused', label: 'Paused' },
		{ key: 'complete', label: 'Complete' }
	];

	const loaded = $derived(store.lastUpdated > 0);
	const pipe = (t: Torrent): Pipeline => store.pipelines.get(t.id)!;

	const staged = $derived(store.torrents.filter((t) => inStage(pipe(t), view.stage)));

	const places = $derived.by(() => {
		const m = new Map<string, number>();
		if (view.place) m.set(view.place, 0);
		for (const t of staged) m.set(t.downloadDir, (m.get(t.downloadDir) ?? 0) + 1);
		return [...m].sort((a, b) => a[0].localeCompare(b[0]));
	});

	const narrowed = $derived(
		view.query.trim() !== '' || view.status !== 'all' || view.place !== ''
	);

	const filtered = $derived.by(() => {
		const q = view.query.trim().toLowerCase();
		const list = staged.filter(
			(t) =>
				matchesFilter(t, view.status) &&
				(!view.place || t.downloadDir === view.place) &&
				(!q || t.name.toLowerCase().includes(q))
		);
		const key = view.sortKey;
		const dir = view.sortDir;
		return list.sort((a, b) => {
			let r = 0;
			switch (key) {
				case 'name':
					r = a.name.localeCompare(b.name);
					break;
				case 'progress':
					r = progressRank(pipe(a)) - progressRank(pipe(b));
					break;
				case 'size':
					r = a.sizeWhenDone - b.sizeWhenDone;
					break;
				case 'ratio':
					r = a.uploadRatio - b.uploadRatio;
					break;
				case 'seed':
					r = a.secondsSeeding - b.secondsSeeding;
					break;
				default:
					r = a.activityDate - b.activityDate;
			}
			return r * dir;
		});
	});

	/** What the header can't show: a filtered count, or what to do here. */
	const note = $derived.by(() => {
		if (narrowed) return `${filtered.length.toLocaleString()} of ${plural(staged.length, 'torrent')}`;
		if (filtered.length === 0) return '';
		if (view.stage === 'seed') return hrRuleHint();
		if (view.stage === 'attention')
			return 'Drive unplugged? Reconnect it and resume. Files moved? Set their folder.';
		return '';
	});

	const stageAction = $derived.by((): { label: string; run: () => void } | null => {
		const ids = filtered.map((t) => t.id);
		if (ids.length === 0) return null;
		const all = ids.length > 1 ? ` all ${ids.length.toLocaleString()}` : '';
		switch (view.stage) {
			case 'seed': {
				const paused = filtered.filter(isStopped).map((t) => t.id);
				if (paused.length === 0) return null;
				return { label: `Resume ${paused.length} paused`, run: () => void store.act(paused, 'start') };
			}
			case 'clean':
				return { label: `Clean up${all}…`, run: () => openDialog('clean', ids) };
			case 'move':
				return { label: `Move${all}…`, run: () => openDialog('move', ids) };
			case 'remove':
				return { label: `Remove${all}…`, run: () => openDialog('remove', ids) };
			default:
				return null;
		}
	});

	const EMPTY: Record<StageFilter, { title: string; text?: string }> = {
		all: { title: 'No torrents yet', text: 'Add a magnet link or .torrent URL to start.' },
		download: { title: 'Nothing is downloading' },
		seed: { title: 'No seed time owed' },
		clean: { title: 'No junk on disk', text: 'Files you uncheck in a torrent show up here.' },
		move: { title: 'Nothing to move' },
		remove: {
			title: 'Nothing to remove',
			text: 'Torrents show up here once their files are in the archive.'
		},
		attention: { title: 'No errors' }
	};

	function selectStage(stage: StageFilter) {
		if (stage === view.stage) return;
		view.stage = stage;
		clearSelection();
		if (scroller) scroller.scrollTop = 0;
	}

	function clearFilters() {
		view.query = '';
		view.status = 'all';
		view.place = '';
	}

	function openDialog(kind: DialogKind, ids: number[]) {
		menu = null;
		dialog = { kind, ids };
	}

	// ---------- grouping by location ----------

	/** Counts before filtering, so a header can say "3 of 12". */
	const dirTotals = $derived.by(() => {
		const m = new Map<string, number>();
		for (const t of staged) m.set(t.downloadDir, (m.get(t.downloadDir) ?? 0) + 1);
		return m;
	});

	const groups = $derived(grouping.groupBy === 'location' ? groupTorrents(filtered) : null);

	type RenderItem = { kind: 'group'; group: TorrentGroup } | { kind: 'row'; torrent: Torrent };

	/** Rows in the order shown. Selection and arrow keys follow exactly this. */
	const renderItems = $derived.by(() => {
		if (!groups) return filtered.map((torrent): RenderItem => ({ kind: 'row', torrent }));
		const items: RenderItem[] = [];
		for (const g of groups) {
			items.push({ kind: 'group', group: g });
			if (!collapsedDirs.has(g.key))
				for (const torrent of g.rows) items.push({ kind: 'row', torrent });
		}
		return items;
	});

	const filteredIds = $derived(renderItems.flatMap((i) => (i.kind === 'row' ? [i.torrent.id] : [])));
	const selectedIds = $derived([...selection]);
	const picked = $derived(summarize(selectedIds));

	/** What these torrents have in common, to decide which actions to offer. */
	function summarize(ids: number[]) {
		const torrents = ids.map(store.byId).filter((t): t is Torrent => t !== undefined);
		const lines = torrents.map(pipe);
		const stages = new Set(lines.map((p) => p.stage));
		return {
			bytes: torrents.reduce((s, t) => s + t.sizeWhenDone, 0),
			stage: stages.size === 1 ? [...stages][0] : null,
			canResume: torrents.some(isStopped),
			canPause: torrents.some((t) => !isStopped(t)),
			owing: lines.some((p) => p.hr.inGroup),
			skipped: lines.some((p) => p.hr.excluded),
			junk: ids.filter((id) => (store.pipelines.get(id)?.junkBytes ?? 0) > 0)
		};
	}

	// ---------- selection + context menu ----------

	// a bulk action must not reach torrents that have left this stage
	$effect(() => {
		const live = new Set(staged.map((t) => t.id));
		for (const id of [...selection]) {
			if (!live.has(id)) selection.delete(id);
		}
	});

	function clearSelection() {
		selection.clear();
		anchorId = null;
	}

	function setAllSelection(ids: number[]) {
		selection.clear();
		for (const id of ids) selection.add(id);
	}

	function rowIdFrom(e: Event): number | null {
		const el = e.target instanceof Element ? e.target.closest('tr[data-torrent-id]') : null;
		const id = el ? Number(el.getAttribute('data-torrent-id')) : Number.NaN;
		return Number.isInteger(id) ? id : null;
	}

	/** Shift-click would select text, and the click handler then ignores the click. */
	function onWindowMousedown(e: MouseEvent) {
		if (!e.shiftKey || e.button !== 0) return;
		const el = e.target instanceof Element ? e.target : null;
		if (el?.closest(CONTROLS)) return;
		if (rowIdFrom(e) === null) return;
		e.preventDefault();
		window.getSelection()?.removeAllRanges();
	}

	const CONTROLS = 'a, button, input, select, textarea, label';

	function select(id: number, mods: { meta: boolean; shift: boolean }) {
		const next = applySelection(selection, id, mods, filteredIds, anchorId);
		setAllSelection([...next.selection]);
		anchorId = next.anchor;
	}

	function onWindowClick(e: MouseEvent) {
		const el = e.target instanceof Element ? e.target : null;
		if (!el?.closest('.list') || el.closest(`${CONTROLS}, .col-resize`)) return;
		if (window.getSelection()?.toString()) return; // the user is selecting text
		const id = rowIdFrom(e);
		if (id === null) clearSelection();
		else select(id, { meta: e.metaKey || e.ctrlKey, shift: e.shiftKey });
	}

	function nameLinkOf(id: number): HTMLAnchorElement | null {
		return document.querySelector(`tr[data-torrent-id="${id}"] a.t-name`);
	}

	/** As in Finder: acts on the whole selection when the row is part of it. */
	function openRowMenu(id: number, x: number, y: number, opener: HTMLElement | null) {
		if (menu?.opener && menu.opener === opener) {
			menu = null;
			return;
		}
		if (!selection.has(id)) select(id, { meta: false, shift: false });
		menu = { kind: 'row', ids: [...selection], x, y, opener };
	}

	function openMenuBelow(button: HTMLElement, id: number) {
		const r = button.getBoundingClientRect();
		openRowMenu(id, r.right - MENU_WIDTH, r.bottom + 4, button);
	}

	function toggleViewMenu(button: HTMLElement) {
		if (menu?.kind === 'view') {
			menu = null;
			return;
		}
		const r = button.getBoundingClientRect();
		menu = { kind: 'view', ids: [], x: r.right - MENU_WIDTH, y: r.bottom + 6, opener: button };
	}

	function onWindowDblclick(e: MouseEvent) {
		if (e.target instanceof Element && e.target.closest(CONTROLS)) return;
		const id = rowIdFrom(e);
		if (id !== null) void goto(`/torrent/${id}`);
	}

	function onWindowContext(e: MouseEvent) {
		const id = rowIdFrom(e);
		if (id === null) return;
		e.preventDefault();
		menu = null;
		openRowMenu(id, e.clientX, e.clientY, nameLinkOf(id));
	}

	function moveRowFocus(fromId: number, delta: 1 | -1, shift: boolean) {
		const next = filteredIds[filteredIds.indexOf(fromId) + delta];
		if (next === undefined) return;
		nameLinkOf(next)?.focus();
		select(next, { meta: false, shift });
	}

	// ---------- name column resize ----------

	let resizing = $state(false);
	let resizeStartX = 0;
	let resizeStartWidth = DEFAULT_NAME_WIDTH;

	function onResizePointerDown(e: PointerEvent & { currentTarget: HTMLElement }) {
		if (e.button !== 0) return;
		e.currentTarget.setPointerCapture(e.pointerId);
		resizeStartX = e.clientX;
		resizeStartWidth = prefs.nameWidth;
		resizing = true;
		document.body.classList.add('col-resizing');
	}

	function onResizePointerMove(e: PointerEvent) {
		if (!resizing) return;
		prefs.nameWidth = clampNameWidth(resizeStartWidth + e.clientX - resizeStartX);
	}

	function onResizePointerEnd() {
		resizing = false;
		document.body.classList.remove('col-resizing');
	}

	function onResizeKeydown(e: KeyboardEvent) {
		const step = e.shiftKey ? 64 : 16;
		if (e.key === 'ArrowLeft') prefs.nameWidth = clampNameWidth(prefs.nameWidth - step);
		else if (e.key === 'ArrowRight') prefs.nameWidth = clampNameWidth(prefs.nameWidth + step);
		else if (e.key === 'Home') prefs.nameWidth = NAME_WIDTH_MIN;
		else if (e.key === 'End') prefs.nameWidth = NAME_WIDTH_MAX;
		else return;
		e.preventDefault();
	}

	function toggleColumn(key: ColumnKey) {
		prefs.hidden = prefs.hidden.includes(key)
			? prefs.hidden.filter((k) => k !== key)
			: [...prefs.hidden, key];
	}

	function toggleGroup(key: string) {
		if (collapsedDirs.has(key)) collapsedDirs.delete(key);
		else collapsedDirs.add(key);
	}

	function onWindowKeydown(e: KeyboardEvent) {
		const target = e.target instanceof Element ? e.target : null;
		// each row's name link is its one tab stop, so row keys live there
		const id = target?.matches('a.t-name') ? rowIdFrom(e) : null;
		if (target && id !== null) {
			if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
				e.preventDefault();
				moveRowFocus(id, e.key === 'ArrowDown' ? 1 : -1, e.shiftKey);
				return;
			}
			if (e.key === ' ') {
				e.preventDefault();
				select(id, { meta: true, shift: e.shiftKey });
				return;
			}
			if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
				e.preventDefault();
				const r = target.getBoundingClientRect();
				openRowMenu(id, r.left, r.bottom + 4, target as HTMLElement);
				return;
			}
		}
		if (e.key === 'Escape') {
			clearSelection();
			return;
		}
		if (target?.closest('input, textarea, select')) return;
		if (e.key === '/') {
			e.preventDefault();
			searchEl?.focus();
		} else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a') {
			e.preventDefault();
			setAllSelection(filteredIds);
			anchorId = filteredIds[0] ?? null;
		}
	}

	async function copyMagnet(t: Torrent) {
		try {
			await navigator.clipboard.writeText(
				`magnet:?xt=urn:btih:${t.hashString}&dn=${encodeURIComponent(t.name)}`
			);
			store.setFlash('Magnet link copied');
		} catch {
			store.setFlash('Couldn’t copy the magnet link', 'error');
		}
	}

	// ---------- scroll position survives a trip to a torrent's page ----------

	let scroller: HTMLElement | undefined = $state();
	let searchEl: HTMLInputElement | undefined = $state();

	onMount(() => {
		const top = view.scrollTop;
		if (top > 0) void tick().then(() => scroller && (scroller.scrollTop = top));
	});

	function onListScroll(e: Event & { currentTarget: HTMLElement }) {
		view.scrollTop = e.currentTarget.scrollTop;
		menu = null;
	}
</script>

<svelte:window
	onmousedown={onWindowMousedown}
	onclick={onWindowClick}
	ondblclick={onWindowDblclick}
	oncontextmenu={onWindowContext}
	onkeydown={onWindowKeydown}
/>

<div class="band">
	<PipelineNav active={view.stage} onselect={selectStage} />
</div>

{#if loaded && !store.connected}
	<ConnectionNotice />
{/if}

<section class="list">
	<h1 class="visually-hidden">Torrents</h1>
	{#if !loaded && store.error}
		<ConnectionNotice full />
	{:else}
		<div class="tools">
			<label class="search">
				<span class="visually-hidden">Search torrents</span>
				<Icon name="search" />
				<input type="search" placeholder="Search" title="Press / to search" bind:this={searchEl} bind:value={view.query} />
			</label>
			<select
				aria-label="Status"
				class:set={view.status !== 'all'}
				bind:value={() => view.status, (v) => { view.status = v; clearSelection(); }}
			>
				{#each STATUSES as s (s.key)}
					<option value={s.key}>{s.label}</option>
				{/each}
			</select>
			<select
				aria-label="Location"
				class="place"
				class:set={view.place !== ''}
				bind:value={() => view.place, (v) => { view.place = v; clearSelection(); }}
			>
				<option value="">Any location</option>
				{#each places as [dir, n] (dir)}
					<option value={dir}>{dir} ({n})</option>
				{/each}
			</select>
			<button class="btn" aria-haspopup="menu" aria-expanded={menu?.kind === 'view'} onclick={(e) => toggleViewMenu(e.currentTarget)}>
				<Icon name="columns" />View
			</button>
			<p class="stage-note" role="status">{note}</p>
			{#if stageAction}
				<button class="btn go" onclick={stageAction.run}>{stageAction.label}</button>
			{/if}
		</div>

		{#if !loaded}
			<div class="skeleton" role="status" aria-label="Loading torrents">
				{#each { length: 12 } as _, i (i)}
					<span style="--w: {38 + ((i * 29) % 47)}%"></span>
				{/each}
			</div>
		{:else if filtered.length === 0}
			<div class="empty">
				{#if narrowed && staged.length > 0}
					<h2>Nothing matches</h2>
					<button class="btn" onclick={clearFilters}>Clear filters</button>
				{:else}
					<h2>{EMPTY[view.stage].title}</h2>
					{#if EMPTY[view.stage].text}<p>{EMPTY[view.stage].text}</p>{/if}
				{/if}
			</div>
		{:else}
			<div class="scroller" class:stale={!store.connected} bind:this={scroller} onscroll={onListScroll}>
				<table role="grid" aria-label="Torrents" aria-multiselectable="true" style="min-width: {tableMinWidth(prefs)}px">
					<colgroup>
						<col style="width: {prefs.nameWidth}px" />
						{#each dataCols as col (col.key)}
							<!-- Progress takes the slack -->
							<col style={col.key === 'progress' ? undefined : `width: ${col.width}px`} />
						{/each}
						<col style="width: {ACTIONS_WIDTH}px" />
					</colgroup>
					<thead>
						<tr>
							<th scope="col" aria-sort={ariaSortOf(NAME_COL)}>
								{@render sorter(NAME_COL)}
								<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
								<span
									class="col-resize"
									class:active={resizing}
									role="separator"
									aria-orientation="vertical"
									aria-label="Resize Name column"
									aria-valuemin={NAME_WIDTH_MIN}
									aria-valuemax={NAME_WIDTH_MAX}
									aria-valuenow={prefs.nameWidth}
									title="Drag to resize, double-click to reset"
									tabindex="0"
									onpointerdown={onResizePointerDown}
									onpointermove={onResizePointerMove}
									onpointerup={onResizePointerEnd}
									onpointercancel={onResizePointerEnd}
									onkeydown={onResizeKeydown}
									ondblclick={() => (prefs.nameWidth = DEFAULT_NAME_WIDTH)}
								></span>
							</th>
							{#each dataCols as col (col.key)}
								<th scope="col" class={col.headerClass} aria-label={col.menuLabel} aria-sort={ariaSortOf(col)}>
									{#if col.sortKey}
										{@render sorter(col)}
									{:else}
										{col.label}
									{/if}
								</th>
							{/each}
							<th scope="col"><span class="visually-hidden">Actions</span></th>
						</tr>
					</thead>
					<tbody>
						{#each renderItems as item (item.kind === 'group' ? `g:${item.group.key}` : item.torrent.id)}
							{#if item.kind === 'group'}
								{@render section(item.group)}
							{:else}
								{@render row(item.torrent, pipe(item.torrent))}
							{/if}
						{/each}
					</tbody>
				</table>
			</div>
		{/if}
	{/if}
</section>

{#snippet sorter(col: ColumnDef)}
	<button class="sort" onclick={() => sortBy(col)} title="Sort by {col.menuLabel.toLowerCase()}">
		{col.label}
		<span class="arrow" class:on={view.sortKey === col.sortKey}>
			<Icon name={view.sortDir === 1 ? 'up' : 'down'} size={12} />
		</span>
	</button>
{/snippet}

{#snippet section(g: TorrentGroup)}
	{@const total = dirTotals.get(g.key) ?? g.rows.length}
	{@const shut = collapsedDirs.has(g.key)}
	<tr class="group">
		<td colspan={dataCols.length + 2}>
			<button aria-expanded={!shut} onclick={() => toggleGroup(g.key)}>
				<Icon name={shut ? 'chevronRight' : 'chevronDown'} size={14} />
				<span class="group-path">{g.key}</span>
				<span class="dim">
					{total > g.rows.length ? `${g.rows.length} of ` : ''}{plural(total, 'torrent')},
					{fmtBytes(g.rows.reduce((s, t) => s + t.sizeWhenDone, 0))}
				</span>
			</button>
		</td>
	</tr>
{/snippet}

{#snippet row(t: Torrent, p: Pipeline)}
	{@const stopped = isStopped(t)}
	<tr data-torrent-id={t.id} class:selected={selection.has(t.id)} aria-selected={selection.has(t.id)}>
		<td class="cell-name"><a class="t-name" href="/torrent/{t.id}" title={t.name}>{t.name}</a></td>
		{#each dataCols as col (col.key)}
			{#if col.key === 'progress'}
				<td class="cell-progress">
					<div class="where">
						<Track pipeline={p} />
						<span
							class="standing"
							class:broken={p.stage === 'attention'}
							title={p.stage === 'attention' ? t.errorString : p.stage === 'seed' ? hrRuleHint() : undefined}
						>
							{#if p.stage === 'attention'}<Icon name="warning" size={14} />{/if}
							{standing(t, p)}
						</span>
						{#if p.junkBytes > 0 && p.stage !== 'clean'}
							<span class="tag" title="Deselected files still on disk">{fmtBytes(p.junkBytes)} junk</span>
						{/if}
						{#if t.error !== 0 && p.stage !== 'attention'}
							<span class="tracker" title={t.errorString}><Icon name="warning" size={14} /><span>{t.errorString}</span></span>
						{/if}
					</div>
				</td>
			{:else if col.key === 'status'}
				<td class="cell-status" class:dim={stopped}>{statusInfo(t).label}</td>
			{:else if col.key === 'size'}
				<td class="num cell-size">{fmtBytes(t.sizeWhenDone)}</td>
			{:else if col.key === 'rateDown'}
				<td class="num">{t.rateDownload > 0 ? fmtSpeed(t.rateDownload) : ''}</td>
			{:else if col.key === 'rateUp'}
				<td class="num">{t.rateUpload > 0 ? fmtSpeed(t.rateUpload) : ''}</td>
			{:else if col.key === 'ratio'}
				<td class="num">{fmtRatio(t.uploadRatio)}</td>
			{:else if col.key === 'seeded'}
				<td class="num">{t.secondsSeeding > 0 ? fmtDuration(t.secondsSeeding) : ''}</td>
			{/if}
		{/each}
		<td class="cell-actions">
			<button class="icon-btn quiet" title="Play the largest video" aria-label="Play the largest video" onclick={() => void playVideo(t.id)}>
				<Icon name="watch" />
			</button>
			<button
				class="icon-btn quiet"
				title={stopped ? 'Resume' : 'Pause'}
				aria-label={stopped ? 'Resume' : 'Pause'}
				onclick={() => void store.act([t.id], stopped ? 'start' : 'stop')}
			>
				<Icon name={stopped ? 'play' : 'pause'} size={14} />
			</button>
			<button class="icon-btn" title="More actions" aria-label="More actions" aria-haspopup="menu" onclick={(e) => openMenuBelow(e.currentTarget, t.id)}>
				<Icon name="more" />
			</button>
		</td>
	</tr>
{/snippet}

{#if selection.size > 0}
	<div class="sel-bar band on-band" role="toolbar" aria-label="Actions for selected torrents">
		<span class="sel-count" aria-live="polite">{selection.size.toLocaleString()} selected, {fmtBytes(picked.bytes)}</span>
		<div class="sel-actions">
			{#if picked.canResume}
				<button class="btn small" onclick={() => void store.act(selectedIds, 'start')}>Resume</button>
			{/if}
			{#if picked.canPause}
				<button class="btn small" onclick={() => void store.act(selectedIds, 'stop')}>Pause</button>
			{/if}
			{#if picked.junk.length > 0}
				<button class="btn small" class:go={picked.stage === 'clean'} onclick={() => openDialog('clean', picked.junk)}>Clean up…</button>
			{/if}
			{#if picked.stage === 'attention'}
				<button class="btn small" onclick={() => openDialog('relocate', selectedIds)}>Set folder…</button>
			{:else}
				<button class="btn small" class:go={picked.stage === 'move'} onclick={() => openDialog('move', selectedIds)}>Move…</button>
			{/if}
			<button class="btn small" class:go={picked.stage === 'remove'} onclick={() => openDialog('remove', selectedIds)}>Remove…</button>
			<button
				class="icon-btn"
				title="More actions"
				aria-label="More actions"
				aria-haspopup="menu"
				onclick={(e) => openMenuBelow(e.currentTarget, selectedIds[0])}
			>
				<Icon name="more" />
			</button>
		</div>
		<button class="icon-btn" title="Clear selection (Esc)" aria-label="Clear selection" onclick={clearSelection}>
			<Icon name="close" />
		</button>
	</div>
{/if}

{#snippet item(icon: IconName, label: string, run: () => void, danger = false)}
	<button
		class="menu-item"
		class:danger
		role="menuitem"
		onclick={() => {
			run(); // first: it reads its torrents from the open menu
			menu = null;
		}}
	>
		<Icon name={icon} />{label}
	</button>
{/snippet}

{#snippet option(role: 'menuitemcheckbox' | 'menuitemradio', checked: boolean, label: string, run: () => void)}
	<button class="menu-item" {role} aria-checked={checked} onclick={run}>
		<span class="check">{#if checked}<Icon name="check" size={14} />{/if}</span>
		{label}
	</button>
{/snippet}

{#if menu}
	<Menu x={menu.x} y={menu.y} opener={menu.opener} label={menu.kind === 'row' ? 'Torrent actions' : 'View'} onclose={() => (menu = null)}>
		{#if menu.kind === 'row'}
			{@const ids = menu.ids}
			{@const sum = summarize(ids)}
			{@const only = ids.length === 1 ? store.byId(ids[0]) : undefined}
			{#if only}
				{@render item('info', 'Open details', () => void goto(`/torrent/${only.id}`))}
				{@render item('watch', 'Play video', () => void playVideo(only.id))}
				{@render item('link', 'Copy magnet link', () => void copyMagnet(only))}
				<div class="menu-sep" role="separator"></div>
			{/if}
			{#if sum.canResume}{@render item('play', 'Resume', () => void store.act(ids, 'start'))}{/if}
			{#if sum.canPause}{@render item('pause', 'Pause', () => void store.act(ids, 'stop'))}{/if}
			{@render item('verify', 'Verify files', () => void store.act(ids, 'verify'))}
			{#if sum.owing}{@render item('clock', 'Skip seed time', () => void store.setHr(ids, 'exclude'))}{/if}
			{#if sum.skipped}{@render item('clock', 'Restore seed time', () => void store.setHr(ids, 'include'))}{/if}
			<div class="menu-sep" role="separator"></div>
			{#if sum.junk.length > 0}{@render item('trash', 'Clean up…', () => openDialog('clean', sum.junk))}{/if}
			{#if sum.stage === 'attention'}
				{@render item('folder', 'Set folder…', () => openDialog('relocate', ids))}
			{:else}
				{@render item('folder', 'Move…', () => openDialog('move', ids))}
			{/if}
			{@render item('close', 'Remove…', () => openDialog('remove', ids), true)}
		{:else}
			<div class="menu-title">Group by</div>
			{@render option('menuitemradio', grouping.groupBy === 'none', 'Nothing', () => (grouping = { ...grouping, groupBy: 'none' }))}
			{@render option('menuitemradio', grouping.groupBy === 'location', 'Location', () => (grouping = { ...grouping, groupBy: 'location' }))}
			<div class="menu-sep" role="separator"></div>
			<div class="menu-title">Columns</div>
			{#each COLUMNS.filter((c) => c.hideable) as col (col.key)}
				{@render option('menuitemcheckbox', !prefs.hidden.includes(col.key), col.menuLabel, () => toggleColumn(col.key))}
			{/each}
		{/if}
	</Menu>
{/if}

{#if dialog}
	{@const close = () => (dialog = null)}
	{#if dialog.kind === 'clean'}
		<CleanDialog ids={dialog.ids} onclose={close} />
	{:else if dialog.kind === 'remove'}
		<RemoveDialog ids={dialog.ids} onclose={close} ondone={clearSelection} />
	{:else}
		<MoveDialog ids={dialog.ids} relocate={dialog.kind === 'relocate'} onclose={close} />
	{/if}
{/if}

<style>
	.list {
		flex: 1;
		min-height: 0;
		display: flex;
		flex-direction: column;
	}

	.tools {
		flex: none;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
		padding: 12px var(--gutter);
	}

	.stage-note {
		flex: 1 1 200px;
		margin-inline: 8px;
		color: var(--ink-2);
		text-align: right;
	}

	.search {
		position: relative;
		color: var(--ink-2);
	}

	.search :global(svg) {
		position: absolute;
		left: 8px;
		top: 50%;
		translate: 0 -50%;
		pointer-events: none;
	}

	.search input {
		width: 190px;
		padding-left: 29px;
		color: var(--ink);
	}

	select.place {
		width: 158px;
	}

	select.set {
		border-color: var(--blue);
		color: var(--blue);
	}

	.scroller {
		flex: 1;
		min-height: 0;
		overflow: auto;
		overscroll-behavior: contain;
		border-top: 1px solid var(--line);
	}

	.stale tbody {
		opacity: 0.6;
	}

	table {
		width: 100%;
		table-layout: fixed;
		/* sticky cells lose collapsed borders while scrolling */
		border-collapse: separate;
		border-spacing: 0;
	}

	th {
		--h: 31px;
		position: sticky;
		top: 0;
		z-index: 2;
		height: var(--h);
		padding: 0 10px;
		border-bottom: 1px solid var(--line);
		background: var(--sheet);
		color: var(--ink-2);
		font-size: 12px;
		font-weight: 500;
		text-align: left;
		white-space: nowrap;
	}

	th.num {
		text-align: right;
	}

	th:first-child,
	td:first-child {
		padding-left: var(--gutter);
	}

	th:last-child,
	td:last-child {
		padding-right: calc(var(--gutter) - 6px);
	}

	.sort {
		position: relative;
		height: 100%;
		padding: 0;
		border: 0;
		background: none;
		color: inherit;
		font-weight: inherit;
		cursor: pointer;
	}

	.sort:hover {
		color: var(--ink);
	}

	/* hangs outside the label, so activating a sort never shifts the column */
	.arrow {
		position: absolute;
		left: calc(100% + 3px);
		top: 50%;
		translate: 0 -50%;
		opacity: 0;
	}

	.num .arrow {
		left: auto;
		right: calc(100% + 3px);
	}

	.arrow.on {
		color: var(--blue);
		opacity: 1;
	}

	td {
		height: 34px;
		padding: 0 10px;
		border-bottom: 1px solid var(--line);
		white-space: nowrap;
	}

	tbody tr {
		background: var(--sheet);
	}

	tbody tr:not(.group):hover {
		background: var(--raise);
	}

	/* the row's menu stays in reach when the table scrolls sideways */
	th:last-child,
	tr:not(.group) td:last-child {
		position: sticky;
		right: 0;
		background: inherit;
	}

	th:last-child {
		z-index: 3;
		background: var(--sheet);
	}

	tbody tr.selected,
	tbody tr.selected:hover {
		background: var(--select);
	}

	tr.selected td {
		border-bottom-color: color-mix(in oklab, var(--blue) 18%, var(--select));
	}

	tr:has(.t-name:focus-visible) {
		background: var(--select);
	}

	.cell-name {
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.t-name {
		color: var(--ink);
		font-weight: 500;
	}

	.where {
		display: flex;
		align-items: center;
		gap: 12px;
		min-width: 0;
	}

	.standing {
		flex: 0 1 auto;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.broken :global(svg) {
		display: inline-block;
		margin-right: 4px;
		color: var(--red);
		vertical-align: -2px;
	}

	.tracker {
		display: flex;
		align-items: center;
		gap: 5px;
		min-width: 0;
		flex: 0 9 auto;
		color: var(--red);
	}

	.tracker span {
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.cell-actions {
		text-align: right;
	}

	.quiet {
		opacity: 0;
	}

	tr:hover .quiet,
	tr:focus-within .quiet,
	tr.selected .quiet {
		opacity: 1;
	}

	/* sections dock right under the pinned header */
	.group td {
		position: sticky;
		top: 31px;
		z-index: 1;
		padding: 0;
		background: var(--raise);
	}

	.group button {
		display: flex;
		align-items: center;
		gap: 7px;
		width: 100%;
		height: 34px;
		padding: 0 var(--gutter);
		border: 0;
		background: none;
		text-align: left;
		cursor: pointer;
	}

	.group button:focus-visible {
		outline-offset: -2px;
	}

	.group-path {
		overflow: hidden;
		font-weight: 600;
		text-overflow: ellipsis;
	}

	.col-resize {
		position: absolute;
		top: 0;
		right: -6px;
		z-index: 5;
		width: 13px;
		height: 100%;
		cursor: col-resize;
		touch-action: none;
	}

	.col-resize::after {
		content: '';
		position: absolute;
		inset: 8px 6px;
		width: 1px;
		background: var(--edge);
	}

	.col-resize:hover::after,
	.col-resize:focus-visible::after,
	.col-resize.active::after {
		inset: 0 5px;
		width: 2px;
		background: var(--blue);
	}

	:global(body.col-resizing) {
		cursor: col-resize;
		user-select: none;
	}

	.skeleton {
		border-top: 1px solid var(--line);
	}

	.skeleton span {
		display: flex;
		align-items: center;
		height: 34px;
		padding: 0 var(--gutter);
		border-bottom: 1px solid var(--line);
	}

	.skeleton span::before {
		content: '';
		width: var(--w);
		height: 10px;
		border-radius: var(--r-s);
		background: var(--raise);
	}

	.sel-bar {
		display: flex;
		align-items: center;
		gap: 10px 20px;
		padding: 9px calc(var(--gutter) - 6px) 9px var(--gutter);
	}

	.sel-count {
		font-weight: 600;
		white-space: nowrap;
	}

	.sel-actions {
		flex: 1;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
	}

	.check {
		display: grid;
		place-items: center;
		width: 16px;
	}

	/* ---------- narrow: a row becomes two lines, the header goes away ---------- */

	@media (max-width: 720px) {
		.stage-note {
			flex-basis: 100%;
			margin: 0;
			text-align: left;
		}

		.stage-note:empty {
			display: none;
		}

		.search {
			flex: 1 1 100%;
		}

		.search input {
			width: 100%;
		}

		.tools select {
			flex: 1 1 0;
			width: auto;
			min-width: 0;
		}

		table {
			display: block;
			min-width: 0 !important;
		}

		thead,
		colgroup {
			display: none;
		}

		tbody {
			display: block;
		}

		tbody tr:not(.group) {
			display: grid;
			grid-template-columns: 1fr auto auto;
			align-items: center;
			gap: 0 10px;
			padding: 9px 8px 9px var(--gutter);
			border-bottom: 1px solid var(--line);
		}

		tbody tr:not(.group) td {
			display: none;
			height: auto;
			padding: 0;
			border: 0;
		}

		tbody tr:not(.group) td.cell-name {
			display: block;
			grid-column: 1;
		}

		tbody tr:not(.group) td.cell-size {
			display: block;
			grid-column: 2;
			color: var(--ink-2);
		}

		tbody tr:not(.group) td.cell-actions {
			position: static;
			display: block;
			grid-column: 3;
			grid-row: 1 / span 2;
		}

		tbody tr:not(.group) td.cell-progress {
			display: block;
			grid-column: 1 / span 2;
			grid-row: 2;
			min-width: 0;
			padding-top: 4px;
		}

		.quiet {
			display: none;
		}

		.group,
		.group td {
			display: block;
		}

		.group td {
			top: 0;
		}

		.sel-bar {
			flex-wrap: wrap;
		}

		.sel-count {
			flex: 1;
		}

		.sel-actions {
			order: 1;
			flex-basis: 100%;
		}
	}

	@media (hover: none) {
		.quiet {
			opacity: 1;
		}
	}
</style>

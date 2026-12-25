<script lang="ts">
	import Icon from '$lib/components/Icon.svelte';
	import PipelineNav from '$lib/components/PipelineNav.svelte';
	import Track from '$lib/components/Track.svelte';
	import CleanDialog from '$lib/components/CleanDialog.svelte';
	import MoveDialog from '$lib/components/MoveDialog.svelte';
	import RemoveDialog from '$lib/components/RemoveDialog.svelte';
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

	// Row-level "watch this": the 2s list poll has no file data, so lazily fetch
	// the detail once and play its largest fully-downloaded video file.
	async function quickPlay(t: Torrent) {
		try {
			const res = await fetch(`/api/torrents/${t.id}`);
			if (!res.ok) throw new Error(`HTTP ${res.status}`);
			const { torrent } = (await res.json()) as { torrent: Torrent };
			const files = torrent.files ?? [];
			const stats = torrent.fileStats ?? [];
			let best = -1;
			for (let i = 0; i < files.length; i++) {
				if (!isVideoFile(files[i].name)) continue;
				const done = stats[i]?.bytesCompleted ?? files[i].bytesCompleted;
				if (done < files[i].length) continue;
				if (best < 0 || files[i].length > files[best].length) best = i;
			}
			if (best < 0) {
				store.setFlash(`No completed video file in "${t.name}"`);
				return;
			}
			await goto(`/torrent/${t.id}/play?file=${best}`);
		} catch {
			store.setFlash('Could not load the file list for playback.');
		}
	}

	// column show/hide + Name width; the table is client-rendered only, so
	// reading localStorage at init cannot fight SSR hydration
	let prefs = $state<ColumnPrefs>(
		browser ? parsePrefs(localStorage.getItem(PREFS_STORAGE_KEY)) : DEFAULT_PREFS
	);

	$effect(() => {
		if (browser) localStorage.setItem(PREFS_STORAGE_KEY, serializePrefs(prefs));
	});

	// grouping is a view mode like columns: same client-only localStorage deal
	const initialGrouping = browser
		? parseGroupingPrefs(localStorage.getItem(GROUPING_STORAGE_KEY))
		: DEFAULT_GROUPING;
	let grouping = $state<GroupingPrefs>(initialGrouping);
	// collapse state lives in the set; `grouping` keeps only the mode
	const collapsedDirs = new SvelteSet<string>(initialGrouping.collapsed);

	$effect(() => {
		if (browser)
			localStorage.setItem(
				GROUPING_STORAGE_KEY,
				serializeGroupingPrefs({ groupBy: grouping.groupBy, collapsed: [...collapsedDirs] })
			);
	});

	const dataCols = $derived(visibleDataColumns(prefs));

	/** Name is the always-first identity column; its def drives its header. */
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

	// multi-select (Finder-style) + right-click context menu
	const selection = new SvelteSet<number>();
	let anchorId: number | null = $state(null);
	let ctx = $state<{ ids: number[]; single: Torrent | null; x: number; y: number } | null>(null);

	// one dialog at a time; its targets are captured when it opens
	let dialog = $state<{ kind: 'clean' | 'move' | 'relocate' | 'remove'; ids: number[] } | null>(
		null
	);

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

	/** Folders holding torrents of this stage, for the location filter. */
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

	const filteredBytes = $derived(filtered.reduce((s, t) => s + t.sizeWhenDone, 0));
	const filteredJunk = $derived(filtered.reduce((s, t) => s + pipe(t).junkBytes, 0));

	/** The yellow stops, in words. */
	const waiting = $derived.by(() => {
		const at = (s: StageFilter) => filtered.filter((t) => inStage(pipe(t), s)).length;
		const jobs = [
			[at('clean'), 'to clean'],
			[at('move'), 'to move'],
			[at('remove'), 'to remove']
		].filter(([n]) => Number(n) > 0);
		if (jobs.length === 0) return 'Nothing is waiting for you.';
		return `Waiting for you: ${jobs.map(([n, what]) => `${Number(n).toLocaleString()} ${what}`).join(', ')}.`;
	});

	/** What this stage is about, in one line, and the one thing to do there. */
	const brief = $derived.by(() => {
		const n = filtered.length;
		const stopped = filtered.filter(isStopped).length;
		const size = fmtBytes(filteredBytes);
		switch (view.stage) {
			case 'download': {
				const left = filtered.reduce((s, t) => s + t.leftUntilDone, 0);
				return {
					title: plural(n, 'unfinished download'),
					text: `${n - stopped} running, ${stopped} paused, ${fmtBytes(left)} left to fetch.`
				};
			}
			case 'seed':
				return {
					title: `${plural(n, 'torrent')} still ${n === 1 ? 'owes' : 'owe'} seed time`,
					text: 'Up to 1 GiB seeds 12 h, up to 5 GiB 24 h, larger 48 h. Time only counts while seeding.'
				};
			case 'clean':
				return {
					title: `${fmtBytes(filteredJunk)} of deselected files on disk`,
					text: `Left over in ${plural(n, 'torrent')}. Cleaning up keeps every file you selected.`
				};
			case 'move':
				return {
					title: `${plural(n, 'torrent')} ready to move`,
					text: `Seed time is done and nothing is left to clean. ${size} in all.`
				};
			case 'remove':
				return {
					title: `${plural(n, 'torrent')} in the archive`,
					text: 'Transmission no longer needs these. Removing them keeps the files.'
				};
			case 'attention':
				return {
					title: `${plural(n, 'torrent')} stopped on an error`,
					text: 'If a drive is unplugged, reconnect it and resume. If the files moved, set their new folder.'
				};
			default:
				return { title: plural(n, 'torrent'), text: waiting };
		}
	});

	const stageAction = $derived.by((): { label: string; run: () => void } | null => {
		const all = filtered.length > 1 ? `all ${filtered.length.toLocaleString()}` : '';
		const ids = filtered.map((t) => t.id);
		if (ids.length === 0) return null;
		switch (view.stage) {
			case 'seed': {
				const idle = filtered.filter(isStopped).map((t) => t.id);
				if (idle.length === 0) return null;
				return {
					label: `Resume ${idle.length} paused`,
					run: () => void store.actMany(idle, { action: 'start' })
				};
			}
			case 'clean':
				return { label: `Clean up ${all}…`.replace(' …', '…'), run: () => openDialog('clean', ids) };
			case 'move':
				return { label: `Move ${all}…`.replace(' …', '…'), run: () => openDialog('move', ids) };
			case 'remove':
				return { label: `Remove ${all}…`.replace(' …', '…'), run: () => openDialog('remove', ids) };
			default:
				return null;
		}
	});

	const EMPTY: Record<StageFilter, { title: string; text: string }> = {
		all: {
			title: 'No torrents yet',
			text: 'Add a magnet link or .torrent URL and it starts at Download.'
		},
		download: {
			title: 'Every download is finished',
			text: 'New torrents show up here until all their files have arrived.'
		},
		seed: { title: 'No seed time owed', text: hrRuleHint() },
		clean: {
			title: 'No junk on disk',
			text: 'Files you uncheck in a torrent show up here while they still take up space.'
		},
		move: {
			title: 'Nothing waiting to move',
			text: 'Torrents arrive here once their seed time is done and their junk is gone.'
		},
		remove: {
			title: 'Nothing in the archive yet',
			text: 'Torrents arrive here after a move and can then leave Transmission.'
		},
		attention: { title: 'Nothing needs attention', text: 'Transmission reports no errors.' }
	};

	function selectStage(stage: StageFilter) {
		if (stage === view.stage) return;
		view.stage = stage;
		// Finder folder-change semantics: switching views drops the selection
		// instead of keeping rows you can't see
		clearSelection();
		if (scroller) scroller.scrollTop = 0;
	}

	function clearFilters() {
		view.query = '';
		view.status = 'all';
		view.place = '';
	}

	function openDialog(kind: 'clean' | 'move' | 'relocate' | 'remove', ids: number[]) {
		ctx = null;
		dialog = { kind, ids };
	}

	// ---------- grouping by location ----------

	/** Per-location row counts under the filter but without the search
	 *  query, so a narrowed group header can read `matches/total`. */
	const dirTotals = $derived.by(() => {
		const m = new Map<string, number>();
		for (const t of staged)
			m.set(t.downloadDir, (m.get(t.downloadDir) ?? 0) + 1);
		return m;
	});

	const groups = $derived(grouping.groupBy === 'location' ? groupTorrents(filtered) : null);

	type RenderItem = { kind: 'group'; group: TorrentGroup } | { kind: 'row'; torrent: Torrent };

	/** The flat order actually on screen: section headers with their expanded
	 *  rows, collapsed sections skipped. Selection, arrows and ⌘A operate on
	 *  exactly what is visible — Finder list-view semantics. */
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
	const ctxIds = $derived(ctx?.ids ?? []);
	const ctxSingle = $derived(ctx?.single ?? null);
	const ctxPicked = $derived(summarize(ctxIds));

	/** What a set of torrents has in common — decides which actions to offer. */
	function summarize(ids: number[]) {
		let bytes = 0;
		let owing = 0;
		let excluded = 0;
		let stopped = 0;
		const junk: number[] = [];
		const stages = new Set<string>();
		for (const id of ids) {
			const t = store.byId(id);
			if (!t) continue;
			const p = pipe(t);
			bytes += t.sizeWhenDone;
			stages.add(p.stage);
			if (p.hr.inGroup) owing++;
			if (p.hr.excluded) excluded++;
			if (isStopped(t)) stopped++;
			if (p.junkBytes > 0) junk.push(id);
		}
		const next = stages.size === 1 ? [...stages][0] : null;
		return { bytes, owing, excluded, stopped, junk, next, count: ids.length };
	}

	function toggle(t: Torrent) {
		void store.act(t.id, { action: isStopped(t) ? 'start' : 'stop' });
	}

	// ---------- selection + context menu ----------

	// drop ids that left this stage (removed, moved along, sorted out elsewhere):
	// a bulk action must not reach rows that are no longer here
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

	/** Shift-click first extends the browser's own text selection, which the
	 *  click guard would then mistake for a deliberate one — suppress it on
	 *  rows so the range selection gets through. */
	function onWindowMousedown(e: MouseEvent) {
		if (!e.shiftKey || e.button !== 0) return;
		const el = e.target instanceof Element ? e.target : null;
		if (el?.closest('a, button, input, select, textarea, label')) return;
		if (rowIdFrom(e) === null) return;
		e.preventDefault();
		window.getSelection()?.removeAllRanges();
	}

	function onWindowClick(e: MouseEvent) {
		const el = e.target instanceof Element ? e.target : null;
		if (el?.closest('.more-btn')) return;
		ctx = null;
		if (el?.closest('.menu, .view-btn, .col-resize, .modal, .toast, .sel-bar')) return;
		if (colsOpen) closeCols();
		// don't fight text selection or interactive controls
		if (window.getSelection()?.toString()) return;
		if (el?.closest('a, button, input, select, textarea, label')) return;
		const id = rowIdFrom(e);
		if (id === null) {
			if (el?.closest('.list')) clearSelection();
			return;
		}
		const upd = applySelection(
			selection,
			id,
			{ meta: e.metaKey || e.ctrlKey, shift: e.shiftKey },
			filteredIds,
			anchorId
		);
		setAllSelection([...upd.selection]);
		anchorId = upd.anchor;
	}

	// ---------- context menu (mouse + keyboard) ----------

	let ctxMenuEl: HTMLElement | undefined = $state();
	let ctxOpener: HTMLElement | null = null;

	function nameLinkOf(id: number): HTMLAnchorElement | null {
		return document.querySelector(`tr[data-torrent-id="${id}"] a.t-name`);
	}

	// the menu takes focus when it opens, and moves up when it would overflow
	$effect(() => {
		if (!ctx || !ctxMenuEl) return;
		const el = ctxMenuEl;
		const y = Math.max(8, Math.min(ctx.y, window.innerHeight - el.offsetHeight - 8));
		if (y !== ctx.y) ctx.y = y;
		void tick().then(() => el.querySelector<HTMLElement>('button.menu-item')?.focus());
	});

	/** Finder semantics: the menu acts on the whole selection when the
	 * right-clicked row is part of it, otherwise on just that row */
	function openCtx(id: number, x: number, y: number, opener: HTMLElement | null) {
		if (!selection.has(id)) {
			setAllSelection([id]);
			anchorId = id;
		}
		const ids = [...selection];
		if (colsOpen) closeCols();
		ctxOpener = opener;
		ctx = {
			ids,
			single: ids.length === 1 ? (store.byId(ids[0]) ?? null) : null,
			x: Math.max(8, Math.min(x, window.innerWidth - 250)),
			y
		};
	}

	function openRowMenu(e: MouseEvent & { currentTarget: HTMLElement }, id: number) {
		const r = e.currentTarget.getBoundingClientRect();
		openCtx(id, r.right - 230, r.bottom + 4, e.currentTarget);
	}

	function closeCtx() {
		// hand focus back only when a keyboard user was inside the menu
		if (ctxOpener && ctxMenuEl?.contains(document.activeElement)) ctxOpener.focus();
		ctxOpener = null;
		ctx = null;
	}

	/** Finder habit: double-click opens the row's details */
	function onWindowDblclick(e: MouseEvent) {
		const el = e.target instanceof Element ? e.target : null;
		if (el?.closest('a, button, input, select, textarea, label')) return;
		const id = rowIdFrom(e);
		if (id !== null) void openDetail(id);
	}

	function onWindowContext(e: MouseEvent) {
		const id = rowIdFrom(e);
		if (id === null) {
			ctx = null; // right-click elsewhere: dismiss, keep the native menu
			return;
		}
		e.preventDefault();
		openCtx(id, e.clientX, e.clientY, nameLinkOf(id));
	}

	/** Finder-style arrows: move focus along the filtered rows and select */
	function moveRowFocus(fromId: number, delta: 1 | -1, shift: boolean) {
		const next = filteredIds[filteredIds.indexOf(fromId) + delta];
		if (next === undefined) return;
		nameLinkOf(next)?.focus();
		const upd = applySelection(selection, next, { meta: false, shift }, filteredIds, anchorId);
		setAllSelection([...upd.selection]);
		anchorId = upd.anchor;
	}

	function selectAs(id: number, mods: { meta: boolean; shift: boolean }) {
		const upd = applySelection(selection, id, mods, filteredIds, anchorId);
		setAllSelection([...upd.selection]);
		anchorId = upd.anchor;
	}

	// ---------- name column resize ----------

	let resizing = $state(false);
	let resizeStartX = 0;
	let resizeStartWidth = DEFAULT_NAME_WIDTH;

	function onResizePointerDown(e: PointerEvent & { currentTarget: HTMLElement }) {
		// touch drags are allowed too; only reject non-primary mouse buttons
		if (e.pointerType === 'mouse' && e.button !== 0) return;
		// capture keeps the moves coming when the pointer outruns the thin
		// handle; synthetic/unavailable pointers just drag without it
		try {
			e.currentTarget.setPointerCapture(e.pointerId);
		} catch {
			/* pointer id not capturable — the listener below still tracks */
		}
		resizeStartX = e.clientX;
		resizeStartWidth = prefs.nameWidth;
		resizing = true;
		document.body.classList.add('col-resizing');
	}

	function onResizePointerMove(e: PointerEvent) {
		if (!resizing) return;
		prefs.nameWidth = clampNameWidth(resizeStartWidth + e.clientX - resizeStartX);
	}

	function onResizePointerEnd(e: PointerEvent & { currentTarget: HTMLElement }) {
		if (!resizing) return;
		resizing = false;
		document.body.classList.remove('col-resizing');
		if (e.currentTarget.hasPointerCapture(e.pointerId))
			e.currentTarget.releasePointerCapture(e.pointerId);
	}

	/** keyboard fallback for the drag handle: ±16px, Shift = ±64px */
	function onResizeKeydown(e: KeyboardEvent) {
		const step = e.shiftKey ? 64 : 16;
		if (e.key === 'ArrowLeft') prefs.nameWidth = clampNameWidth(prefs.nameWidth - step);
		else if (e.key === 'ArrowRight') prefs.nameWidth = clampNameWidth(prefs.nameWidth + step);
		else if (e.key === 'Home') prefs.nameWidth = NAME_WIDTH_MIN;
		else if (e.key === 'End') prefs.nameWidth = NAME_WIDTH_MAX;
		else return;
		e.preventDefault();
	}

	// ---------- columns menu ----------

	let colsOpen = $state(false);
	let colsBtnEl: HTMLElement | undefined = $state();
	let colsMenuEl: HTMLElement | undefined = $state();
	let colsPos = $state({ x: 0, y: 0 });

	// the menu takes focus when it opens, whichever way it was opened
	$effect(() => {
		if (colsOpen && colsMenuEl) {
			void tick().then(() =>
				colsMenuEl?.querySelector<HTMLElement>('button.menu-item:not([disabled])')?.focus()
			);
		}
	});

	function toggleColsMenu() {
		if (colsOpen) {
			closeCols();
			return;
		}
		const r = colsBtnEl?.getBoundingClientRect();
		colsPos = {
			x: Math.max(8, Math.min((r?.right ?? 8) - 230, window.innerWidth - 250)),
			y: Math.max(8, Math.min((r?.bottom ?? 0) + 6, window.innerHeight - 400))
		};
		colsOpen = true;
	}

	function closeCols() {
		// hand focus back only when a keyboard user was inside the menu
		if (colsBtnEl && colsMenuEl?.contains(document.activeElement)) colsBtnEl.focus();
		colsOpen = false;
	}

	function toggleColumn(key: ColumnKey) {
		prefs.hidden = prefs.hidden.includes(key)
			? prefs.hidden.filter((k) => k !== key)
			: [...prefs.hidden, key];
	}

	function showAllColumns() {
		prefs.hidden = [];
	}

	function toggleGroup(key: string) {
		if (collapsedDirs.has(key)) collapsedDirs.delete(key);
		else collapsedDirs.add(key);
	}

	function closePopups() {
		closeCtx();
		if (colsOpen) closeCols();
	}

	/** Arrow/Home/End roving inside an open popup menu */
	function roveMenuItems(menu: HTMLElement | undefined, selector: string, e: KeyboardEvent) {
		if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Home' && e.key !== 'End')
			return;
		const items = menu ? [...menu.querySelectorAll<HTMLElement>(selector)] : [];
		if (items.length === 0) return;
		e.preventDefault();
		const active = items.indexOf(document.activeElement as HTMLElement);
		let next: number;
		if (e.key === 'Home') next = 0;
		else if (e.key === 'End') next = items.length - 1;
		else if (active === -1) next = e.key === 'ArrowDown' ? 0 : items.length - 1;
		else next = (active + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
		items[next].focus();
	}

	function onWindowKeydown(e: KeyboardEvent) {
		// roving focus inside the open menu
		if (ctx) {
			if (e.key === 'Escape') {
				e.preventDefault();
				closeCtx();
				return;
			}
			if (e.key === 'Tab') {
				closeCtx(); // the menu is a detour, not a tab trap
				return;
			}
			roveMenuItems(ctxMenuEl, 'button.menu-item', e);
			return;
		}
		if (colsOpen) {
			if (e.key === 'Escape') {
				e.preventDefault();
				closeCols();
				return;
			}
			if (e.key === 'Tab') {
				closeCols(); // the menu is a detour, not a tab trap
				return;
			}
			roveMenuItems(colsMenuEl, 'button.menu-item:not([disabled])', e);
			return;
		}
		// keyboard selection lives on the torrent-name links (one tab stop per row)
		if (e.target instanceof Element && e.target.matches('a.t-name')) {
			const id = rowIdFrom(e);
			if (id !== null) {
				if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
					e.preventDefault();
					moveRowFocus(id, e.key === 'ArrowDown' ? 1 : -1, e.shiftKey);
					return;
				}
				if (e.key === ' ') {
					e.preventDefault(); // without this the page scrolls
					selectAs(id, { meta: true, shift: e.shiftKey });
					return;
				}
				if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
					e.preventDefault();
					const link = e.target as HTMLElement;
					const r = link.getBoundingClientRect();
					openCtx(id, r.left, r.bottom + 4, link);
					return;
				}
			}
		}
		const typing =
			e.target instanceof Element &&
			e.target.closest('input, textarea, select, [contenteditable]') !== null;
		if (e.key === '/' && !typing) {
			e.preventDefault();
			searchEl?.focus();
			return;
		}
		if (e.key === 'Escape') {
			clearSelection();
			return;
		}
		if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a') {
			// let ⌘A behave normally while typing in the search box
			if (typing) return;
			e.preventDefault();
			setAllSelection(filteredIds);
			anchorId = filteredIds[0] ?? null;
		}
	}

	function bulk(ids: number[], action: 'start' | 'stop' | 'verify') {
		ctx = null;
		void store.actMany(ids, { action });
	}

	function bulkHr(ids: number[], op: 'exclude' | 'include') {
		ctx = null;
		void store.setHr(ids, op);
	}

	async function openDetail(id: number) {
		ctx = null;
		await goto(`/torrent/${id}`);
	}

	async function copyMagnet(t: Torrent) {
		ctx = null;
		const magnet = `magnet:?xt=urn:btih:${t.hashString}&dn=${encodeURIComponent(t.name)}`;
		try {
			await navigator.clipboard.writeText(magnet);
			store.setFlash('Magnet link copied');
		} catch {
			store.setFlash('Could not copy the magnet link', 'error');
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
		closePopups();
	}
</script>

<svelte:window
	onmousedown={onWindowMousedown}
	onclick={onWindowClick}
	ondblclick={onWindowDblclick}
	oncontextmenu={onWindowContext}
	onkeydown={onWindowKeydown}
	onresize={closePopups}
/>

{#snippet actions(ids: number[], sum: ReturnType<typeof summarize>)}
	{#if sum.stopped > 0}
		<button class="btn small" onclick={() => bulk(ids, 'start')}><Icon name="play" size={13} />Resume</button>
	{/if}
	{#if sum.stopped < ids.length}
		<button class="btn small" onclick={() => bulk(ids, 'stop')}><Icon name="pause" size={13} />Pause</button>
	{/if}
	<button class="btn small" onclick={() => bulk(ids, 'verify')}>Verify</button>
	{#if sum.owing > 0}
		<button class="btn small" onclick={() => bulkHr(ids, 'exclude')}>Skip seed time</button>
	{/if}
	{#if sum.excluded > 0}
		<button class="btn small" onclick={() => bulkHr(ids, 'include')}>Restore seed time</button>
	{/if}
	<span class="sel-sep"></span>
	{#if sum.junk.length > 0}
		<button class="btn small" class:go={sum.next === 'clean'} onclick={() => openDialog('clean', sum.junk)}>Clean up…</button>
	{/if}
	{#if sum.next === 'attention'}
		<button class="btn small" onclick={() => openDialog('relocate', ids)}>Set folder…</button>
	{:else}
		<button class="btn small" class:go={sum.next === 'move'} onclick={() => openDialog('move', ids)}>Move…</button>
	{/if}
	<button class="btn small" class:go={sum.next === 'remove'} onclick={() => openDialog('remove', ids)}>Remove…</button>
{/snippet}

<div class="band">
	<PipelineNav active={view.stage} onselect={selectStage} />
</div>

{#if loaded && !store.connected}
	<div class="offline" role="alert">
		<Icon name="warning" />
		<span>
			Can’t reach Transmission. This is the list as of
			{new Date(store.lastUpdated).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })};
			txdl keeps retrying.
		</span>
		<button class="btn small" onclick={() => void store.refresh()}>Retry now</button>
	</div>
{/if}

<section class="list">
	{#if !loaded && store.error}
		<div class="empty">
			<h2>Can’t reach Transmission</h2>
			<p>{store.error}</p>
			<p>
				Check that Transmission is open and remote access is on. If txdl runs in Docker,
				<code>rpc-bind-address</code> must also allow connections from
				<code>host.docker.internal</code>.
			</p>
			<button class="btn" onclick={() => void store.refresh()}>Retry now</button>
		</div>
	{:else}
		<div class="tools">
			<div class="brief">
				{#if loaded}
					<div>
						<h1>{brief.title}</h1>
						<p>{brief.text}</p>
					</div>
					{#if stageAction}
						<button class="btn go" onclick={stageAction.run}>{stageAction.label}</button>
					{/if}
				{:else}
					<div class="ghost" aria-hidden="true"></div>
				{/if}
			</div>
			<div class="filters">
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
				<button
					class="btn view-btn"
					aria-haspopup="menu"
					aria-expanded={colsOpen}
					bind:this={colsBtnEl}
					onclick={toggleColsMenu}
				>
					<Icon name="columns" />View
				</button>
			</div>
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
					<p>{plural(staged.length, 'torrent')} here, none with these filters.</p>
					<button class="btn" onclick={clearFilters}>Clear filters</button>
				{:else}
					<h2>{EMPTY[view.stage].title}</h2>
					<p>{EMPTY[view.stage].text}</p>
				{/if}
			</div>
		{:else}
			<div class="scroller" class:stale={!store.connected} bind:this={scroller} onscroll={onListScroll}>
				<table role="grid" aria-label="Torrents" aria-multiselectable="true" style="min-width: {tableMinWidth(prefs)}px">
					<colgroup>
						<col style="width: {prefs.nameWidth}px" />
						{#each dataCols as col (col.key)}
							<!-- Progress takes the slack; every other column keeps its width -->
							<col style={col.key === 'progress' ? undefined : `width: ${col.width}px`} />
						{/each}
						<col style="width: {ACTIONS_WIDTH}px" />
					</colgroup>
					<thead>
						<tr>
							<th scope="col" aria-sort={ariaSortOf(NAME_COL)}>
								{@render sorter(NAME_COL)}
								<!-- a focusable, adjustable separator is the ARIA-correct resize
								     widget; the checker just doesn't model it -->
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
				<td class="num" class:dim={t.rateDownload <= 0}>{fmtSpeed(t.rateDownload)}</td>
			{:else if col.key === 'rateUp'}
				<td class="num" class:dim={t.rateUpload <= 0}>{fmtSpeed(t.rateUpload)}</td>
			{:else if col.key === 'ratio'}
				<td class="num">{fmtRatio(t.uploadRatio)}</td>
			{:else if col.key === 'seeded'}
				<td class="num">{fmtDuration(t.secondsSeeding)}</td>
			{/if}
		{/each}
		<td class="cell-actions">
			<button class="icon-btn quiet" title="Play the largest video" aria-label="Play the largest video" onclick={() => void quickPlay(t)}>
				<Icon name="watch" />
			</button>
			<button
				class="icon-btn quiet"
				title={stopped ? 'Resume' : 'Pause'}
				aria-label={stopped ? 'Resume' : 'Pause'}
				onclick={() => toggle(t)}
			>
				<Icon name={stopped ? 'play' : 'pause'} size={14} />
			</button>
			<button class="icon-btn more-btn" title="More actions" aria-label="More actions" aria-haspopup="menu" onclick={(e) => openRowMenu(e, t.id)}>
				<Icon name="more" />
			</button>
		</td>
	</tr>
{/snippet}

{#if selection.size > 0}
	<div class="sel-bar band on-band" role="toolbar" aria-label="Actions for selected torrents">
		<span class="sel-count" aria-live="polite">{selection.size.toLocaleString()} selected, {fmtBytes(picked.bytes)}</span>
		<div class="sel-actions">
			{@render actions(selectedIds, picked)}
		</div>
		<button class="icon-btn" title="Clear selection (Esc)" aria-label="Clear selection" onclick={clearSelection}>
			<Icon name="close" />
		</button>
	</div>
{/if}

{#if ctx}
	{@const ids = ctxIds}
	<div class="menu" role="menu" bind:this={ctxMenuEl} style="left: {ctx.x}px; top: {ctx.y}px">
		{#if ctxSingle}
			{@const t = ctxSingle}
			<button class="menu-item" role="menuitem" onclick={() => void openDetail(t.id)}><Icon name="info" />Open details</button>
			<button class="menu-item" role="menuitem" onclick={() => void quickPlay(t)}><Icon name="watch" />Play video</button>
			<button class="menu-item" role="menuitem" onclick={() => void copyMagnet(t)}><Icon name="link" />Copy magnet link</button>
			<div class="menu-sep" role="separator"></div>
		{/if}
		{#if ctxPicked.stopped > 0}
			<button class="menu-item" role="menuitem" onclick={() => bulk(ids, 'start')}><Icon name="play" />Resume</button>
		{/if}
		{#if ctxPicked.stopped < ids.length}
			<button class="menu-item" role="menuitem" onclick={() => bulk(ids, 'stop')}><Icon name="pause" />Pause</button>
		{/if}
		<button class="menu-item" role="menuitem" onclick={() => bulk(ids, 'verify')}><Icon name="verify" />Verify files</button>
		{#if ctxPicked.owing > 0}
			<button class="menu-item" role="menuitem" onclick={() => bulkHr(ids, 'exclude')}><Icon name="clock" />Skip seed time</button>
		{/if}
		{#if ctxPicked.excluded > 0}
			<button class="menu-item" role="menuitem" onclick={() => bulkHr(ids, 'include')}><Icon name="clock" />Restore seed time</button>
		{/if}
		<div class="menu-sep" role="separator"></div>
		{#if ctxPicked.junk.length > 0}
			<button class="menu-item" role="menuitem" onclick={() => openDialog('clean', ctxPicked.junk)}><Icon name="trash" />Clean up…</button>
		{/if}
		<button class="menu-item" role="menuitem" onclick={() => openDialog(ctxPicked.next === 'attention' ? 'relocate' : 'move', ids)}>
			<Icon name="folder" />{ctxPicked.next === 'attention' ? 'Set folder…' : 'Move…'}
		</button>
		<button class="menu-item danger" role="menuitem" onclick={() => openDialog('remove', ids)}><Icon name="close" />Remove…</button>
	</div>
{/if}

{#snippet option(role: 'menuitemcheckbox' | 'menuitemradio', checked: boolean, label: string, run: () => void)}
	<button class="menu-item" {role} aria-checked={checked} onclick={run}>
		<span class="check">{#if checked}<Icon name="check" size={14} />{/if}</span>
		{label}
	</button>
{/snippet}

{#if colsOpen}
	<div class="menu" role="menu" aria-label="View options" bind:this={colsMenuEl} style="left: {colsPos.x}px; top: {colsPos.y}px">
		<div class="menu-title">Group by</div>
		{@render option('menuitemradio', grouping.groupBy === 'none', 'Nothing', () => (grouping = { ...grouping, groupBy: 'none' }))}
		{@render option('menuitemradio', grouping.groupBy === 'location', 'Location', () => (grouping = { ...grouping, groupBy: 'location' }))}
		<div class="menu-sep" role="separator"></div>
		<div class="menu-title">Columns</div>
		{#each COLUMNS.filter((c) => c.hideable) as col (col.key)}
			{@render option('menuitemcheckbox', !prefs.hidden.includes(col.key), col.menuLabel, () => toggleColumn(col.key))}
		{/each}
		{#if prefs.hidden.length > 0}
			<div class="menu-sep" role="separator"></div>
			<button class="menu-item" role="menuitem" onclick={showAllColumns}><span class="check"></span>Show all</button>
		{/if}
	</div>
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
	.offline {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 8px var(--gutter);
		background: color-mix(in oklab, var(--red) 14%, var(--sheet));
	}

	.offline span {
		flex: 1;
	}

	.list {
		flex: 1;
		min-height: 0;
		display: flex;
		flex-direction: column;
	}

	/* ---------- brief + filters ---------- */

	.tools {
		flex: none;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 12px 28px;
		padding: 14px var(--gutter) 12px;
	}

	.brief {
		flex: 1 1 440px;
		display: flex;
		align-items: center;
		gap: 24px;
		min-height: 42px;
	}

	h1 {
		font-size: 17px;
		font-weight: 600;
		letter-spacing: -0.01em;
		line-height: 1.3;
	}

	.brief p {
		margin-top: 1px;
		color: var(--ink-2);
		text-wrap: pretty;
	}

	.brief .btn {
		flex: none;
	}

	.filters {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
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

	/* ---------- table ---------- */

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

	/* ---------- loading ---------- */

	.ghost {
		width: 260px;
		height: 20px;
		border-radius: 6px;
		background: var(--raise);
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
		border-radius: 5px;
		background: var(--raise);
	}

	/* ---------- selection bar ---------- */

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

	.sel-sep {
		width: 10px;
	}

	.check {
		display: grid;
		place-items: center;
		width: 16px;
	}

	/* ---------- narrow: a row becomes two lines, the header goes away ---------- */

	@media (max-width: 720px) {
		.tools {
			gap: 10px;
			padding-block: 12px 10px;
		}

		.brief {
			flex-basis: 100%;
			gap: 12px;
		}

		.brief > div {
			flex: 1;
		}

		.filters {
			flex: 1;
		}

		.search {
			flex: 1 1 100%;
		}

		.search input {
			width: 100%;
		}

		.filters select {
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

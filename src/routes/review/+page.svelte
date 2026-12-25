<script lang="ts">
	import { goto } from '$app/navigation';
	import { onMount } from 'svelte';
	import Icon from '$lib/components/Icon.svelte';
	import Modal from '$lib/components/Modal.svelte';
	import { fmtBytes, plural } from '$lib/format';
	import { extOf } from '$lib/media';
	import { readReviewPrefs, reviewKey, writeReviewPrefs } from '$lib/review';
	import { store } from '$lib/stores/torrents.svelte';
	import type { ReviewClearResult, ReviewItem } from '$lib/types';

	/* ---------- deck state ---------- */

	let loading = $state(true);
	let loadError = $state('');
	/** Cards still awaiting a decision, in review order. */
	let queue = $state<ReviewItem[]>([]);
	/** Deck size at load — the progress denominator. */
	let total = $state(0);
	let rejected = $state<ReviewItem[]>([]);
	let lastAction = $state<{ item: ReviewItem; verb: 'reject' | 'keep' | 'skip' } | null>(null);

	const current = $derived(queue[0] ?? null);
	const next = $derived(queue[1] ?? null);
	const doneCount = $derived(total - queue.length);
	const rejectedBytes = $derived(rejected.reduce((s, r) => s + r.length, 0));

	/* ---------- kept/cleared decisions (localStorage, best-effort) ---------- */

	let kept = new Set<string>();
	let cleared = new Set<string>();

	function savePrefs() {
		writeReviewPrefs({ kept: [...kept], cleared: [...cleared] });
	}

	/* ---------- loading ---------- */

	async function load() {
		loading = true;
		loadError = '';
		try {
			const res = await fetch('/api/review');
			const body = await res.json();
			if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
			queue = (body.deck as ReviewItem[]).filter((i) => !kept.has(reviewKey(i)));
			total = queue.length;
			rejected = (body.rejected as ReviewItem[]).filter((i) => !cleared.has(reviewKey(i)));
			lastAction = null;
			resetCard();
		} catch (e) {
			loadError = e instanceof Error ? e.message : String(e);
		} finally {
			loading = false;
		}
	}

	let startOverOpen = $state(false);

	function startOver() {
		startOverOpen = false;
		kept = new Set();
		cleared = new Set();
		savePrefs();
		void load();
	}

	onMount(() => {
		const p = readReviewPrefs();
		kept = new Set(p.kept);
		cleared = new Set(p.cleared);
		void load();
	});

	/* ---------- decisions ---------- */

	let busy = $state(false); // a decision is in flight (server round-trip)
	let flying = $state<'out-left' | 'out-right' | null>(null);

	function resetCard() {
		flying = null;
		dragging = false;
		dragX = 0;
		videoStarted = false;
		mediaError = '';
	}

	// deselecting via store.act would toast on every swipe — too noisy for a
	// card flow; errors still surface through the flash message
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

	async function decide(verb: 'reject' | 'keep' | 'skip') {
		const item = current;
		if (!item || busy || flying) return;
		if (verb !== 'skip') flying = verb === 'reject' ? 'out-left' : 'out-right';
		busy = true;
		try {
			if (verb === 'reject') {
				if (!(await setWanted(item, false))) {
					flying = null;
					dragX = 0; // snap back — the toast already says why
					return;
				}
				rejected = [item, ...rejected];
				void store.refresh();
				void store.refreshJunk();
			} else if (verb === 'keep') {
				kept.add(reviewKey(item));
				savePrefs();
			}
			lastAction = { item, verb };
			if (flying) await new Promise((r) => setTimeout(r, FLY_MS));
			queue = queue.slice(1);
			resetCard();
		} finally {
			busy = false;
		}
	}

	async function undo() {
		const last = lastAction;
		if (!last || busy || flying) return;
		busy = true;
		try {
			if (last.verb === 'reject') {
				if (!(await setWanted(last.item, true))) return;
				rejected = rejected.filter((r) => reviewKey(r) !== reviewKey(last.item));
				void store.refresh();
				void store.refreshJunk();
			} else if (last.verb === 'keep') {
				kept.delete(reviewKey(last.item));
				savePrefs();
			}
			queue = [last.item, ...queue];
			lastAction = null;
			resetCard();
		} finally {
			busy = false;
		}
	}

	/* ---------- drag gesture ---------- */

	const DRAG_COMMIT_PX = 90;
	const FLY_MS = 160;

	let dragging = $state(false);
	let dragX = $state(0);
	let dragStartX = 0;

	function onCardPointerDown(e: PointerEvent) {
		if (!current || busy || flying) return;
		// buttons/links/native video controls must keep their own clicks — a
		// drag started there (or pointer capture) would swallow them
		const target = e.target as HTMLElement;
		if (target.closest('button, a, video')) return;
		dragging = true;
		dragStartX = e.clientX;
	}

	// move/up live on the window: a drag that leaves the card must keep
	// tracking, without capturing the pointer away from child elements
	function onWindowPointerMove(e: PointerEvent) {
		if (!dragging) return;
		dragX = e.clientX - dragStartX;
	}

	function onCardPointerUp() {
		if (!dragging) return;
		dragging = false;
		if (dragX <= -DRAG_COMMIT_PX) void decide('reject');
		else if (dragX >= DRAG_COMMIT_PX) void decide('keep');
		else dragX = 0;
	}

	const cardTransform = $derived(
		flying === 'out-left' ? 'translateX(-120%)' : flying === 'out-right' ? 'translateX(120%)' : `translateX(${dragX}px)`
	);
	const rejectOpa = $derived(
		flying === 'out-left' ? 1 : dragX < 0 ? Math.min(1, -dragX / DRAG_COMMIT_PX) : 0
	);
	const keepOpa = $derived(
		flying === 'out-right' ? 1 : dragX > 0 ? Math.min(1, dragX / DRAG_COMMIT_PX) : 0
	);

	/* ---------- media rendering ---------- */

	let videoStarted = $state(false);
	let mediaError = $state('');
	let videoEl = $state<HTMLVideoElement | undefined>();

	function streamUrl(item: ReviewItem): string {
		return `/api/torrents/${item.torrentId}/stream/${item.index}`;
	}

	// the ▶ click counts as a user gesture, but autoplay on a freshly created
	// element can still be refused — retry muted (preview sound off, controls on)
	function onVideoCanPlay() {
		if (!videoEl || !videoEl.paused) return;
		videoEl.play().catch(() => {
			if (!videoEl) return;
			videoEl.muted = true;
			videoEl.play().catch(() => {});
		});
	}

	/* ---------- delete the rejected files ---------- */

	let clearOpen = $state(false);
	let clearing = $state(false);
	let clearResult = $state<ReviewClearResult | null>(null);

	function locationAllowed(dir: string): boolean {
		return store.locations.some((loc) => {
			const l = loc.replace(/\/+$/, '') || '/';
			return dir === l || dir.startsWith(l + '/');
		});
	}

	const blockedRejected = $derived(rejected.filter((r) => !locationAllowed(r.downloadDir)));

	async function doClear() {
		if (rejected.length === 0 || clearing) return;
		clearing = true;
		try {
			const res = await fetch('/api/review', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					items: rejected.map((r) => ({ id: r.torrentId, index: r.index }))
				})
			});
			const json = await res.json();
			if (!res.ok) throw new Error(json.error ?? `HTTP ${res.status}`);
			clearResult = json as ReviewClearResult;
			if (clearResult.failed.length === 0 && clearResult.skipped.length === 0) {
				store.setFlash(`Deleted ${plural(clearResult.deleted, 'file')}, freed ${fmtBytes(clearResult.freed)}`);
				// Transmission keeps the file entry after a disk delete — remember
				// cleared cards so they don't reappear in the rejected list
				for (const r of rejected) cleared.add(reviewKey(r));
				savePrefs();
			} else {
				store.setFlash(
					`Deleted ${clearResult.deleted}, freed ${fmtBytes(clearResult.freed)}. ${clearResult.failed.length + clearResult.skipped.length} not deleted.`,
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

	/* ---------- keyboard ---------- */

	function onKeydown(e: KeyboardEvent) {
		if (clearOpen || startOverOpen) return;
		switch (e.key) {
			case 'ArrowLeft':
				e.preventDefault();
				void decide('reject');
				break;
			case 'ArrowRight':
				e.preventDefault();
				void decide('keep');
				break;
			case 'ArrowDown':
			case 's':
			case 'S':
				e.preventDefault();
				void decide('skip');
				break;
			case 'z':
			case 'Z':
			case 'u':
			case 'U':
				void undo();
				break;
			case 'Escape':
				void goto('/');
				break;
		}
	}
</script>

<svelte:window
	onkeydown={onKeydown}
	onpointermove={onWindowPointerMove}
	onpointerup={onCardPointerUp}
	onpointercancel={onCardPointerUp}
/>

<svelte:head><title>Review, txdl</title></svelte:head>

<div class="band head on-band">
	<div class="title">
		<h1>Review media</h1>
		<p>{loading ? 'Collecting videos and images…' : `${doneCount} of ${total} decided`}</p>
	</div>
	<div class="actions">
		<a class="btn" href="/review/manage">All decisions</a>
		<button class="btn" onclick={() => (startOverOpen = true)} disabled={loading}>Start over</button>
	</div>
	<progress max={Math.max(total, 1)} value={doneCount} aria-label="Files decided"></progress>
</div>

<div class="deck">
	{#if loading}
		<div class="card-space"><div class="card ghost"></div></div>
	{:else if loadError}
		<div class="empty">
			<h2>Can’t load the files</h2>
			<p>{loadError}</p>
			<button class="btn" onclick={() => void load()}>Try again</button>
		</div>
	{:else if !current}
		<div class="empty">
			<h2>{total === 0 ? 'No media to review' : 'Every file is decided'}</h2>
			<p>
				{total === 0
					? 'Videos and images show up here once they have fully downloaded.'
					: rejected.length > 0
						? 'The files you rejected are still on disk. Delete them below to free the space.'
						: 'Nothing was rejected.'}
			</p>
		</div>
	{:else}
		<div class="card-space">
			{#if next}
				<div class="card behind" aria-hidden="true"></div>
			{/if}
			{#key reviewKey(current)}
				<!-- dragging mirrors the Reject/Keep buttons and the arrow keys -->
				<!-- svelte-ignore a11y_no_static_element_interactions -->
				<div class="card current" class:dragging style:transform={cardTransform} onpointerdown={onCardPointerDown}>
					<div class="media">
						{#if current.kind === 'image'}
							<img
								src={streamUrl(current)}
								alt={current.name}
								draggable="false"
								onerror={() => (mediaError = 'This image could not be loaded. It may have moved.')}
							/>
						{:else if videoStarted}
							<!-- svelte-ignore a11y_media_has_caption -->
							<video
								bind:this={videoEl}
								src={streamUrl(current)}
								controls
								autoplay
								playsinline
								preload="metadata"
								oncanplay={onVideoCanPlay}
								onerror={() => (mediaError = 'The preview failed. Open it in the player instead.')}
							></video>
						{:else}
							<button class="preview" onclick={() => (videoStarted = true)}>
								<Icon name="play" size={20} />Preview {extOf(current.name).toUpperCase()}
							</button>
						{/if}
						{#if mediaError}
							<p class="media-error" role="alert">{mediaError}</p>
						{/if}
						{#if rejectOpa > 0}
							<span class="stamp reject" style:opacity={rejectOpa}>Reject</span>
						{/if}
						{#if keepOpa > 0}
							<span class="stamp keep" style:opacity={keepOpa}>Keep</span>
						{/if}
					</div>
					<div class="caption">
						<div>
							<strong title={current.name}>{current.name.split('/').pop()}</strong>
							<span class="dim" title={current.downloadDir}>{current.torrentName}</span>
						</div>
						<span class="dim">{fmtBytes(current.length)}</span>
						<a href={`/torrent/${current.torrentId}/play?file=${current.index}`}>Open in player</a>
					</div>
				</div>
			{/key}
		</div>

		<div class="verdict">
			<button class="btn danger" onclick={() => void decide('reject')} disabled={busy} title="Stop keeping this file (or drag left)">
				<Icon name="close" />Reject <kbd>←</kbd>
			</button>
			<button class="btn" onclick={() => void decide('skip')} disabled={busy} title="Decide later">
				Skip <kbd>↓</kbd>
			</button>
			<button class="btn" onclick={() => void undo()} disabled={!lastAction || busy} title="Take back the last decision">
				<Icon name="undo" />Undo <kbd>Z</kbd>
			</button>
			<button class="btn primary" onclick={() => void decide('keep')} disabled={busy} title="Keep this file (or drag right)">
				<Icon name="check" />Keep <kbd>→</kbd>
			</button>
		</div>
	{/if}

	{#if !loading && rejected.length > 0}
		<div class="rejected">
			<span>{plural(rejected.length, 'rejected file')}, about {fmtBytes(rejectedBytes)}, still on disk.</span>
			<button class="btn go" onclick={() => (clearOpen = true)}>Delete…</button>
		</div>
	{/if}
	{#if clearResult && (clearResult.failed.length > 0 || clearResult.skipped.length > 0)}
		<div class="note error" role="alert">
			Some files were not deleted:
			<ul>
				{#each clearResult.skipped as s (s.torrent + s.reason)}
					<li>{s.torrent}: {s.reason}</li>
				{/each}
				{#each clearResult.failed as f (f.name + f.error)}
					<li>{f.name}: {f.error}</li>
				{/each}
			</ul>
		</div>
	{/if}
</div>

{#if clearOpen}
	<Modal title={`Delete ${plural(rejected.length, 'rejected file')}?`} onclose={() => (clearOpen = false)} busy={clearing}>
		<p>This frees about {fmtBytes(rejectedBytes)} and can’t be undone.</p>
		{#if blockedRejected.length > 0}
			<p class="note">
				{plural(blockedRejected.length, 'file')} will stay: cleanup is off for {blockedRejected.length === 1 ? 'its' : 'their'}
				folder. Turn it on from the torrent’s page.
			</p>
		{/if}
		{#snippet footer()}
			<button class="btn" onclick={() => (clearOpen = false)} disabled={clearing}>Cancel</button>
			<button class="btn destroy" onclick={() => void doClear()} disabled={clearing}>
				{clearing ? 'Deleting…' : `Delete ${plural(rejected.length, 'file')}`}
			</button>
		{/snippet}
	</Modal>
{/if}

{#if startOverOpen}
	<Modal title="Review everything again?" onclose={() => (startOverOpen = false)}>
		<p>This forgets which files you kept, so they come back into the deck. Rejected files stay rejected.</p>
		{#snippet footer()}
			<button class="btn" onclick={() => (startOverOpen = false)}>Cancel</button>
			<button class="btn primary" onclick={startOver}>Start over</button>
		{/snippet}
	</Modal>
{/if}

<style>
	.head {
		display: grid;
		grid-template-columns: 1fr auto;
		align-items: center;
		gap: 12px 24px;
		padding: 6px var(--gutter) 16px;
	}

	h1 {
		font-size: 21px;
		font-weight: 600;
		letter-spacing: -0.015em;
		line-height: 1.3;
	}

	.title p {
		color: var(--band-dim);
	}

	.actions {
		display: flex;
		gap: 8px;
	}

	progress {
		grid-column: 1 / -1;
		appearance: none;
		width: 100%;
		height: 11px;
		border: 0;
		background: color-mix(in oklab, var(--band-ink) 24%, transparent);
		clip-path: polygon(0 0, calc(100% - 6px) 0, 100% 50%, calc(100% - 6px) 100%, 0 100%, 6px 50%);
	}

	progress::-webkit-progress-bar {
		background: transparent;
	}

	progress::-webkit-progress-value {
		background: var(--band-ink);
		transition: width 0.24s var(--ease);
	}

	progress::-moz-progress-bar {
		background: var(--band-ink);
	}

	.deck {
		flex: 1;
		min-height: 0;
		display: flex;
		flex-direction: column;
		gap: 14px;
		padding: 18px var(--gutter);
		overflow: hidden auto;
	}

	.card-space {
		flex: 1;
		position: relative;
		width: min(1100px, 100%);
		min-height: 300px;
		margin: 0 auto;
	}

	.card {
		position: absolute;
		inset: 0 0 8px;
		display: flex;
		flex-direction: column;
		overflow: hidden;
		border-radius: 14px;
		background: var(--raise);
	}

	.behind {
		background: var(--line);
		transform: translateY(8px) scale(0.985);
	}

	.current {
		cursor: grab;
		touch-action: none;
		user-select: none;
		-webkit-user-select: none;
		transition: transform 0.16s var(--ease);
	}

	.current.dragging {
		cursor: grabbing;
		transition: none;
	}

	.media {
		flex: 1;
		min-height: 0;
		position: relative;
		display: grid;
		place-items: center;
		background: oklch(0.15 0.012 266);
	}

	.media img,
	.media video {
		position: absolute;
		width: 100%;
		height: 100%;
		object-fit: contain;
	}

	.preview {
		display: inline-flex;
		align-items: center;
		gap: 10px;
		min-height: 48px;
		padding: 0 22px 0 18px;
		border: 0;
		border-radius: 24px;
		background: #fff;
		color: oklch(0.225 0.03 266);
		font-size: 15px;
		font-weight: 600;
		cursor: pointer;
	}

	.preview:hover {
		background: oklch(0.93 0.02 264);
	}

	.media-error {
		position: absolute;
		inset: 0;
		display: grid;
		place-items: center;
		padding: 20px;
		background: oklch(0.15 0.012 266);
		color: oklch(0.8 0.12 25);
	}

	.stamp {
		position: absolute;
		top: 18px;
		padding: 5px 14px;
		border-radius: 8px;
		font-size: 17px;
		font-weight: 700;
		pointer-events: none;
	}

	.stamp.reject {
		right: 18px;
		background: oklch(0.6 0.2 27);
		color: #fff;
	}

	.stamp.keep {
		left: 18px;
		background: #fff;
		color: oklch(0.45 0.2 264);
	}

	.caption {
		display: flex;
		align-items: center;
		gap: 20px;
		padding: 12px 16px;
	}

	.caption > div {
		flex: 1;
		min-width: 0;
		display: grid;
	}

	.caption strong,
	.caption .dim {
		overflow: hidden;
		font-weight: 600;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.caption .dim {
		flex: none;
		font-weight: 400;
	}

	.caption a {
		flex: none;
	}

	.verdict {
		flex: none;
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: 10px;
	}

	.verdict .btn {
		min-height: 40px;
		padding: 0 16px;
		border-radius: 10px;
	}

	kbd {
		margin-left: 2px;
		font: 12px var(--font);
		opacity: 0.88;
	}

	.rejected {
		flex: none;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: center;
		gap: 8px 14px;
		padding-top: 14px;
		border-top: 1px solid var(--line);
	}

	.note ul {
		margin: 4px 0 0;
		padding-left: 18px;
	}

	@media (max-width: 720px) {
		.head {
			grid-template-columns: 1fr;
		}

		.caption {
			flex-wrap: wrap;
			gap: 6px 14px;
		}

		.caption > div {
			flex-basis: 100%;
		}

		.verdict .btn {
			flex: 1 1 40%;
		}
	}

	@media (pointer: coarse) {
		kbd {
			display: none;
		}
	}
</style>

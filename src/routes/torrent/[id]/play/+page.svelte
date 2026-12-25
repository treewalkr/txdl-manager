<script lang="ts">
	import { goto } from '$app/navigation';
	import Icon from '$lib/components/Icon.svelte';
	import { fmtBytes } from '$lib/format';
	import { untrack } from 'svelte';

	let { data } = $props();

	// remux/transcode streams are piped fMP4: seeking reloads the stream with a
	// new ?t= offset; "direct" seeks natively via currentTime.
	const piped = $derived(data.mode === 'remux' || data.mode === 'transcode');
	const isImage = $derived(data.kind === 'image');

	let videoEl = $state<HTMLVideoElement | undefined>();
	let stageEl = $state<HTMLDivElement | undefined>();

	let src = $state('');
	let offsetBase = $state(0); // seconds requested via ?t= (piped modes)
	let wantPlay = $state(true); // autoplay intent, kept across stream reloads
	let pendingResume = $state(0); // direct-mode resume, applied once metadata loads
	let playing = $state(false);
	let buffering = $state(false);
	let pos = $state(0); // displayed position, seconds
	let dur = $state(0); // refined from load data / loadedmetadata
	let volume = $state(1);
	let muted = $state(false);
	let fullscreen = $state(false);
	let scrub = $state<number | null>(null); // non-null while dragging the timeline
	let resumedNote = $state('');
	let loadError = $state('');
	let listOpen = $state(false); // track-list overlay (persists across switches)
	let switchNote = $state('');

	const MODE_LABEL: Record<string, string> = {
		direct: 'Plays as is',
		remux: 'Repackaged live',
		transcode: 'Converted live'
	};

	/* ---------- the torrent's playable files ---------- */

	const tracks = $derived(data.tracks ?? []);
	const trackPos = $derived(tracks.findIndex((t) => t.index === data.index));
	const hasPlaylist = $derived(tracks.length >= 2);
	// arrows switch tracks only when there's somewhere to switch to; with a
	// single playable file they keep their volume role
	const switchable = $derived(hasPlaylist && tracks.filter((t) => t.complete).length >= 2);

	function switchTrack(delta: 1 | -1) {
		if (!data.torrent) return;
		let i = trackPos;
		for (;;) {
			i += delta;
			if (i < 0) return note('This is the first file');
			if (i >= tracks.length) return note('This is the last file');
			if (tracks[i].complete) {
				void goto(`/torrent/${data.torrent.id}/play?file=${tracks[i].index}`, { noScroll: true });
				return;
			}
		}
	}

	function openTrack(index: number, complete: boolean) {
		if (!complete || !data.torrent || index === data.index) return;
		void goto(`/torrent/${data.torrent.id}/play?file=${index}`, { noScroll: true });
	}

	let switchNoteTimer: ReturnType<typeof setTimeout> | undefined;
	function note(text: string) {
		switchNote = text;
		clearTimeout(switchNoteTimer);
		switchNoteTimer = setTimeout(() => (switchNote = ''), 1500);
	}

	function streamUrl(t: number): string {
		const base = `/api/torrents/${data.torrent?.id}/stream/${data.index}`;
		return piped && t > 0 ? `${base}?t=${Math.floor(t)}` : base;
	}

	function fmtClock(sec: number): string {
		if (!Number.isFinite(sec) || sec < 0) sec = 0;
		const s = Math.floor(sec);
		const h = Math.floor(s / 3600);
		const m = Math.floor((s % 3600) / 60);
		const mm = String(m).padStart(2, '0');
		const ss = String(s % 60).padStart(2, '0');
		return h > 0 ? `${h}:${mm}:${ss}` : `${m}:${ss}`;
	}

	/* ---------- resume positions (localStorage, best-effort) ---------- */

	const RESUME_KEY = 'txdl.resume.v1';

	function readResume(key: string): number {
		try {
			const map = JSON.parse(localStorage.getItem(RESUME_KEY) ?? '{}') as Record<string, number>;
			const v = map[key];
			return Number.isFinite(v) ? v : 0;
		} catch {
			return 0;
		}
	}

	function saveResume(key: string, seconds: number) {
		try {
			const map = JSON.parse(localStorage.getItem(RESUME_KEY) ?? '{}') as Record<string, number>;
			map[key] = seconds;
			localStorage.setItem(RESUME_KEY, JSON.stringify(map));
		} catch {
			/* private mode etc. — resume is best-effort */
		}
	}

	function clearResume(key: string) {
		try {
			const map = JSON.parse(localStorage.getItem(RESUME_KEY) ?? '{}') as Record<string, number>;
			delete map[key];
			localStorage.setItem(RESUME_KEY, JSON.stringify(map));
		} catch {
			/* ignore */
		}
	}

	/* ---------- seeking ---------- */

	function seekTo(t: number) {
		if (!data.torrent || data.problem) return;
		const target = Math.max(0, Math.min(t, dur || Number.POSITIVE_INFINITY));
		resumedNote = '';
		if (piped) {
			offsetBase = target;
			pos = target;
			loadError = '';
			src = streamUrl(target);
		} else if (videoEl) {
			videoEl.currentTime = target;
		}
	}

	function scrubFromEvent(e: PointerEvent): number {
		const el = e.currentTarget as HTMLElement;
		const rect = el.getBoundingClientRect();
		const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
		return frac * dur;
	}

	function onScrubDown(e: PointerEvent) {
		if (!dur) return;
		(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
		scrub = scrubFromEvent(e);
	}

	function onScrubMove(e: PointerEvent) {
		if (scrub === null) return;
		scrub = scrubFromEvent(e);
	}

	function onScrubUp() {
		if (scrub === null) return;
		seekTo(scrub);
		scrub = null;
	}

	function onScrubKey(e: KeyboardEvent) {
		if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
			e.preventDefault();
			e.stopPropagation();
			seekTo(pos + (e.key === 'ArrowLeft' ? -10 : 10));
		} else if (e.key === 'Home') {
			e.stopPropagation();
			seekTo(0);
		} else if (e.key === 'End') {
			e.stopPropagation();
			seekTo(dur);
		}
	}

	/* ---------- transport ---------- */

	function togglePlay() {
		if (!videoEl) return;
		if (videoEl.paused) {
			wantPlay = true;
			void videoEl.play().catch(() => {});
		} else {
			wantPlay = false;
			videoEl.pause();
		}
	}

	function nudge(seconds: number) {
		seekTo((scrub ?? pos) + seconds);
	}

	function toggleMute() {
		muted = !muted;
		if (videoEl) videoEl.muted = muted;
	}

	function setVolume(v: number) {
		volume = Math.max(0, Math.min(1, v));
		muted = volume === 0;
		if (videoEl) {
			videoEl.volume = volume;
			videoEl.muted = muted;
		}
	}

	async function toggleFullscreen() {
		if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});
		else await stageEl?.requestFullscreen?.().catch(() => {});
	}

	/* ---------- keyboard ---------- */

	function onKeydown(e: KeyboardEvent) {
		const target = e.target as HTMLElement | null;
		if (
			target &&
			(target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
		) {
			return;
		}
		switch (e.key) {
			case ' ':
			case 'k':
			case 'K':
				e.preventDefault();
				togglePlay();
				break;
			case 'ArrowLeft':
				e.preventDefault();
				nudge(-10);
				break;
			case 'ArrowRight':
				e.preventDefault();
				nudge(10);
				break;
			case 'j':
			case 'J':
				nudge(-30);
				break;
			case 'l':
			case 'L':
				nudge(30);
				break;
			case 'ArrowUp':
				e.preventDefault();
				if (switchable) switchTrack(-1);
				else setVolume(volume + 0.1);
				break;
			case 'ArrowDown':
				e.preventDefault();
				if (switchable) switchTrack(1);
				else setVolume(volume - 0.1);
				break;
			case '-':
			case '_':
				setVolume(volume - 0.1);
				break;
			case '=':
			case '+':
				setVolume(volume + 0.1);
				break;
			case 'm':
			case 'M':
				toggleMute();
				break;
			case 'f':
			case 'F':
				void toggleFullscreen();
				break;
			case 't':
			case 'T':
				if (hasPlaylist) listOpen = !listOpen;
				break;
			case 'Escape':
				// close the track list first, then let Esc leave fullscreen /
				// navigate back
				if (listOpen) {
					listOpen = false;
					break;
				}
				if (!document.fullscreenElement) history.back();
				break;
		}
	}

	/* ---------- media element events ---------- */

	function onLoadedMetadata() {
		if (!videoEl) return;
		videoEl.volume = volume;
		videoEl.muted = muted;
		if (!piped && Number.isFinite(videoEl.duration)) dur = videoEl.duration;
		if (pendingResume > 0) {
			videoEl.currentTime = pendingResume;
			pendingResume = 0;
		}
	}

	function onCanPlay() {
		buffering = false;
		if (wantPlay && videoEl?.paused) void videoEl.play().catch(() => {});
	}

	function onTimeUpdate() {
		if (!videoEl) return;
		pos = piped ? offsetBase + videoEl.currentTime : videoEl.currentTime;
		if (Math.abs(pos - lastSaved) > 5) {
			saveResume(`${data.torrent?.hashString}:${data.index}`, pos);
			lastSaved = pos;
		}
	}

	function onEnded() {
		playing = false;
		clearResume(`${data.torrent?.hashString}:${data.index}`);
	}

	/* ---------- per-track init (re-runs on every track switch) ---------- */

	let lastInitIndex = -1;
	let lastSaved = 0;

	$effect(() => {
		if (!data.torrent || data.problem) return;
		const key = `${data.torrent.hashString}:${data.index}`;

		untrack(() => {
			if (lastInitIndex === data.index) return; // same track, don't restart
			lastInitIndex = data.index;

			// reset everything that belongs to the previous track
			pos = 0;
			offsetBase = 0;
			playing = false;
			wantPlay = true;
			buffering = false;
			loadError = '';
			scrub = null;
			pendingResume = 0;
			resumedNote = '';
			lastSaved = 0;
			dur = data.durationSec ?? 0;

			if (isImage) {
				src = streamUrl(0);
				return;
			}

			const saved = readResume(key);
			const startAt = saved > 30 && (dur === 0 || saved < dur - 60) ? saved : 0;
			if (startAt > 0) {
				resumedNote = `Resumed at ${fmtClock(startAt)}`;
				if (piped) {
					offsetBase = startAt;
					pos = startAt;
				} else {
					pendingResume = startAt;
				}
			}
			src = streamUrl(startAt);
		});

		const clearNote = setTimeout(() => (resumedNote = ''), 6000);
		const onHide = () => saveResume(key, pos);
		window.addEventListener('pagehide', onHide);
		return () => {
			clearTimeout(clearNote);
			window.removeEventListener('pagehide', onHide);
			// pos still holds the previous track's position at cleanup time
			saveResume(key, pos);
		};
	});
</script>

<svelte:window
	onkeydown={onKeydown}
	onfullscreenchange={() => (fullscreen = Boolean(document.fullscreenElement))}
/>

<svelte:head><title>{data.fileName ? `${data.fileName}, txdl` : 'txdl'}</title></svelte:head>

<section class="player">
	{#if data.problem || !data.torrent}
		<header>
			<a class="back" href={data.torrent ? `/torrent/${data.torrent.id}` : '/'}><Icon name="chevronLeft" />Back</a>
		</header>
		<div class="empty">
			<h2>Can’t play this file</h2>
			<p>{data.problem?.message}</p>
			{#if data.problem?.hint}
				<p>{data.problem.hint}</p>
			{/if}
		</div>
	{:else}
		<header>
			<a class="back" href={`/torrent/${data.torrent.id}`} title={data.torrent.name}>
				<Icon name="chevronLeft" /><span>{data.torrent.name}</span>
			</a>
			<strong title={data.fileName}>{data.fileName}</strong>
			<span class="dim">{fmtBytes(data.sizeBytes)}</span>
			{#if data.mode}
				<span class="dim mode">{MODE_LABEL[data.mode]}</span>
			{/if}
		</header>

		<div class="stage" bind:this={stageEl}>
			{#if isImage}
				<img {src} alt={data.fileName} draggable="false" onerror={() => (loadError = 'This image could not be loaded.')} />
			{:else}
				<!-- svelte-ignore a11y_media_has_caption -->
				<video
					bind:this={videoEl}
					{src}
					preload="metadata"
					playsinline
					onclick={togglePlay}
					onloadedmetadata={onLoadedMetadata}
					oncanplay={onCanPlay}
					ontimeupdate={onTimeUpdate}
					onplaying={() => (buffering = false)}
					onwaiting={() => (buffering = true)}
					onplay={() => (playing = true)}
					onpause={() => (playing = false)}
					onended={onEnded}
					onerror={() => (loadError = 'The browser could not play this file.')}
				></video>
			{/if}

			{#if listOpen && tracks.length > 0}
				<div class="tracks">
					<h2>{tracks.length} files</h2>
					<ul>
						{#each tracks as t (t.index)}
							<li>
								<button
									aria-current={t.index === data.index}
									disabled={!t.complete}
									title={!t.complete ? 'Still downloading' : t.name}
									onclick={() => openTrack(t.index, t.complete)}
								>
									{t.name}
								</button>
							</li>
						{/each}
					</ul>
				</div>
			{/if}

			{#if loadError}
				<p class="message bad" role="alert">{loadError}</p>
			{:else if buffering}
				<p class="message" role="status">Loading…</p>
			{:else if switchNote}
				<p class="message" role="status">{switchNote}</p>
			{:else if resumedNote}
				<p class="message" role="status">{resumedNote}</p>
			{/if}
			{#if !playing && !isImage && !buffering && !loadError}
				<button class="big-play" onclick={togglePlay} aria-label="Play"><Icon name="play" size={30} /></button>
			{/if}
		</div>

		<footer>
			{#if switchable}
				<button class="icon-btn" onclick={() => switchTrack(-1)} title="Previous file (↑)" aria-label="Previous file"><Icon name="previous" /></button>
			{/if}
			{#if !isImage}
				<button class="icon-btn" onclick={togglePlay} title={playing ? 'Pause (Space)' : 'Play (Space)'} aria-label={playing ? 'Pause' : 'Play'}>
					<Icon name={playing ? 'pause' : 'play'} size={18} />
				</button>
			{/if}
			{#if switchable}
				<button class="icon-btn" onclick={() => switchTrack(1)} title="Next file (↓)" aria-label="Next file"><Icon name="skip" /></button>
			{/if}
			{#if isImage}
				<span class="spacer"></span>
			{:else}
				<span class="clock">{fmtClock(scrub ?? pos)}</span>
				<div
					class="timeline"
					role="slider"
					aria-label="Seek"
					aria-valuemin={0}
					aria-valuemax={Math.max(Math.round(dur), 0)}
					aria-valuenow={Math.round(scrub ?? pos)}
					aria-valuetext="{fmtClock(scrub ?? pos)} of {fmtClock(dur)}"
					tabindex="0"
					style="--at: {dur > 0 ? Math.min(((scrub ?? pos) / dur) * 100, 100) : 0}%"
					onpointerdown={onScrubDown}
					onpointermove={onScrubMove}
					onpointerup={onScrubUp}
					onpointercancel={onScrubUp}
					onkeydown={onScrubKey}
				></div>
				<span class="clock">{fmtClock(dur)}</span>
				<button class="icon-btn" onclick={toggleMute} title={muted || volume === 0 ? 'Unmute (M)' : 'Mute (M)'} aria-label={muted || volume === 0 ? 'Unmute' : 'Mute'}>
					<Icon name={muted || volume === 0 ? 'mute' : 'volume'} />
				</button>
				<input
					class="volume"
					type="range"
					min="0"
					max="1"
					step="0.05"
					aria-label="Volume"
					value={muted ? 0 : volume}
					oninput={(e) => setVolume(e.currentTarget.valueAsNumber)}
					onpointerup={(e) => e.currentTarget.blur()}
				/>
			{/if}
			{#if hasPlaylist}
				<button class="files-btn" onclick={() => (listOpen = !listOpen)} aria-pressed={listOpen} title="File list (T)">
					<Icon name="list" />{trackPos + 1} of {tracks.length}
				</button>
			{/if}
			<button class="icon-btn" onclick={toggleFullscreen} title="Fullscreen (F)" aria-label="Fullscreen">
				<Icon name={fullscreen ? 'shrink' : 'expand'} />
			</button>
		</footer>
	{/if}
</section>

<style>
	/* watching happens in the dark, whichever theme the app uses */
	.player {
		color-scheme: dark;
		position: fixed;
		inset: 0;
		z-index: 40;
		display: flex;
		flex-direction: column;
		background: var(--sheet);
		color: var(--ink);
	}

	header,
	footer {
		flex: none;
		display: flex;
		align-items: center;
		gap: 12px;
		min-height: 50px;
		padding: 0 var(--gutter);
	}

	.back {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		min-width: 0;
		max-width: 32vw;
		margin-left: -4px;
		color: var(--ink-2);
	}

	.back:hover {
		color: var(--ink);
	}

	.back span,
	header strong {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	header strong {
		font-weight: 600;
	}

	header .dim {
		flex: none;
	}

	.mode {
		margin-left: auto;
	}

	.stage {
		flex: 1;
		min-height: 0;
		position: relative;
		display: grid;
		place-items: center;
		background: #000;
	}

	.stage video,
	.stage img {
		position: absolute;
		width: 100%;
		height: 100%;
		object-fit: contain;
		user-select: none;
	}

	.stage img {
		object-fit: scale-down;
	}

	.message {
		position: absolute;
		bottom: 18px;
		padding: 6px 13px;
		border-radius: 8px;
		background: rgb(0 0 0 / 0.72);
	}

	.big-play {
		position: absolute;
		display: grid;
		place-items: center;
		width: 78px;
		height: 78px;
		padding: 0 0 0 4px;
		border: 0;
		border-radius: 50%;
		background: #fff;
		color: oklch(0.225 0.03 266);
		cursor: pointer;
	}

	.big-play:hover {
		background: oklch(0.92 0.025 264);
	}

	.tracks {
		position: absolute;
		inset: 14px 14px 14px auto;
		z-index: 1;
		display: flex;
		flex-direction: column;
		width: min(360px, calc(100vw - 28px));
		border-radius: 12px;
		background: var(--float);
	}

	.tracks h2 {
		padding: 12px 16px 6px;
		font-size: 14px;
		font-weight: 600;
	}

	.tracks ul {
		flex: 1;
		margin: 0;
		padding: 0 8px 8px;
		overflow-y: auto;
		list-style: none;
	}

	.tracks button {
		width: 100%;
		min-height: 30px;
		padding: 0 8px;
		overflow: hidden;
		border: 0;
		border-radius: 6px;
		background: none;
		text-align: left;
		text-overflow: ellipsis;
		white-space: nowrap;
		cursor: pointer;
	}

	.tracks button:hover:not(:disabled) {
		background: var(--raise);
	}

	.tracks button[aria-current='true'] {
		background: var(--blue);
		color: var(--blue-ink);
	}

	.tracks button:disabled {
		color: var(--ink-2);
		cursor: default;
	}

	.spacer {
		flex: 1;
	}

	.clock {
		min-width: 44px;
		color: var(--ink-2);
		text-align: center;
	}

	.timeline {
		flex: 1;
		min-width: 90px;
		height: 26px;
		border-radius: 4px;
		background: linear-gradient(90deg, var(--ink) var(--at), var(--rail) 0) center / 100% 5px no-repeat;
		cursor: pointer;
		touch-action: none;
	}

	.timeline:hover {
		background-size: 100% 9px;
	}

	.volume {
		width: 84px;
		accent-color: var(--ink);
	}

	.files-btn {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		min-height: 28px;
		padding: 0 9px;
		border: 0;
		border-radius: 6px;
		background: none;
		color: var(--ink-2);
		white-space: nowrap;
		cursor: pointer;
	}

	.files-btn:hover,
	.files-btn[aria-pressed='true'] {
		background: var(--raise);
		color: var(--ink);
	}

	@media (max-width: 720px) {
		header .dim,
		.volume {
			display: none;
		}

		footer {
			gap: 6px;
		}
	}
</style>

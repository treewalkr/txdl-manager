<script lang="ts">
	import { fmtBytes } from '$lib/format';
	import Icon from '$lib/components/Icon.svelte';
	import { STEPS, inStage, isStopped, type StageFilter, type StepKey } from '$lib/pipeline';
	import { store } from '$lib/stores/torrents.svelte';

	// The line at library scale, and the list's navigation: five stops in the
	// order torrents travel them, with everything that fell off kept apart.
	let { active, onselect }: { active: StageFilter; onselect: (stage: StageFilter) => void } =
		$props();

	interface Stop {
		count: number;
		bytes: number;
		stopped: number;
		moving: boolean;
	}

	const blank = (): Stop => ({ count: 0, bytes: 0, stopped: 0, moving: false });

	const totals = $derived.by(() => {
		const m: Record<StageFilter, Stop> = {
			all: blank(),
			download: blank(),
			seed: blank(),
			clean: blank(),
			move: blank(),
			remove: blank(),
			attention: blank()
		};
		for (const t of store.torrents) {
			const p = store.pipelines.get(t.id);
			if (!p) continue;
			for (const key of Object.keys(m) as StageFilter[]) {
				if (!inStage(p, key)) continue;
				const s = m[key];
				s.count++;
				s.bytes += key === 'clean' ? p.junkBytes : t.sizeWhenDone;
				if (isStopped(t)) s.stopped++;
				if (key === 'download' ? t.rateDownload > 0 : t.rateUpload > 0) s.moving = true;
			}
		}
		return m;
	});

	const ready = $derived(store.lastUpdated > 0);

	function fact(key: StepKey): string {
		const s = totals[key];
		if (!ready) return '';
		if (s.count === 0) {
			return { download: 'Nothing left', seed: 'Nothing owed', clean: 'No junk', move: 'Nothing waiting', remove: 'Nothing archived' }[key];
		}
		const running = s.count - s.stopped;
		switch (key) {
			case 'download':
			case 'seed': {
				const verb = key === 'download' ? 'running' : 'seeding';
				if (s.stopped === 0) return `${running} ${verb}`;
				return running === 0 ? `${s.stopped} paused` : `${running} ${verb}, ${s.stopped} paused`;
			}
			case 'clean':
				return `${fmtBytes(s.bytes)} to free`;
			default:
				return `${fmtBytes(s.bytes)} ready`;
		}
	}

	function tone(key: StepKey): string {
		const s = totals[key];
		if (s.count === 0) return 'idle';
		if (key === 'download' || key === 'seed') return s.stopped === s.count ? 'paused' : 'running';
		return 'yours';
	}

	// the sheet reaches up behind the active stop; one element, so it slides
	let navEl: HTMLElement | undefined = $state();
	let width = $state(0);
	let tab = $state({ x: 0, w: 0 });

	$effect(() => {
		void [active, width, totals.attention.count > 0];
		const el = navEl?.querySelector<HTMLElement>('[aria-current="true"]');
		if (el) tab = { x: el.offsetLeft, w: el.offsetWidth };
	});

	function pick(stage: StageFilter, e: MouseEvent & { currentTarget: HTMLElement }) {
		e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' });
		onselect(stage);
	}
</script>

<nav class="stops" aria-label="Pipeline" bind:this={navEl} bind:clientWidth={width}>
	{#if tab.w > 0}
		<span class="tab" style="width: {tab.w}px; transform: translateX({tab.x}px)"></span>
	{/if}

	<button class="stop side" aria-current={active === 'all'} onclick={(e) => pick('all', e)}>
		<span class="head"><span class="label">All</span></span>
		<span class="count">{ready ? totals.all.count.toLocaleString() : '–'}</span>
		<span class="fact">{ready ? fmtBytes(totals.all.bytes) : ''}</span>
	</button>

	{#each STEPS as step (step.key)}
		<button
			class="stop {tone(step.key)}"
			class:moving={store.connected && totals[step.key].moving}
			aria-current={active === step.key}
			onclick={(e) => pick(step.key, e)}
		>
			<span class="head">
				<span class="label">{step.label}</span>
				<span class="count">{ready ? totals[step.key].count.toLocaleString() : '–'}</span>
			</span>
			<span class="seg"></span>
			<span class="fact">{fact(step.key)}</span>
		</button>
	{/each}

	{#if totals.attention.count > 0 || active === 'attention'}
		<button
			class="stop side attention"
			aria-current={active === 'attention'}
			onclick={(e) => pick('attention', e)}
		>
			<span class="head"><Icon name="warning" size={14} /><span class="label">Needs attention</span></span>
			<span class="count">{totals.attention.count.toLocaleString()}</span>
			<span class="fact">Stopped by errors</span>
		</button>
	{/if}
</nav>

<style>
	.stops {
		position: relative;
		display: flex;
		gap: 3px;
		padding: 4px calc(var(--gutter) - 12px) 0;
		overflow-x: auto;
		scrollbar-width: none;
	}

	.tab {
		position: absolute;
		left: 0;
		top: 4px;
		bottom: 0;
		border-radius: 10px 10px 0 0;
		background: var(--sheet);
		transition:
			transform 0.24s var(--ease),
			width 0.24s var(--ease);
	}

	.stop {
		--fill: var(--band-ink);
		--rest: color-mix(in oklab, var(--band-ink) 24%, transparent);
		position: relative;
		flex: 1 1 0;
		min-width: 128px;
		display: grid;
		align-content: start;
		gap: 0;
		padding: 9px 12px 11px;
		border: 0;
		border-radius: 10px 10px 0 0;
		background: transparent;
		color: var(--band-ink);
		text-align: left;
		cursor: pointer;
		transition: color 0.16s, background 0.12s;
	}

	.stop:focus-visible {
		outline-offset: -3px;
	}

	.stop:hover:not([aria-current='true']) {
		background: var(--band-raise);
	}

	.stop[aria-current='true'] {
		--fill: var(--blue);
		--rest: var(--rail);
		color: var(--ink);
	}

	.stop[aria-current='true']:focus-visible {
		outline-color: var(--blue);
	}

	.side {
		flex: none;
		min-width: 96px;
	}

	.head {
		display: flex;
		align-items: baseline;
		gap: 8px;
	}

	.attention .head {
		align-items: center;
		gap: 5px;
	}

	.label {
		font-size: 14px;
		font-weight: 600;
		white-space: nowrap;
	}

	.count {
		font-size: 14px;
		opacity: 0.86;
	}

	.side .count {
		font-size: 19px;
		font-weight: 600;
		line-height: 23px;
		opacity: 1;
	}

	.fact {
		min-height: 17px;
		overflow: hidden;
		color: var(--band-dim);
		font-size: 12px;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.stop[aria-current='true'] .fact {
		color: var(--ink-2);
	}

	.seg {
		--tip: 6px;
		position: relative;
		height: 11px;
		margin: 5px 0 6px;
		overflow: hidden;
		clip-path: polygon(
			0 0,
			calc(100% - var(--tip)) 0,
			100% 50%,
			calc(100% - var(--tip)) 100%,
			0 100%,
			var(--tip) 50%
		);
		background: var(--fill);
		transition: background 0.16s;
	}

	.idle .seg {
		background: var(--rest);
	}

	.paused .seg {
		background: color-mix(in oklab, var(--fill) 55%, var(--rest));
	}

	.yours .seg {
		background: var(--yellow);
	}

	/* bytes are actually flowing through this step */
	.running.moving .seg::after {
		content: '';
		position: absolute;
		inset: 0 auto 0 0;
		width: 56px;
		background: linear-gradient(90deg, transparent, var(--band), transparent);
		opacity: 0.34;
		animation: flow 2.8s linear infinite;
	}

	@keyframes flow {
		from {
			left: -56px;
		}

		to {
			left: 100%;
		}
	}

	.attention .head {
		color: oklch(0.86 0.1 30);
	}

	.attention[aria-current='true'] .head {
		color: var(--red);
	}

	@media (max-width: 720px) {
		.stop {
			min-width: 164px;
		}

		.side {
			min-width: 84px;
		}
	}
</style>

<script lang="ts">
	import { STEPS, stepNote, type Pipeline } from '$lib/pipeline';
	import type { Torrent } from '$lib/types';

	// The line at torrent scale: small in a table row, or large with a name and
	// a note under every step on the torrent's own page.
	let {
		pipeline,
		torrent,
		large = false
	}: { pipeline: Pipeline; torrent?: Torrent; large?: boolean } = $props();

	const label = $derived.by(() => {
		const i = STEPS.findIndex((s) => s.key === pipeline.stage);
		if (i < 0) return 'Needs attention';
		const step = pipeline.steps[i];
		const share = step.state === 'yours' ? '' : `, ${Math.floor(step.value * 100)}%`;
		return `Step ${i + 1} of 5, ${STEPS[i].label}${share}`;
	});
</script>

{#if large && torrent}
	<ol class="track large" class:broken={pipeline.stage === 'attention'}>
		{#each pipeline.steps as step, i (step.key)}
			<li aria-current={pipeline.stage === step.key ? 'step' : undefined}>
				<span class="seg {step.state}" style="--v: {step.value}"></span>
				<span class="name">{STEPS[i].label}</span>
				<span class="info">{stepNote(torrent, pipeline, step.key)}</span>
			</li>
		{/each}
	</ol>
{:else}
	<span class="track" class:broken={pipeline.stage === 'attention'} role="img" aria-label={label}>
		{#each pipeline.steps as step (step.key)}
			<span class="seg {step.state}" style="--v: {step.value}"></span>
		{/each}
	</span>
{/if}

<style>
	.track {
		--done: var(--blue);
		--rest: var(--rail);
		display: flex;
		flex: none;
		gap: 1px;
	}

	/* chevron segments: the line reads in one direction */
	.seg {
		--tip: 3px;
		display: block;
		width: 23px;
		height: 9px;
		clip-path: polygon(
			0 0,
			calc(100% - var(--tip)) 0,
			100% 50%,
			calc(100% - var(--tip)) 100%,
			0 100%,
			var(--tip) 50%
		);
		background: linear-gradient(
			90deg,
			var(--fill, var(--done)) calc(var(--v) * 100%),
			var(--rest) 0
		);
	}

	.seg.paused {
		--fill: var(--stalled);
	}

	.seg.yours {
		--fill: var(--yellow);
	}

	/* stopped by an error: keep the shape, drop the claim of progress */
	.broken .seg:not(.yours) {
		--fill: var(--rest);
	}

	.large {
		--done: var(--band-ink);
		--rest: color-mix(in oklab, var(--band-ink) 24%, transparent);
		--stalled: color-mix(in oklab, var(--band-ink) 62%, transparent);
		margin: 0;
		padding: 0;
		list-style: none;
		gap: 3px;
	}

	.large li {
		flex: 1 1 0;
		min-width: 0;
		display: grid;
		gap: 1px;
	}

	.large .seg {
		--tip: 7px;
		width: 100%;
		height: 16px;
		margin-bottom: 8px;
	}

	.large .name {
		font-weight: 600;
	}

	.large .info {
		padding-right: 8px;
		color: var(--band-dim);
		font-size: 12px;
	}

	.large li:not([aria-current]) .name {
		font-weight: 500;
	}

	@media (max-width: 720px) {
		.large {
			flex-direction: column;
			gap: 6px;
		}

		.large li {
			grid-template-columns: 84px 74px 1fr;
			align-items: center;
			gap: 0 8px;
		}

		.large .seg {
			height: 12px;
			margin: 0;
		}

		.large .name,
		.large .info {
			padding: 0;
		}
	}
</style>

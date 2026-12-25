<script lang="ts">
	import Icon from '$lib/components/Icon.svelte';
	import { store } from '$lib/stores/torrents.svelte';

	// `full` is for when there is no list to show yet.
	let { full = false }: { full?: boolean } = $props();

	let now = $state(Date.now());

	$effect(() => {
		const t = setInterval(() => (now = Date.now()), 1000);
		return () => clearInterval(t);
	});

	const seconds = $derived(Math.ceil((store.nextTry - now) / 1000));
	const next = $derived(
		store.checking || seconds <= 0 ? 'Trying now…' : `Trying again in ${seconds} s.`
	);
	const title = $derived(store.busy ? 'Transmission is busy' : 'Can’t reach Transmission');
	const asOf = $derived(
		new Date(store.lastUpdated).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
	);
</script>

{#snippet retry()}
	<button class="btn" class:small={!full} onclick={() => void store.refresh(true)} disabled={store.checking}>
		Try now
	</button>
{/snippet}

{#if full}
	<div class="empty">
		<h2>{title}</h2>
		<p>{store.busy ? 'It’s probably copying or checking files.' : 'It’s closed, or too busy to take connections.'}</p>
		<p class="next">{next}</p>
		{@render retry()}
		{#if !store.busy}
			<details>
				<summary>Not busy, but still no connection?</summary>
				<p>
					Turn on remote access in Transmission. For txdl in Docker, <code>rpc-bind-address</code> must
					also allow <code>host.docker.internal</code>.
				</p>
				<p>{store.error}</p>
			</details>
		{/if}
	</div>
{:else}
	<div class="bar" class:busy={store.busy}>
		<Icon name={store.busy ? 'clock' : 'warning'} />
		<span title={store.error}>
			<span role="status">
				{title}.{#if store.lastUpdated > 0}{' '}Showing the list from {asOf}.{/if}
			</span>
			<span class="next">{next}</span>
		</span>
		{@render retry()}
	</div>
{/if}

<style>
	.bar {
		flex: none;
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 8px var(--gutter);
		background: color-mix(in oklab, var(--red) 14%, var(--sheet));
	}

	.bar.busy {
		background: color-mix(in oklab, var(--blue) 12%, var(--sheet));
	}

	.bar > span {
		flex: 1;
	}

	details {
		margin-top: 20px;
		font-size: 12px;
		overflow-wrap: anywhere;
	}

	summary {
		cursor: pointer;
	}

	.next {
		font-variant-numeric: tabular-nums;
	}
</style>

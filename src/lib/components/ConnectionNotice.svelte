<script lang="ts">
	import Icon from '$lib/components/Icon.svelte';
	import { store } from '$lib/stores/torrents.svelte';

	// Two different stories: "busy" passes on its own and nothing is wrong,
	// "can't reach" may need the user. `full` is for when there is no list yet.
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
		{#if store.busy}
			<p>
				It’s running but not answering, most likely because it’s copying or checking files. Your
				torrents show up here once it’s free.
			</p>
		{:else}
			<p>
				It may be closed, or so busy copying files that it turns connections away. If it’s open and
				copying, just let it finish.
			</p>
			<p>
				Otherwise check that remote access is on. If txdl runs in Docker,
				<code>rpc-bind-address</code> must also allow connections from
				<code>host.docker.internal</code>.
			</p>
			<details>
				<summary>Technical details</summary>
				{store.error}
			</details>
		{/if}
		<p class="next">{next}</p>
		{@render retry()}
	</div>
{:else}
	<div class="bar" class:busy={store.busy}>
		<Icon name={store.busy ? 'clock' : 'warning'} />
		<span title={store.error}>
			<span role="status">
				{title}{store.busy ? ', most likely copying or checking files' : '. It may be closed, or too busy to take connections'}.
				{#if store.lastUpdated > 0}This is the list as of {asOf}.{/if}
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
		margin-top: 10px;
		font-size: 12px;
		overflow-wrap: anywhere;
	}

	summary {
		cursor: pointer;
	}

	/* the count must not nudge the text around it */
	.next {
		font-variant-numeric: tabular-nums;
	}
</style>

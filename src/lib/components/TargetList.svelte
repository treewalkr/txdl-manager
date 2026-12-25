<script lang="ts">
	import { fmtBytes } from '$lib/format';
	import type { Torrent } from '$lib/types';

	// Names what a dialog is about to act on, so nothing hides behind a count.
	let { torrents }: { torrents: Torrent[] } = $props();
</script>

{#if torrents.length > 1}
	<ul>
		{#each torrents as t (t.id)}
			<li><span class="name" title={t.name}>{t.name}</span><span class="dim">{fmtBytes(t.sizeWhenDone)}</span></li>
		{/each}
	</ul>
{/if}

<style>
	ul {
		max-height: 164px;
		margin: 0;
		padding: 4px 0;
		overflow-y: auto;
		border: 1px solid var(--line);
		border-radius: 8px;
		list-style: none;
	}

	li {
		display: flex;
		justify-content: space-between;
		gap: 16px;
		padding: 3px 12px;
	}

	.name {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.dim {
		flex: none;
	}
</style>

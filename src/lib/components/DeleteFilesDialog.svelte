<script lang="ts">
	import { messageOf, request } from '$lib/api';
	import Modal from '$lib/components/Modal.svelte';
	import { fmtBytes, plural } from '$lib/format';
	import { store } from '$lib/stores/torrents.svelte';
	import type { ReviewClearResult, ReviewItem } from '$lib/types';

	let {
		items,
		onclose,
		ondeleted
	}: { items: ReviewItem[]; onclose: () => void; ondeleted: () => void } = $props();

	const bytes = $derived(items.reduce((s, i) => s + i.length, 0));
	const locked = $derived(items.filter((i) => !store.canClean(i.downloadDir)).length);

	let busy = $state(false);
	let problems = $state<string[]>([]);

	async function confirm() {
		busy = true;
		try {
			const r = await request<ReviewClearResult>('/api/review', 'POST', {
				items: items.map((i) => ({ id: i.torrentId, index: i.index }))
			});
			problems = [
				...r.skipped.map((s) => `${s.torrent}: ${s.reason}`),
				...r.failed.map((f) => `${f.name}: ${f.error}`)
			];
			void store.refreshJunk();
			if (problems.length === 0) {
				store.setFlash(`Deleted ${plural(r.deleted, 'file')}, freed ${fmtBytes(r.freed)}`);
				ondeleted();
				onclose();
			}
		} catch (e) {
			problems = [messageOf(e)];
		} finally {
			busy = false;
		}
	}
</script>

<Modal title={`Delete ${items.length === 1 ? items[0].name.split('/').pop() : plural(items.length, 'file')}?`} {onclose} {busy}>
	{#if problems.length > 0}
		<div class="note error" role="alert">
			Not everything was deleted.
			<ul>
				{#each problems as p (p)}
					<li>{p}</li>
				{/each}
			</ul>
		</div>
	{:else}
		<p>Frees about {fmtBytes(bytes)}. This can’t be undone.</p>
		{#if locked > 0}
			<p class="note">
				{plural(locked, 'file')} will stay, because cleanup is off for the folder. Turn it on from the
				torrent’s page.
			</p>
		{/if}
	{/if}
	{#snippet footer()}
		<button class="btn" onclick={onclose} disabled={busy}>{problems.length > 0 ? 'Close' : 'Cancel'}</button>
		{#if problems.length === 0}
			<button class="btn destroy" onclick={() => void confirm()} disabled={busy}>
				{busy ? 'Deleting…' : 'Delete'}
			</button>
		{/if}
	{/snippet}
</Modal>

<style>
	ul {
		margin: 4px 0 0;
		padding-left: 18px;
		overflow-wrap: anywhere;
	}
</style>

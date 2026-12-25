<script lang="ts">
	import Modal from '$lib/components/Modal.svelte';
	import { store } from '$lib/stores/torrents.svelte';

	let { onclose }: { onclose: () => void } = $props();

	let url = $state('');
	let busy = $state(false);

	async function submit(e: SubmitEvent) {
		e.preventDefault();
		if (!url.trim() || busy) return;
		busy = true;
		const ok = await store.add(url.trim());
		busy = false;
		if (ok) onclose();
	}
</script>

<Modal title="Add a torrent" {onclose} {busy}>
	<form id="add-form" onsubmit={submit}>
		<label for="add-url">Magnet link or .torrent URL</label>
		<!-- the dialog exists to fill this one field -->
		<!-- svelte-ignore a11y_autofocus -->
		<input id="add-url" type="text" placeholder="magnet:?xt=urn:btih:…" autocomplete="off" spellcheck="false" autofocus bind:value={url} />
		<p class="dim">Transmission fetches it and saves to its default folder.</p>
	</form>
	{#snippet footer()}
		<button class="btn" onclick={onclose} disabled={busy}>Cancel</button>
		<button class="btn primary" type="submit" form="add-form" disabled={busy || !url.trim()}>
			{busy ? 'Adding…' : 'Add torrent'}
		</button>
	{/snippet}
</Modal>

<style>
	form {
		display: grid;
		gap: 6px;
	}
</style>

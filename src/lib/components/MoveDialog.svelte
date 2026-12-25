<script lang="ts">
	import { untrack } from 'svelte';
	import Modal from '$lib/components/Modal.svelte';
	import TargetList from '$lib/components/TargetList.svelte';
	import { fmtBytes, plural } from '$lib/format';
	import { store } from '$lib/stores/torrents.svelte';
	import type { Torrent } from '$lib/types';

	let {
		ids,
		relocate = false,
		onclose
	}: {
		ids: number[];
		/** Start on "files are already there" — for torrents that lost their data. */
		relocate?: boolean;
		onclose: () => void;
	} = $props();

	const torrents = $derived(ids.map(store.byId).filter((t): t is Torrent => t !== undefined));
	const bytes = $derived(torrents.reduce((s, t) => s + t.sizeWhenDone, 0));
	const junk = $derived(
		torrents.reduce((s, t) => s + (store.pipelines.get(t.id)?.junkBytes ?? 0), 0)
	);
	const what = $derived(torrents.length === 1 ? torrents[0].name : plural(torrents.length, 'torrent'));

	let location = $state(untrack(() => (relocate ? '' : (store.config?.moveDestination ?? ''))));
	let mode = $state<'move' | 'relocate'>(untrack(() => (relocate ? 'relocate' : 'move')));
	let busy = $state(false);

	async function submit(e: SubmitEvent) {
		e.preventDefault();
		if (!location.trim() || busy) return;
		busy = true;
		const ok = await store.actMany(ids, {
			action: 'move',
			location: location.trim(),
			move: mode === 'move'
		});
		busy = false;
		if (ok) onclose();
	}
</script>

<Modal title={mode === 'move' ? `Move ${what}` : `Set the folder for ${what}`} {onclose} {busy}>
	<TargetList {torrents} />
	<form id="move-form" onsubmit={submit}>
		<div class="field">
			<label for="move-path">Folder, as Transmission sees it</label>
			<input id="move-path" type="text" placeholder="/Volumes/…" autocomplete="off" spellcheck="false" bind:value={location} />
		</div>
		<fieldset>
			<legend class="visually-hidden">What to do with the files</legend>
			<label class="choice">
				<input type="radio" name="mode" value="move" bind:group={mode} />
				<span>Move the files there <span class="dim">{fmtBytes(bytes)}</span></span>
			</label>
			<label class="choice">
				<input type="radio" name="mode" value="relocate" bind:group={mode} />
				<span>
					The files are already there
					<span class="dim">Only updates where Transmission looks.</span>
				</span>
			</label>
		</fieldset>
	</form>
	{#if mode === 'move' && junk > 0}
		<p class="note">{fmtBytes(junk)} of deselected files is still on disk here. Clean up first to leave it out of the archive.</p>
	{/if}
	{#snippet footer()}
		<button class="btn" onclick={onclose} disabled={busy}>Cancel</button>
		<button class="btn primary" type="submit" form="move-form" disabled={busy || !location.trim()}>
			{#if mode === 'move'}
				{busy ? 'Starting move…' : `Move ${plural(torrents.length, 'torrent')}`}
			{:else}
				{busy ? 'Updating…' : 'Set folder'}
			{/if}
		</button>
	{/snippet}
</Modal>

<style>
	form {
		display: grid;
		gap: 14px;
	}

	.field {
		display: grid;
		gap: 6px;
	}

	fieldset {
		display: grid;
		gap: 8px;
		margin: 0;
		padding: 0;
		border: 0;
	}

	.choice {
		display: flex;
		align-items: flex-start;
		gap: 9px;
		cursor: pointer;
	}

	.choice input {
		margin-top: 2px;
	}
</style>

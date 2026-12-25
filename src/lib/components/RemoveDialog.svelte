<script lang="ts">
	import Modal from '$lib/components/Modal.svelte';
	import TargetList from '$lib/components/TargetList.svelte';
	import { fmtBytes, fmtDuration, plural } from '$lib/format';
	import { store } from '$lib/stores/torrents.svelte';
	import type { Torrent } from '$lib/types';

	let {
		ids,
		onclose,
		ondone
	}: { ids: number[]; onclose: () => void; ondone?: () => void } = $props();

	const torrents = $derived(ids.map(store.byId).filter((t): t is Torrent => t !== undefined));
	const bytes = $derived(torrents.reduce((s, t) => s + t.sizeWhenDone, 0));
	const owing = $derived(
		torrents
			.map((t) => store.pipelines.get(t.id))
			.filter((p) => p?.stage === 'seed')
			.map((p) => p!.hr.remaining)
	);
	const what = $derived(torrents.length === 1 ? torrents[0].name : plural(torrents.length, 'torrent'));

	let files = $state<'keep' | 'delete'>('keep');
	let busy = $state(false);

	async function confirm() {
		busy = true;
		const ok = await store.actMany(ids, { action: 'remove', deleteData: files === 'delete' });
		busy = false;
		if (!ok) return;
		onclose();
		ondone?.();
	}
</script>

<Modal title={`Remove ${what} from Transmission?`} {onclose} {busy}>
	<TargetList {torrents} />
	<fieldset>
		<legend class="visually-hidden">What to do with the files</legend>
		<label class="choice">
			<input type="radio" name="files" value="keep" bind:group={files} />
			<span>Keep the files on disk</span>
		</label>
		<label class="choice">
			<input type="radio" name="files" value="delete" bind:group={files} />
			<span>Delete the files too <span class="dim">{fmtBytes(bytes)}, can’t be undone</span></span>
		</label>
	</fieldset>
	{#if owing.length > 0}
		<p class="note">
			{#if torrents.length === 1}
				This one still owes {fmtDuration(owing[0])} of seed time.
			{:else}
				{owing.length} of these still {owing.length === 1 ? 'owes' : 'owe'} seed time, up to {fmtDuration(Math.max(...owing))}.
			{/if}
			Removing now can count as a hit and run.
		</p>
	{/if}
	{#snippet footer()}
		<button class="btn" onclick={onclose} disabled={busy}>Cancel</button>
		<button class="btn {files === 'delete' ? 'destroy' : 'primary'}" onclick={() => void confirm()} disabled={busy}>
			{#if busy}
				Removing…
			{:else if files === 'delete'}
				Remove and delete {fmtBytes(bytes)}
			{:else}
				Remove, keep files
			{/if}
		</button>
	{/snippet}
</Modal>

<style>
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

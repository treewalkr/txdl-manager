<script lang="ts">
	import { onMount } from 'svelte';
	import Modal from '$lib/components/Modal.svelte';
	import { fmtBytes, plural } from '$lib/format';
	import { store } from '$lib/stores/torrents.svelte';
	import type { CleanupFailure, CleanupScanResult } from '$lib/types';

	// Nothing is deleted from the list's cached numbers: opening the dialog
	// rescans the disk, and only what that scan names can be confirmed.
	let { ids, onclose }: { ids: number[]; onclose: () => void } = $props();

	interface Found {
		id: number;
		name: string;
		scan: CleanupScanResult;
	}

	let phase = $state<'scanning' | 'review' | 'deleting' | 'failed'>('scanning');
	let checked = $state(0);
	let deleted = $state(0);
	let found = $state.raw<Found[]>([]);
	let problems = $state.raw<CleanupFailure[]>([]);

	const cleanable = $derived(found.filter((f) => f.scan.mapped && f.scan.enabled && f.scan.junk.length > 0));
	const fileCount = $derived(cleanable.reduce((s, f) => s + f.scan.junk.length, 0));
	const bytes = $derived(cleanable.reduce((s, f) => s + f.scan.totalOnDisk, 0));
	/** Folders where the user has not allowed cleanup yet. */
	const locked = $derived([
		...new Set(found.filter((f) => f.scan.mapped && !f.scan.enabled).map((f) => f.scan.downloadDir))
	]);
	const unmapped = $derived([
		...new Set(found.filter((f) => !f.scan.mapped).map((f) => f.scan.downloadDir))
	]);

	async function scanAll() {
		phase = 'scanning';
		checked = 0;
		const results: Found[] = [];
		const errors: CleanupFailure[] = [];
		const queue = [...ids];
		const worker = async () => {
			for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
				const name = store.byId(id)?.name ?? `Torrent ${id}`;
				const r = await store.scan(id);
				if ('error' in r) errors.push({ name, error: r.error });
				else results.push({ id, name, scan: r });
				checked++;
			}
		};
		await Promise.all([worker(), worker(), worker(), worker()]);
		found = results.sort((a, b) => b.scan.totalOnDisk - a.scan.totalOnDisk);
		problems = errors;
		phase = 'review';
	}

	onMount(() => void scanAll());

	async function allow(dir: string) {
		if (await store.setLocation(dir, true)) await scanAll();
	}

	async function confirm() {
		phase = 'deleting';
		deleted = 0;
		const result = await store.cleanupMany(
			cleanable.map((f) => f.id),
			(done) => (deleted = done)
		);
		const summary = `Deleted ${plural(result.deleted, 'file')}, freed ${fmtBytes(result.freed)}`;
		if (result.failed.length === 0) {
			store.setFlash(summary);
			onclose();
			return;
		}
		store.setFlash(`${summary}. ${plural(result.failed.length, 'file')} could not be deleted.`, 'error');
		problems = result.failed;
		phase = 'failed';
	}
</script>

<Modal title="Clean up deselected files" {onclose} busy={phase === 'deleting'}>
	{#if phase === 'scanning'}
		<p class="dim" role="status">Checking the disk, {checked} of {ids.length}…</p>
	{:else if phase === 'deleting'}
		<p class="dim" role="status">Deleting, {deleted} of {plural(cleanable.length, 'torrent')} done…</p>
	{:else}
		{#if phase === 'review'}
			{#if cleanable.length > 0}
				<p>
					These files were unchecked in Transmission but still take up space. The files you kept
					stay as they are.
				</p>
				<div class="files">
					{#each cleanable as f (f.id)}
						<section>
							<h3>
								<span class="name" title={f.name}>{f.name}</span>
								<span>{fmtBytes(f.scan.totalOnDisk)}</span>
							</h3>
							<ul>
								{#each f.scan.junk as j (j.index)}
									<li>
										<span class="name" title={j.name}>
											{j.name.startsWith(`${f.name}/`) ? j.name.slice(f.name.length + 1) : j.name}
										</span>
										<span class="dim">{j.partial ? 'partial, ' : ''}{fmtBytes(j.sizeOnDisk)}</span>
									</li>
								{/each}
							</ul>
						</section>
					{/each}
				</div>
			{:else if locked.length === 0 && unmapped.length === 0 && problems.length === 0}
				<p>Nothing to clean. No deselected files are left on disk.</p>
			{/if}

			{#each locked as dir (dir)}
				<div class="note gate">
					<span>Cleanup is off for <code>{dir}</code>. Turning it on lets txdl delete deselected files there.</span>
					<button class="btn small" onclick={() => void allow(dir)}>Turn on</button>
				</div>
			{/each}
			{#each unmapped as dir (dir)}
				<p class="note">
					txdl can’t see <code>{dir}</code>. Add a folder covering it to <code>HOST_DOWNLOAD_ROOTS</code>
					in <code>.env</code>, mount it at the same path in docker-compose.yml, then restart.
				</p>
			{/each}
		{/if}
		{#if problems.length > 0}
			<div class="note error" role="alert">
				{phase === 'failed' ? 'These could not be deleted:' : 'These could not be checked:'}
				<ul class="problems">
					{#each problems as p (p.name + p.error)}
						<li>{p.name}: {p.error}</li>
					{/each}
				</ul>
			</div>
		{/if}
	{/if}
	{#snippet footer()}
		{#if phase === 'failed' || (phase === 'review' && cleanable.length === 0)}
			<button class="btn" onclick={onclose}>Close</button>
		{:else}
			<button class="btn" onclick={onclose} disabled={phase === 'deleting'}>Cancel</button>
			<button class="btn destroy" onclick={() => void confirm()} disabled={phase !== 'review'}>
				{#if phase === 'deleting'}
					Deleting…
				{:else if phase === 'scanning'}
					Checking…
				{:else}
					Delete {plural(fileCount, 'file')}, free {fmtBytes(bytes)}
				{/if}
			</button>
		{/if}
	{/snippet}
</Modal>

<style>
	.files {
		max-height: 300px;
		overflow-y: auto;
		border: 1px solid var(--line);
		border-radius: 8px;
	}

	section + section {
		border-top: 1px solid var(--line);
	}

	section {
		padding: 8px 12px;
	}

	h3,
	li {
		display: flex;
		justify-content: space-between;
		gap: 16px;
	}

	h3 {
		font-size: 13px;
		font-weight: 600;
	}

	ul {
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.name {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	h3 > :last-child,
	li > :last-child {
		flex: none;
	}

	.gate {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 14px;
	}

	.gate .btn {
		flex: none;
	}

	.problems li {
		display: block;
		margin-top: 4px;
		overflow-wrap: anywhere;
	}
</style>

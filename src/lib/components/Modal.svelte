<script lang="ts">
	import Icon from '$lib/components/Icon.svelte';

	// Native <dialog>: focus trap, inert page and top layer come with it.
	// Render it only while open.
	let {
		title,
		onclose,
		busy = false,
		children,
		footer
	}: {
		title: string;
		onclose: () => void;
		/** Blocks dismissal while a request is in flight. */
		busy?: boolean;
		children?: import('svelte').Snippet;
		footer?: import('svelte').Snippet;
	} = $props();

	let dialog: HTMLDialogElement | undefined = $state();

	$effect(() => {
		dialog?.showModal();
	});

	function dismiss() {
		if (!busy) onclose();
	}
</script>

<!-- keys stay inside: the pages behind listen on window for Esc, ⌘A, arrows -->
<dialog
	class="modal"
	aria-label={title}
	bind:this={dialog}
	oncancel={(e) => {
		e.preventDefault();
		dismiss();
	}}
	onkeydown={(e) => e.stopPropagation()}
	onmousedown={(e) => {
		if (e.target === e.currentTarget) dismiss();
	}}
>
	<div class="pane">
		<header>
			<h2>{title}</h2>
			<button class="icon-btn" aria-label="Close" onclick={dismiss} disabled={busy}>
				<Icon name="close" />
			</button>
		</header>
		<div class="body">
			{@render children?.()}
		</div>
		{#if footer}
			<footer>
				{@render footer()}
			</footer>
		{/if}
	</div>
</dialog>

<style>
	.modal {
		width: min(540px, calc(100vw - 32px));
		max-width: none;
		max-height: min(720px, calc(100dvh - 48px));
		margin: 11vh auto auto;
		padding: 0;
		border: 0;
		border-radius: 14px;
		background: var(--float);
		color: var(--ink);
		box-shadow:
			0 0 0 0.5px light-dark(rgb(20 26 50 / 0.16), rgb(255 255 255 / 0.16)),
			0 24px 70px rgb(10 14 36 / 0.36);
		transition:
			opacity 0.16s,
			translate 0.2s var(--ease);
	}

	@starting-style {
		.modal {
			opacity: 0;
			translate: 0 -8px;
		}
	}

	.modal::backdrop {
		background: light-dark(rgb(16 24 66 / 0.34), rgb(4 6 16 / 0.6));
	}

	.modal:focus-visible {
		outline: none;
	}

	.pane {
		display: flex;
		flex-direction: column;
		max-height: inherit;
	}

	header {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 12px;
		padding: 16px 14px 0 20px;
	}

	h2 {
		padding-top: 3px;
		font-size: 16px;
		font-weight: 600;
		line-height: 1.35;
		text-wrap: balance;
		overflow-wrap: anywhere;
	}

	.body {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		display: grid;
		align-content: start;
		gap: 14px;
		padding: 10px 20px 18px;
		line-height: 1.5;
	}

	footer {
		display: flex;
		flex-wrap: wrap;
		justify-content: flex-end;
		gap: 8px;
		padding: 12px 20px 16px;
		border-top: 1px solid var(--line);
	}
</style>

<script lang="ts">
	import '../app.css';
	import favicon from '$lib/assets/favicon.svg';
	import { browser } from '$app/environment';
	import { page } from '$app/state';
	import AddDialog from '$lib/components/AddDialog.svelte';
	import Icon from '$lib/components/Icon.svelte';
	import { fmtSpeed } from '$lib/format';
	import { store } from '$lib/stores/torrents.svelte';

	let { children } = $props();

	const down = $derived(store.torrents.reduce((s, t) => s + t.rateDownload, 0));
	const up = $derived(store.torrents.reduce((s, t) => s + t.rateUpload, 0));
	/** Old speeds would read as live ones, so show none while disconnected. */
	const rate = (n: number) => (!store.connected ? '–' : n > 0 ? fmtSpeed(n) : '0');
	const inReview = $derived(page.url.pathname.startsWith('/review'));

	let addOpen = $state(false);

	$effect(() => store.start());

	// app.html applies a stored choice before first paint; without one the
	// system setting decides, and this only needs to know which way to flip
	function isDark(): boolean {
		if (!browser) return false;
		const chosen = document.documentElement.dataset.theme;
		return chosen ? chosen === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
	}

	let dark = $state(isDark());

	$effect(() => {
		const system = matchMedia('(prefers-color-scheme: dark)');
		const sync = () => (dark = isDark());
		system.addEventListener('change', sync);
		return () => system.removeEventListener('change', sync);
	});

	function toggleTheme() {
		dark = !dark;
		document.documentElement.dataset.theme = dark ? 'dark' : 'light';
		try {
			localStorage.setItem('theme', dark ? 'dark' : 'light');
		} catch {
			/* private mode: the choice lasts until reload */
		}
	}
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
	<title>txdl</title>
</svelte:head>

<div class="app">
	<header class="topbar band">
		<a class="brand" href="/" title="txdl-manager {__APP_VERSION__}">
			<img src={favicon} alt="" width="22" height="22" />
			txdl
		</a>
		<nav aria-label="Main">
			<a href="/" aria-current={inReview ? undefined : 'page'}>Torrents</a>
			<a href="/review" aria-current={inReview ? 'page' : undefined}>Review</a>
		</nav>

		<div class="rates">
			<span title="Total download speed"><Icon name="down" size={14} />{rate(down)}</span>
			<span title="Total upload speed"><Icon name="up" size={14} />{rate(up)}</span>
		</div>
		<span
			class="conn"
			class:off={!store.connected && store.error !== null && !store.busy}
			class:busy={store.busy}
			title={store.connected ? (store.config?.rpcUrl ?? '') : (store.error ?? 'Connecting…')}
		>
			{#if store.connected}
				<span class="wide">Transmission {store.session?.version?.split(' ')[0] ?? ''}</span>
			{:else}
				{store.busy ? 'Transmission is busy' : store.error ? 'Offline' : 'Connecting…'}
			{/if}
		</span>
		<button
			class="icon-btn"
			onclick={toggleTheme}
			title={dark ? 'Use the light theme' : 'Use the dark theme'}
			aria-label={dark ? 'Use the light theme' : 'Use the dark theme'}
		>
			<Icon name={dark ? 'sun' : 'moon'} />
		</button>
		<span class="on-band">
			<button class="btn" onclick={() => (addOpen = true)}>
				<Icon name="plus" size={14} /><span>Add<span class="wide">&nbsp;torrent</span></span>
			</button>
		</span>
	</header>

	<main>
		{@render children()}
	</main>
</div>

{#if addOpen}
	<AddDialog onclose={() => (addOpen = false)} />
{/if}

{#if store.flash}
	{#key store.flash}
		<!-- a popover joins the top layer, so it also shows over an open dialog -->
		<div
			class="toast {store.flash.tone}"
			popover="manual"
			role={store.flash.tone === 'error' ? 'alert' : 'status'}
			{@attach (el) => (el as HTMLElement).showPopover()}
		>
			<Icon name={store.flash.tone === 'error' ? 'warning' : 'check'} />
			{store.flash.message}
		</div>
	{/key}
{/if}

<style>
	.topbar {
		display: flex;
		align-items: center;
		gap: 14px;
		height: 50px;
		padding: 0 var(--gutter);
	}

	.brand {
		display: flex;
		align-items: center;
		gap: 9px;
		color: inherit;
		font-size: 16px;
		font-weight: 700;
		letter-spacing: -0.01em;
	}

	.brand:hover {
		text-decoration: none;
	}

	.brand img {
		border-radius: 5px;
		box-shadow: 0 0 0 1px color-mix(in oklab, var(--band-ink) 24%, transparent);
	}

	nav {
		display: flex;
		gap: 2px;
		margin-right: auto;
	}

	nav a {
		padding: 5px 10px;
		border-radius: 7px;
		color: var(--band-dim);
		font-weight: 500;
	}

	nav a:hover {
		color: var(--band-ink);
		text-decoration: none;
	}

	nav a[aria-current] {
		background: var(--band-raise);
		color: var(--band-ink);
	}

	.rates {
		display: flex;
		gap: 14px;
	}

	.rates span {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		white-space: nowrap;
	}

	.conn {
		color: var(--band-dim);
		font-size: 12px;
		white-space: nowrap;
	}

	.conn.busy {
		padding: 3px 9px;
		border-radius: 6px;
		background: var(--band-raise);
		color: var(--band-ink);
	}

	.conn.off {
		padding: 3px 9px;
		border-radius: 6px;
		background: var(--red);
		color: var(--red-ink);
		font-weight: 600;
	}

	.toast {
		position: fixed;
		inset: auto var(--gutter) 64px auto;
		margin: 0;
		border: 0;
		display: flex;
		align-items: center;
		gap: 9px;
		max-width: min(440px, calc(100vw - 32px));
		padding: 10px 14px;
		border-radius: 10px;
		background: light-dark(oklch(0.27 0.045 266), oklch(0.92 0.012 264));
		color: light-dark(#fff, oklch(0.2 0.03 266));
		box-shadow: 0 8px 28px rgb(10 14 36 / 0.3);
		overflow-wrap: anywhere;
		transition:
			opacity 0.16s,
			translate 0.2s var(--ease);
	}

	@starting-style {
		.toast {
			opacity: 0;
			translate: 0 8px;
		}
	}

	.toast.error {
		background: var(--red);
		color: var(--red-ink);
	}

	@media (max-width: 720px) {
		.topbar {
			gap: 8px;
		}

		.wide,
		.brand {
			display: none;
		}

		nav {
			margin-left: -8px;
		}

		.rates {
			gap: 8px;
			font-size: 12px;
		}
	}

	@media (max-width: 480px) {
		.rates {
			display: none;
		}
	}
</style>

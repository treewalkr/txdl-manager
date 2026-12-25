<script lang="ts">
	// A pop-up menu: takes focus, stays on screen, and closes on Esc, Tab, a
	// press outside, or a resize. Keys stay inside while it is open.
	let {
		x,
		y,
		label,
		opener,
		onclose,
		children
	}: {
		x: number;
		y: number;
		label: string;
		/** Gets focus back, and may toggle the menu without it closing first. */
		opener: HTMLElement | null;
		onclose: () => void;
		children: import('svelte').Snippet;
	} = $props();

	let el: HTMLElement | undefined = $state();
	let left = $state(0);
	let top = $state(0);

	const items = () => [...(el?.querySelectorAll<HTMLElement>('.menu-item') ?? [])];

	$effect(() => {
		if (!el) return;
		left = Math.max(8, Math.min(x, window.innerWidth - el.offsetWidth - 8));
		top = Math.max(8, Math.min(y, window.innerHeight - el.offsetHeight - 8));
		items()[0]?.focus({ preventScroll: true });
	});

	function onkeydown(e: KeyboardEvent) {
		e.stopPropagation();
		if (e.key === 'Escape' || e.key === 'Tab') {
			e.preventDefault();
			const back = opener; // the prop is gone once the menu closes
			onclose();
			back?.focus();
			return;
		}
		const all = items();
		const at = all.indexOf(document.activeElement as HTMLElement);
		const next = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: -1 }[e.key];
		if (next === undefined) return;
		e.preventDefault();
		all.at(next % all.length)?.focus();
	}

	function onpointerdown(e: PointerEvent) {
		const target = e.target as Node;
		if (!el?.contains(target) && !opener?.contains(target)) onclose();
	}
</script>

<svelte:window {onpointerdown} onresize={onclose} />

<div
	class="menu"
	role="menu"
	tabindex="-1"
	aria-label={label}
	bind:this={el}
	style="left: {left}px; top: {top}px"
	{onkeydown}
>
	{@render children()}
</div>

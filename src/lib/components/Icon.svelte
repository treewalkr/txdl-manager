<script lang="ts" module>
	// one hand-drawn set: 16px grid, 1.6 stroke, round joins
	const PATHS = {
		play: 'M5 3.4v9.2L12.6 8z',
		pause: 'M5.6 3.5v9M10.4 3.5v9',
		more: 'M3.5 8h.01M8 8h.01M12.5 8h.01',
		search: 'M7 11.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9ZM10.4 10.4l3.1 3.1',
		plus: 'M8 3v10M3 8h10',
		close: 'm4 4 8 8M12 4l-8 8',
		check: 'm3 8.6 3.3 3.2L13 4.8',
		down: 'M8 3v9.5M4.2 8.8 8 12.5l3.8-3.7',
		up: 'M8 13V3.5M4.2 7.2 8 3.5l3.8 3.7',
		chevronDown: 'm4 6 4 4 4-4',
		chevronRight: 'm6 4 4 4-4 4',
		chevronLeft: 'm10 4-4 4 4 4',
		columns: 'M3.5 3h9A1.5 1.5 0 0 1 14 4.5v7a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5v-7A1.5 1.5 0 0 1 3.5 3ZM6 3v10M10 3v10',
		sun: 'M8 10.8a2.8 2.8 0 1 0 0-5.6 2.8 2.8 0 0 0 0 5.6ZM8 1.6v1.1M8 13.3v1.1M1.6 8h1.1M13.3 8h1.1M3.5 3.5l.8.8M11.7 11.7l.8.8M12.5 3.5l-.8.8M4.3 11.7l-.8.8',
		moon: 'M13.4 9.6A5.8 5.8 0 0 1 6.4 2.6a5.8 5.8 0 1 0 7 7Z',
		warning: 'M8 2.6 14 13H2zM8 6.6v2.9M8 11.4h.01',
		trash: 'M3 4.4h10M6.3 4.4V2.9h3.4v1.5M4.4 4.4l.6 8.7h6l.6-8.7M6.8 7v3.6M9.2 7v3.6',
		folder: 'M2 4.6c0-.6.4-1.1 1.1-1.1h2.8l1.5 1.6h5.5c.7 0 1.1.4 1.1 1v5.3c0 .7-.4 1.1-1.1 1.1H3.1c-.7 0-1.1-.4-1.1-1.1z',
		undo: 'M5.4 3 2.6 5.9l2.8 2.8M2.8 5.9h6.7a3.5 3.5 0 0 1 0 7H6.4',
		skip: 'M4 3.6v8.8L10.4 8zM12.6 3.6v8.8',
		previous: 'M12 3.6v8.8L5.6 8zM3.4 3.6v8.8',
		list: 'M6 4h7.5M6 8h7.5M6 12h7.5M2.8 4h.01M2.8 8h.01M2.8 12h.01',
		volume: 'M2.5 6.2v3.6h2.3L8 12.6V3.4L4.8 6.2zM10.6 6a3 3 0 0 1 0 4M12.4 4.2a5.6 5.6 0 0 1 0 7.6',
		mute: 'M2.5 6.2v3.6h2.3L8 12.6V3.4L4.8 6.2zM10.8 6.4l3 3.2M13.8 6.4l-3 3.2',
		expand: 'M9.8 2.8h3.4v3.4M6.2 13.2H2.8V9.8M13 3 9.4 6.6M3 13l3.6-3.6',
		shrink: 'M13 6.6H9.4V3M3 9.4h3.6V13M9.6 6.4 13.2 2.8M6.4 9.6l-3.6 3.6',
		link: 'M6.8 9.2a2.6 2.6 0 0 0 3.7 0l2-2a2.6 2.6 0 0 0-3.7-3.7l-.8.8M9.2 6.8a2.6 2.6 0 0 0-3.7 0l-2 2a2.6 2.6 0 0 0 3.7 3.7l.8-.8',
		info: 'M8 13.6A5.6 5.6 0 1 0 8 2.4a5.6 5.6 0 0 0 0 11.2ZM8 7.4v3.3M8 5.2h.01',
		verify: 'M13.2 8A5.2 5.2 0 1 1 11 3.8M13.4 2.6v3h-3',
		watch: 'M3.2 3.4h9.6c.7 0 1.2.5 1.2 1.2v6.8c0 .7-.5 1.2-1.2 1.2H3.2c-.7 0-1.2-.5-1.2-1.2V4.6c0-.7.5-1.2 1.2-1.2ZM6.9 6.1v3.8L10 8z',
		clock: 'M8 13.6A5.6 5.6 0 1 0 8 2.4a5.6 5.6 0 0 0 0 11.2ZM8 5v3.2l2 1.4'
	} as const;

	export type IconName = keyof typeof PATHS;

	const SOLID = new Set<IconName>(['play', 'skip', 'previous']);
	const DOTS = new Set<IconName>(['more']);
</script>

<script lang="ts">
	let { name, size = 16 }: { name: IconName; size?: number } = $props();
</script>

<svg
	width={size}
	height={size}
	viewBox="0 0 16 16"
	fill={SOLID.has(name) ? 'currentColor' : 'none'}
	stroke="currentColor"
	stroke-width={DOTS.has(name) ? 2.2 : 1.6}
	stroke-linecap="round"
	stroke-linejoin="round"
	aria-hidden="true"
>
	<path d={PATHS[name]} />
</svg>

<style>
	svg {
		display: block;
		flex: none;
	}
</style>

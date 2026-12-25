export function fmtBytes(n: number): string {
	if (!Number.isFinite(n) || n <= 0) return '0 B';
	const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
	const i = Math.min(Math.floor(Math.log(n) / Math.log(1024)), units.length - 1);
	const v = n / 1024 ** i;
	return `${v >= 100 ? v.toFixed(0) : v.toFixed(1)} ${units[i]}`;
}

export function fmtSpeed(n: number): string {
	return n > 0 ? `${fmtBytes(n)}/s` : '—';
}

export function fmtRatio(r: number): string {
	return r >= 0 ? r.toFixed(2) : '—';
}

export function fmtDuration(seconds: number): string {
	if (!Number.isFinite(seconds) || seconds < 0) return '—';
	const s = Math.floor(seconds);
	if (s < 60) return `${s}s`;
	const d = Math.floor(s / 86400);
	const h = Math.floor((s % 86400) / 3600);
	const m = Math.floor((s % 3600) / 60);
	if (d > 0) return h > 0 ? `${d}d ${h}h` : `${d}d`;
	if (h > 0) return m > 0 ? `${h}h ${m}m` : `${h}h`;
	return `${m}m`;
}

export function fmtEta(eta: number): string {
	return eta > 0 ? fmtDuration(eta) : '—';
}

/** Compact hours, e.g. "5.2h" / "12h" — for the HR seed-progress badges. */
export function fmtHours(seconds: number): string {
	if (!Number.isFinite(seconds) || seconds < 0) return '—';
	const h = seconds / 3600;
	return `${h < 10 ? h.toFixed(1) : Math.round(h)}h`;
}

export function fmtDate(epochSeconds: number): string {
	return epochSeconds > 0 ? new Date(epochSeconds * 1000).toLocaleString() : '—';
}

/** Wall-clock moment `seconds` from now: "18:40", "tomorrow 02:10", "Sat 02:10". */
export function fmtClockIn(seconds: number, now = Date.now()): string {
	const at = new Date(now + seconds * 1000);
	const time = at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
	const midnight = new Date(now);
	midnight.setHours(24, 0, 0, 0);
	const daysAhead = Math.ceil((at.getTime() - midnight.getTime() + 1) / 86_400_000);
	if (daysAhead <= 0) return time;
	if (daysAhead === 1) return `tomorrow ${time}`;
	return `${at.toLocaleDateString([], { weekday: 'short' })} ${time}`;
}

/** Day-level date for facts where the minute is noise. */
export function fmtDay(epochSeconds: number): string {
	return epochSeconds > 0
		? new Date(epochSeconds * 1000).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' })
		: '—';
}

/** "1 torrent" / "12 torrents". */
export function plural(n: number, one: string, many = `${one}s`): string {
	return `${n.toLocaleString()} ${n === 1 ? one : many}`;
}

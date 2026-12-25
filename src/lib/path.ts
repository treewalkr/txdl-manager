/** Whether `dir` is `root` or sits below it. */
export function isInside(dir: string, root: string): boolean {
	const base = root.trim().replace(/\/+$/, '');
	return base !== '' && (dir === base || dir.startsWith(`${base}/`));
}

/** A file's path without the torrent's own folder in front. */
export function withoutFolder(file: string, torrent: string): string {
	return file.startsWith(`${torrent}/`) ? file.slice(torrent.length + 1) : file;
}

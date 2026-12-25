import type { Torrent } from './types';

// Transmission status enum
export const TR_STATUS = {
	STOPPED: 0,
	CHECK_WAIT: 1,
	CHECK: 2,
	DOWNLOAD_WAIT: 3,
	DOWNLOAD: 4,
	SEED_WAIT: 5,
	SEED: 6
} as const;

export type StatusKey = 'paused' | 'queued' | 'checking' | 'downloading' | 'seeding';

export interface StatusInfo {
	key: StatusKey;
	label: string;
}

/** Transmission's tr_stat_errtype: 1/2 come from the tracker and leave the
 *  torrent running; 3 is local (missing files, disk trouble) and stops it. */
export function hasLocalError(t: Pick<Torrent, 'error'>): boolean {
	return t.error === 3;
}

export function statusInfo(t: Torrent): StatusInfo {
	if (hasLocalError(t)) return { key: 'paused', label: 'Error' };
	switch (t.status) {
		case TR_STATUS.STOPPED:
			return { key: 'paused', label: 'Paused' };
		case TR_STATUS.CHECK_WAIT:
		case TR_STATUS.CHECK:
			return { key: 'checking', label: 'Checking' };
		case TR_STATUS.DOWNLOAD_WAIT:
			return { key: 'queued', label: 'Queued' };
		case TR_STATUS.DOWNLOAD:
			return { key: 'downloading', label: 'Downloading' };
		case TR_STATUS.SEED_WAIT:
			return { key: 'queued', label: 'Queued' };
		case TR_STATUS.SEED:
			return { key: 'seeding', label: 'Seeding' };
		default:
			return { key: 'paused', label: 'Unknown' };
	}
}

/** What Transmission is doing with a torrent; where it stands on the pipeline
 *  is `pipeline.ts`'s business. */
export type FilterKey = 'all' | 'downloading' | 'seeding' | 'paused' | 'complete';

export function matchesFilter(t: Torrent, filter: FilterKey): boolean {
	const { key } = statusInfo(t);
	switch (filter) {
		case 'all':
			return true;
		case 'downloading':
			return key === 'downloading' || key === 'queued';
		case 'seeding':
			return key === 'seeding';
		case 'paused':
			return key === 'paused';
		case 'complete':
			return t.percentDone >= 1;
	}
}

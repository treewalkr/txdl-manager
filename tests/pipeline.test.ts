import { describe, expect, it } from 'bun:test';
import {
	inStage,
	isArchived,
	pipelineOf,
	progressRank,
	standing,
	stepNote,
	type PipelineContext
} from '../src/lib/pipeline';
import { matchesFilter } from '../src/lib/status';
import { fmtClockIn } from '../src/lib/format';
import type { Torrent } from '../src/lib/types';

const GiB = 1024 ** 3;
const HOUR = 3600;

function makeTorrent(overrides: Partial<Torrent> = {}): Torrent {
	return {
		id: 1,
		name: 'T',
		hashString: 'h',
		status: 6,
		error: 0,
		errorString: '',
		percentDone: 1,
		metadataPercentComplete: 1,
		rateDownload: 0,
		rateUpload: 0,
		eta: -1,
		sizeWhenDone: 2 * GiB, // 24 h tier
		leftUntilDone: 0,
		totalSize: 2 * GiB,
		uploadedEver: 0,
		uploadRatio: 1,
		secondsSeeding: 30 * HOUR,
		secondsDownloading: 0,
		isStalled: false,
		downloadDir: '/ssd/downloads',
		labels: [],
		seedRatioMode: 0,
		seedRatioLimit: 2,
		dateAdded: 0,
		dateDone: 0,
		activityDate: 0,
		peersConnected: 0,
		peersSendingToUs: 0,
		peersGettingFromUs: 0,
		queuePosition: 0,
		...overrides
	};
}

const ctx = (o: Partial<PipelineContext> = {}): PipelineContext => ({
	hrExcluded: false,
	junkBytes: 0,
	destination: '/Volumes/HDD/archive',
	...o
});
const stage = (t: Partial<Torrent>, c: Partial<PipelineContext> = {}) =>
	pipelineOf(makeTorrent(t), ctx(c)).stage;

describe('pipelineOf stage', () => {
	it('walks download → seed → clean → move → remove', () => {
		expect(stage({ percentDone: 0.4, status: 4 })).toBe('download');
		expect(stage({ secondsSeeding: 3 * HOUR })).toBe('seed');
		expect(stage({}, { junkBytes: 5 })).toBe('clean');
		expect(stage({})).toBe('move');
		expect(stage({ downloadDir: '/Volumes/HDD/archive/films' })).toBe('remove');
	});

	it('never calls a torrent with missing files ready', () => {
		const t = { error: 3, errorString: 'No data found! Ensure your drives are connected' };
		expect(stage(t)).toBe('attention');
		expect(stage({ ...t, downloadDir: '/Volumes/HDD/archive' })).toBe('attention');
		expect(standing(makeTorrent(t), pipelineOf(makeTorrent(t), ctx()))).toBe('Files not found');
	});

	it('keeps tracker errors on the line — the data is fine', () => {
		expect(stage({ error: 2, errorString: 'unregistered torrent' })).toBe('move');
	});

	it('lets a manual HR exclusion skip the seed step', () => {
		expect(stage({ secondsSeeding: 0 }, { hrExcluded: true })).toBe('move');
	});

	it('finishes seeding exactly at the tier threshold', () => {
		expect(stage({ secondsSeeding: 24 * HOUR - 1 })).toBe('seed');
		expect(stage({ secondsSeeding: 24 * HOUR })).toBe('move');
	});
});

describe('readiness follows seed time, never ratio', () => {
	it('keeps a high-ratio torrent on Seed while it still owes hours', () => {
		expect(stage({ sizeWhenDone: 6 * GiB, secondsSeeding: 20 * HOUR, uploadRatio: 5 })).toBe('seed');
	});

	it('is ready at the exact threshold of the 1 GiB tier', () => {
		expect(stage({ sizeWhenDone: GiB, secondsSeeding: 12 * HOUR })).toBe('move');
	});

	it('is never ready while incomplete, seeded or excluded', () => {
		const t = { percentDone: 0.5, sizeWhenDone: GiB, secondsSeeding: 48 * HOUR, uploadRatio: 9 };
		expect(stage(t)).toBe('download');
		expect(stage(t, { hrExcluded: true })).toBe('download');
	});
});

describe('matchesFilter', () => {
	it('reads what Transmission is doing', () => {
		const paused = makeTorrent({ status: 0 });
		expect(matchesFilter(paused, 'all')).toBe(true);
		expect(matchesFilter(paused, 'complete')).toBe(true);
		expect(matchesFilter(paused, 'paused')).toBe(true);
		expect(matchesFilter(paused, 'seeding')).toBe(false);
	});

	it('counts a torrent with only a tracker error as seeding', () => {
		expect(matchesFilter(makeTorrent({ error: 2 }), 'seeding')).toBe(true);
		expect(matchesFilter(makeTorrent({ error: 3 }), 'seeding')).toBe(false);
	});
});

describe('pipelineOf steps', () => {
	it('reports how far the current step is', () => {
		const p = pipelineOf(makeTorrent({ secondsSeeding: 6 * HOUR }), ctx());
		expect(p.steps.map((s) => s.state)).toEqual(['done', 'running', 'todo', 'todo', 'todo']);
		expect(p.steps[1].value).toBeCloseTo(0.25);
	});

	it('marks owed seed time as paused while the torrent is stopped', () => {
		const t = makeTorrent({ secondsSeeding: 6 * HOUR, status: 0 });
		const p = pipelineOf(t, ctx());
		expect(p.steps[1].state).toBe('paused');
		expect(standing(t, p)).toBe('Paused, still owes 18h');
	});

	it('raises the clean step early when junk is on disk', () => {
		const p = pipelineOf(makeTorrent({ percentDone: 0.4, status: 4 }), ctx({ junkBytes: 9 }));
		expect(p.stage).toBe('download');
		expect(p.steps[2].state).toBe('yours');
	});
});

describe('inStage', () => {
	it('lists junk under Clean wherever the torrent stands', () => {
		const p = pipelineOf(makeTorrent({ secondsSeeding: 0 }), ctx({ junkBytes: 9 }));
		expect(inStage(p, 'seed')).toBe(true);
		expect(inStage(p, 'clean')).toBe(true);
		expect(inStage(p, 'move')).toBe(false);
		expect(inStage(p, 'all')).toBe(true);
	});
});

describe('progressRank', () => {
	it('orders by how far along the line a torrent is', () => {
		const rank = (t: Partial<Torrent>, c: Partial<PipelineContext> = {}) =>
			progressRank(pipelineOf(makeTorrent(t), ctx(c)));
		const order = [
			rank({ error: 3 }),
			rank({ percentDone: 0.2 }),
			rank({ percentDone: 0.8 }),
			rank({ secondsSeeding: 2 * HOUR }),
			rank({}, { junkBytes: 1 }),
			rank({}),
			rank({ downloadDir: '/Volumes/HDD/archive' })
		];
		expect(order).toEqual([...order].sort((a, b) => a - b));
		expect(new Set(order).size).toBe(order.length);
	});
});

describe('stepNote', () => {
	it('claims nothing about files that are missing', () => {
		const t = makeTorrent({ error: 3, downloadDir: '/Volumes/HDD/archive' });
		expect(stepNote(t, pipelineOf(t, ctx()), 'move')).toBe('On hold');
	});
});

describe('isArchived', () => {
	it('matches the destination and its subfolders, not look-alikes', () => {
		expect(isArchived('/Volumes/HDD/archive', '/Volumes/HDD/archive/')).toBe(true);
		expect(isArchived('/Volumes/HDD/archive/x', '/Volumes/HDD/archive')).toBe(true);
		expect(isArchived('/Volumes/HDD/archive-old', '/Volumes/HDD/archive')).toBe(false);
	});

	it('is never true without a configured destination', () => {
		expect(isArchived('/anything', '')).toBe(false);
	});
});

describe('fmtClockIn', () => {
	it('names the day only when it is not today', () => {
		const noon = new Date(2026, 0, 5, 12, 0).getTime();
		expect(fmtClockIn(HOUR, noon)).not.toContain('tomorrow');
		expect(fmtClockIn(13 * HOUR, noon)).toStartWith('tomorrow ');
		expect(fmtClockIn(40 * HOUR, noon)).not.toContain('tomorrow');
		expect(fmtClockIn(40 * HOUR, noon)).toContain(' ');
	});
});

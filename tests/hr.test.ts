import { describe, expect, it } from 'bun:test';
import { hrInfo, requiredSeedSeconds } from '../src/lib/hr';

const MiB = 1024 * 1024;
const GiB = 1024 * MiB;
const HOUR = 3600;

describe('requiredSeedSeconds', () => {
	it('buckets by size with inclusive upper bounds', () => {
		expect(requiredSeedSeconds(0)).toBe(12 * HOUR);
		expect(requiredSeedSeconds(620 * MiB)).toBe(12 * HOUR);
		expect(requiredSeedSeconds(1 * GiB)).toBe(12 * HOUR);
		expect(requiredSeedSeconds(1 * GiB + 1)).toBe(24 * HOUR);
		expect(requiredSeedSeconds(2.4 * GiB)).toBe(24 * HOUR);
		expect(requiredSeedSeconds(5 * GiB)).toBe(24 * HOUR);
		expect(requiredSeedSeconds(5 * GiB + 1)).toBe(48 * HOUR);
		expect(requiredSeedSeconds(500 * GiB)).toBe(48 * HOUR);
	});

	it('falls back to the smallest bucket for junk sizes', () => {
		expect(requiredSeedSeconds(-1)).toBe(12 * HOUR);
		expect(requiredSeedSeconds(Number.NaN)).toBe(12 * HOUR);
		expect(requiredSeedSeconds(Number.POSITIVE_INFINITY)).toBe(12 * HOUR);
	});
});

describe('hrInfo', () => {
	it('puts an owing torrent in the group with correct remaining time', () => {
		const info = hrInfo({ sizeWhenDone: 2 * GiB, secondsSeeding: HOUR }, false);
		expect(info.required).toBe(24 * HOUR);
		expect(info.seeded).toBe(HOUR);
		expect(info.remaining).toBe(23 * HOUR);
		expect(info.met).toBe(false);
		expect(info.inGroup).toBe(true);
		expect(info.excluded).toBe(false);
	});

	it('graduates a torrent once the requirement is met exactly', () => {
		const info = hrInfo({ sizeWhenDone: 1 * GiB, secondsSeeding: 12 * HOUR }, false);
		expect(info.met).toBe(true);
		expect(info.remaining).toBe(0);
		expect(info.inGroup).toBe(false);
	});

	it('keeps a manually removed torrent out even while it owes', () => {
		const info = hrInfo({ sizeWhenDone: 620 * MiB, secondsSeeding: 0 }, true);
		expect(info.met).toBe(false);
		expect(info.excluded).toBe(true);
		expect(info.inGroup).toBe(false);
	});

	it('reports met for an excluded torrent that has seeded enough', () => {
		const info = hrInfo({ sizeWhenDone: 620 * MiB, secondsSeeding: 13 * HOUR }, true);
		expect(info.met).toBe(true);
		expect(info.inGroup).toBe(false);
	});

	it('clamps negative seed time to zero', () => {
		const info = hrInfo({ sizeWhenDone: 1 * GiB, secondsSeeding: -100 }, false);
		expect(info.seeded).toBe(0);
		expect(info.remaining).toBe(12 * HOUR);
		expect(info.inGroup).toBe(true);
	});

	it('treats an unresolved magnet (size 0) as owing the smallest bucket', () => {
		const info = hrInfo({ sizeWhenDone: 0, secondsSeeding: 0 }, false);
		expect(info.required).toBe(12 * HOUR);
		expect(info.inGroup).toBe(true);
	});
});

import { describe, expect, it } from 'bun:test';
import { SharedPoll } from '../src/lib/server/shared-poll';
import { TransmissionError } from '../src/lib/server/transmission';

const busy = () => new TransmissionError('busy', 504, true);

/** A poll on a hand-turned clock, answering from `next`. */
function setup() {
	const s = { now: 0, calls: 0, recovering: [] as boolean[], next: async () => 'ok' };
	const poll = new SharedPoll(
		(recovering) => {
			s.calls++;
			s.recovering.push(recovering);
			return s.next();
		},
		() => s.now
	);
	return { s, poll };
}

describe('SharedPoll', () => {
	it('gives simultaneous callers one request', async () => {
		const { s, poll } = setup();
		expect(await Promise.all([poll.read(), poll.read(), poll.read()])).toEqual(['ok', 'ok', 'ok']);
		expect(s.calls).toBe(1);
		await poll.read();
		expect(s.calls).toBe(2); // shared, never cached
	});

	it('answers from the last failure during the wait, for every tab', async () => {
		const { s, poll } = setup();
		s.next = () => Promise.reject(busy());
		await expect(poll.read()).rejects.toThrow('busy');
		expect(poll.retryIn).toBe(5_000);
		s.now = 4_999;
		await expect(poll.read()).rejects.toThrow('busy');
		expect(s.calls).toBe(1);
		s.now = 5_000;
		await expect(poll.read()).rejects.toThrow('busy');
		expect(s.calls).toBe(2);
	});

	it('waits longer each time, up to a minute', async () => {
		const { s, poll } = setup();
		s.next = () => Promise.reject(busy());
		const waits: number[] = [];
		for (let i = 0; i < 7; i++) {
			await poll.read().catch(() => {});
			waits.push(poll.retryIn);
			s.now += poll.retryIn;
		}
		expect(waits).toEqual([5_000, 10_000, 20_000, 40_000, 60_000, 60_000, 60_000]);
	});

	it('checks back sooner when the connection was refused', async () => {
		const { s, poll } = setup();
		s.next = () => Promise.reject(new TransmissionError('refused'));
		for (let i = 0; i < 6; i++) {
			await poll.read().catch(() => {});
			expect(poll.retryIn).toBeLessThanOrEqual(10_000);
			s.now += poll.retryIn;
		}
	});

	it('lets a person skip the wait', async () => {
		const { s, poll } = setup();
		s.next = () => Promise.reject(busy());
		await poll.read().catch(() => {});
		s.next = async () => 'back';
		expect(await poll.read(true)).toBe('back');
		expect(s.recovering).toEqual([false, true]);
	});

	it('returns to normal after one success', async () => {
		const { s, poll } = setup();
		s.next = () => Promise.reject(busy());
		await poll.read().catch(() => {});
		s.now += 5_000;
		s.next = async () => 'ok';
		await poll.read();
		expect(poll.retryIn).toBe(0);
		await poll.read();
		expect(s.recovering).toEqual([false, true, false]);
		s.next = () => Promise.reject(busy());
		await poll.read().catch(() => {});
		expect(poll.retryIn).toBe(5_000); // the count started over
	});
});

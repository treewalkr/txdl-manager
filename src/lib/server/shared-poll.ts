import { TransmissionError } from './transmission';

/** Waits between tries while Transmission is silent. A request it never
 *  answers keeps a place in its connection queue (128 in all) until it wakes
 *  up, so knocking often is what turns "slow" into "refused". */
const BUSY_WAITS = [5_000, 10_000, 20_000, 40_000, 60_000];
/** A refused connection costs Transmission nothing, and someone who has just
 *  opened it should not wait a minute to see it. */
const OTHER_WAITS = [2_000, 4_000, 8_000, 10_000];

/**
 * One poll for every open tab: callers share the request in flight, and after
 * a failure they share the wait as well.
 */
export class SharedPoll<T> {
	#inFlight: Promise<T> | null = null;
	#error: unknown = null;
	#failures = 0;
	#nextTry = 0;

	constructor(
		/** `recovering` is true when the last try failed: probe before asking for much. */
		private readonly load: (recovering: boolean) => Promise<T>,
		private readonly now: () => number = Date.now
	) {}

	/** Milliseconds until the next try is allowed; 0 while things work. */
	get retryIn(): number {
		return this.#error === null ? 0 : Math.max(0, this.#nextTry - this.now());
	}

	/** `force` skips the wait (a person asked), but still joins a running try. */
	read(force = false): Promise<T> {
		if (this.#inFlight) return this.#inFlight;
		if (!force && this.retryIn > 0) return Promise.reject(this.#error);
		this.#inFlight = this.#run().finally(() => {
			this.#inFlight = null;
		});
		return this.#inFlight;
	}

	async #run(): Promise<T> {
		try {
			const value = await this.load(this.#error !== null);
			this.#error = null;
			this.#failures = 0;
			return value;
		} catch (e) {
			const waits = e instanceof TransmissionError && e.busy ? BUSY_WAITS : OTHER_WAITS;
			this.#nextTry = this.now() + waits[Math.min(this.#failures, waits.length - 1)];
			this.#failures++;
			this.#error = e;
			throw e;
		}
	}
}

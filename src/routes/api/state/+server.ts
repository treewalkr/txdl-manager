import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { publicConfig } from '$lib/server/config';
import { getHrState } from '$lib/server/hr-state';
import { getLocations } from '$lib/server/locations';
import { SharedPoll } from '$lib/server/shared-poll';
import { getSession, getTorrents, TransmissionError } from '$lib/server/transmission';

const poll = new SharedPoll(async (recovering) => {
	// one cheap question first when it was silent, not two at once
	const session = recovering ? await getSession() : getSession();
	const [s, torrents] = await Promise.all([session, getTorrents()]);
	torrents.sort((a, b) => b.activityDate - a.activityDate);
	return { session: s, torrents };
});

export const GET: RequestHandler = async ({ url }) => {
	try {
		const [state, hr, locations] = await Promise.all([
			poll.read(url.searchParams.has('now')),
			getHrState(),
			getLocations()
		]);
		return json({ ...state, config: publicConfig(), hr, locations });
	} catch (e) {
		const known = e instanceof TransmissionError;
		return json(
			{
				error: e instanceof Error ? e.message : String(e),
				busy: known && e.busy,
				retryIn: poll.retryIn
			},
			{ status: known ? e.status : 500 }
		);
	}
};

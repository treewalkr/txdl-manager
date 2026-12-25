import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { plural } from '$lib/format';
import { fail } from '$lib/server/http';
import {
	removeTorrents,
	setLocation,
	startTorrents,
	stopTorrents,
	verifyTorrents
} from '$lib/server/transmission';

export const POST: RequestHandler = async ({ request }) => {
	const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
	const ids = [...new Set(Array.isArray(body.ids) ? body.ids : [])].filter(
		(n): n is number => Number.isInteger(n) && n >= 0
	);
	if (ids.length === 0) return json({ error: 'No torrents given' }, { status: 400 });
	const what = plural(ids.length, 'torrent');

	try {
		switch (body.action) {
			case 'start':
				await startTorrents(ids);
				return json({ message: `Resumed ${what}` });
			case 'stop':
				await stopTorrents(ids);
				return json({ message: `Paused ${what}` });
			case 'verify':
				await verifyTorrents(ids);
				return json({ message: `Checking ${what}` });
			case 'remove': {
				const deleteData = body.deleteData === true;
				await removeTorrents(ids, deleteData);
				return json({
					message: deleteData ? `Removed ${what} and deleted the files` : `Removed ${what}`
				});
			}
			case 'move': {
				const location = typeof body.location === 'string' ? body.location.trim() : '';
				if (!location) return json({ error: 'No folder given' }, { status: 400 });
				const move = body.move !== false;
				await setLocation(ids, location, move);
				return json({ message: move ? `Moving ${what}` : `Folder set for ${what}` });
			}
			default:
				return json({ error: `Unknown action "${String(body.action)}"` }, { status: 400 });
		}
	} catch (e) {
		return fail(e);
	}
};

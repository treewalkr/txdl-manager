import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { fail } from '$lib/server/http';
import { setFilesWanted } from '$lib/server/transmission';

/** Select or deselect files of one torrent: `{ indices, wanted }`. */
export const POST: RequestHandler = async ({ params, request }) => {
	const id = Number(params.id);
	const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
	const indices = (Array.isArray(body.indices) ? body.indices : []).filter(
		(n): n is number => Number.isInteger(n) && n >= 0
	);
	// an empty list would mean "every file" to Transmission
	if (!Number.isInteger(id) || id < 0 || indices.length === 0 || typeof body.wanted !== 'boolean') {
		return json({ error: 'Expected file indices and wanted' }, { status: 400 });
	}
	try {
		await setFilesWanted(id, indices, body.wanted);
		return json({ ok: true });
	} catch (e) {
		return fail(e);
	}
};

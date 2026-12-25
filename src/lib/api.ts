/** JSON request to txdl's own server. Throws with the server's message. */
export async function request<T>(url: string, method = 'GET', body?: unknown): Promise<T> {
	const res = await fetch(url, {
		method,
		headers: body === undefined ? undefined : { 'content-type': 'application/json' },
		body: body === undefined ? undefined : JSON.stringify(body)
	});
	const json = await res.json().catch(() => null);
	if (!res.ok) throw new Error(json?.error ?? `HTTP ${res.status}`);
	return json as T;
}

export const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

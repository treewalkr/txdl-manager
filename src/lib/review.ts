// Shared (client-side) review-decision state. Transmission owns the
// authoritative remove state (wanted:false); these prefs only track what the
// review flow itself decided locally.

import type { ReviewItem } from './types';

export const REVIEW_PREFS_KEY = 'txdl.review.v1';

export interface ReviewPrefs {
	/** Hidden from the deck until "Start over". */
	kept: string[];
	/** Deleted from disk. Transmission keeps listing them, so remember. */
	cleared: string[];
}

/** Stable identity of one reviewable file across sessions and reloads. */
export function reviewKey(item: ReviewItem): string {
	return `${item.hashString}:${item.index}`;
}

export function parseReviewPrefs(raw: string | null | undefined): ReviewPrefs {
	try {
		const p = JSON.parse(raw ?? '{}') as { kept?: unknown; cleared?: unknown };
		const clean = (v: unknown): string[] =>
			Array.isArray(v) ? v.filter((k): k is string => typeof k === 'string') : [];
		return { kept: clean(p.kept), cleared: clean(p.cleared) };
	} catch {
		return { kept: [], cleared: [] };
	}
}

/** This browser's keep and delete decisions, as sets of review keys. */
export function loadDecisions() {
	const prefs = parseReviewPrefs(localStorage.getItem(REVIEW_PREFS_KEY));
	const kept = new Set(prefs.kept);
	const cleared = new Set(prefs.cleared);
	return {
		kept,
		cleared,
		save() {
			try {
				localStorage.setItem(
					REVIEW_PREFS_KEY,
					JSON.stringify({ kept: [...kept], cleared: [...cleared] })
				);
			} catch {
				// private mode: decisions last until reload
			}
		}
	};
}

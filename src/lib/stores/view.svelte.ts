import type { StageFilter } from '$lib/pipeline';
import type { FilterKey } from '$lib/status';

/** How the list is being looked at. Module-level, so opening a torrent and
 *  coming back lands on the same stage, search and scroll position. */
export const view = $state({
	stage: 'all' as StageFilter,
	query: '',
	status: 'all' as FilterKey,
	/** Download dir to narrow to; '' = every location. */
	place: '',
	sortKey: 'activity',
	sortDir: -1,
	scrollTop: 0
});

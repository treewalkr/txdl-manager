import type { Torrent } from './types';
import { hrInfo, type HrInfo } from './hr';
import { fmtBytes, fmtClockIn, fmtDuration, fmtEta, fmtHours } from './format';
import { hasLocalError, TR_STATUS } from './status';

// The product is a pipeline: download → seed → clean → move → remove. This
// module is the one place that decides where a torrent stands on it; the
// header, the table rows and the torrent page all draw from the result.

export const STEPS = [
	{ key: 'download', label: 'Download' },
	{ key: 'seed', label: 'Seed' },
	{ key: 'clean', label: 'Clean' },
	{ key: 'move', label: 'Move' },
	{ key: 'remove', label: 'Remove' }
] as const;

export type StepKey = (typeof STEPS)[number]['key'];
/** Where a torrent stands. 'attention' = a local error took it off the line. */
export type Stage = StepKey | 'attention';
export type StageFilter = Stage | 'all';

/**
 * done    — behind it
 * running — Transmission is working on it
 * paused  — needs Transmission to work, but it is stopped
 * yours   — waiting for the user
 * todo    — not reached yet
 */
export type StepState = 'done' | 'running' | 'paused' | 'yours' | 'todo';

export interface Step {
	key: StepKey;
	state: StepState;
	/** 0..1, how much of the step is complete. */
	value: number;
}

export interface Pipeline {
	stage: Stage;
	steps: Step[];
	hr: HrInfo;
	junkBytes: number;
	/** The data already sits under the archive destination. */
	archived: boolean;
}

export function isStopped(t: Pick<Torrent, 'status'>): boolean {
	return t.status === TR_STATUS.STOPPED;
}

export function isChecking(t: Pick<Torrent, 'status'>): boolean {
	return t.status === TR_STATUS.CHECK || t.status === TR_STATUS.CHECK_WAIT;
}

/** Whether a download dir is the archive destination or sits inside it. */
export function isArchived(downloadDir: string, destination: string): boolean {
	const root = destination.trim().replace(/\/+$/, '');
	if (!root) return false;
	const dir = downloadDir.replace(/\/+$/, '');
	return dir === root || dir.startsWith(`${root}/`);
}

export interface PipelineContext {
	/** Manually removed from the HR group. */
	hrExcluded: boolean;
	/** Deselected bytes still on disk (server sweep). */
	junkBytes: number;
	/** MOVE_DESTINATION; '' when none is configured. */
	destination: string;
}

export function pipelineOf(t: Torrent, ctx: PipelineContext): Pipeline {
	const hr = hrInfo(t, ctx.hrExcluded);
	const downloaded = t.percentDone >= 1;
	const archived = downloaded && isArchived(t.downloadDir, ctx.destination);
	const junk = ctx.junkBytes > 0;

	let stage: Stage;
	if (hasLocalError(t)) stage = 'attention';
	else if (!downloaded) stage = 'download';
	else if (hr.inGroup) stage = 'seed';
	else if (junk) stage = 'clean';
	else if (!archived) stage = 'move';
	else stage = 'remove';

	const working: StepState = isStopped(t) || hasLocalError(t) ? 'paused' : 'running';
	const seedShare = hr.required > 0 ? Math.min(1, hr.seeded / hr.required) : 1;

	const steps: Step[] = [
		downloaded
			? { key: 'download', state: 'done', value: 1 }
			: { key: 'download', state: working, value: Math.max(0, t.percentDone) },
		!hr.inGroup
			? { key: 'seed', state: downloaded ? 'done' : 'todo', value: downloaded ? 1 : 0 }
			: { key: 'seed', state: downloaded ? working : 'todo', value: downloaded ? seedShare : 0 },
		// junk can be cleaned at any point, so this step speaks up early
		junk
			? { key: 'clean', state: 'yours', value: 1 }
			: stage === 'move' || stage === 'remove'
				? { key: 'clean', state: 'done', value: 1 }
				: { key: 'clean', state: 'todo', value: 0 },
		archived
			? { key: 'move', state: 'done', value: 1 }
			: { key: 'move', state: stage === 'move' ? 'yours' : 'todo', value: stage === 'move' ? 1 : 0 },
		{ key: 'remove', state: stage === 'remove' ? 'yours' : 'todo', value: stage === 'remove' ? 1 : 0 }
	];

	return { stage, steps, hr, junkBytes: ctx.junkBytes, archived };
}

/** Sort key for the Progress column: furthest along the line is highest. */
export function progressRank(p: Pipeline): number {
	if (p.stage === 'attention') return -1;
	const i = p.steps.findIndex((s) => s.key === p.stage);
	const step = p.steps[i];
	return i + (step.state === 'yours' ? 0 : Math.min(0.999, step.value));
}

/** Membership for the header's stops. Clean lists everything holding junk,
 *  wherever it stands, because cleaning never has to wait its turn. */
export function inStage(p: Pipeline, filter: StageFilter): boolean {
	if (filter === 'all') return true;
	if (filter === 'clean') return p.junkBytes > 0;
	return p.stage === filter;
}

export function errorText(t: Pick<Torrent, 'errorString'>): string {
	if (/^no data found/i.test(t.errorString)) return 'Files not found';
	return t.errorString || 'Unknown error';
}

/** One plain line on where the torrent stands, for the row and its page. */
export function standing(t: Torrent, p: Pipeline, now = Date.now()): string {
	if (p.stage === 'attention') return errorText(t);
	if (isChecking(t)) return 'Checking files';
	switch (p.stage) {
		case 'download': {
			const pct = `${Math.floor(t.percentDone * 100)}%`;
			if (isStopped(t)) return `Paused at ${pct}`;
			if (t.status === TR_STATUS.DOWNLOAD_WAIT) return `Queued at ${pct}`;
			if (t.metadataPercentComplete < 1) return 'Fetching metadata';
			if (t.eta > 0) return `${pct}, ${fmtEta(t.eta)} left`;
			return t.rateDownload > 0 ? pct : `${pct}, waiting for peers`;
		}
		case 'seed':
			if (isStopped(t)) return `Paused, still owes ${fmtDuration(p.hr.remaining)}`;
			if (t.status === TR_STATUS.SEED_WAIT) return `Queued, owes ${fmtDuration(p.hr.remaining)}`;
			return `${fmtDuration(p.hr.remaining)} to go, done ${fmtClockIn(p.hr.remaining, now)}`;
		case 'clean':
			return `${fmtBytes(p.junkBytes)} to clean up`;
		case 'move':
			return 'Ready to move';
		case 'remove':
			return 'Archived, ready to remove';
	}
}

/** Per-step wording for the torrent page's large track. */
export function stepNote(t: Torrent, p: Pipeline, key: StepKey): string {
	const step = p.steps.find((s) => s.key === key)!;
	// with the files gone, nothing past seeding can be claimed
	if (p.stage === 'attention' && step.state !== 'yours' && key !== 'download' && key !== 'seed') {
		return 'On hold';
	}
	switch (key) {
		case 'download':
			if (step.state === 'done') return fmtBytes(t.sizeWhenDone);
			return `${Math.floor(t.percentDone * 100)}% of ${fmtBytes(t.sizeWhenDone)}`;
		case 'seed':
			if (p.hr.met) return `${fmtDuration(p.hr.seeded)}, requirement met`;
			if (p.hr.excluded) return 'Skipped by you';
			if (t.percentDone < 1) return `${fmtHours(p.hr.required)} once downloaded`;
			return `${fmtDuration(p.hr.seeded)} of ${fmtHours(p.hr.required)}`;
		case 'clean':
			if (p.junkBytes > 0) return `${fmtBytes(p.junkBytes)} to delete`;
			return step.state === 'done' ? 'Nothing left over' : 'Nothing yet';
		case 'move':
			if (step.state === 'done') return 'In the archive';
			return step.state === 'yours' ? 'Ready' : 'Not yet';
		case 'remove':
			return step.state === 'yours' ? 'Ready' : 'Not yet';
	}
}

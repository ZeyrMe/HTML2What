/**
 * Removal diagnostics sink — aggregation and canonical snapshot
 * (RFC-2203 Story C).
 *
 * This is the single diagnostics port injected into the removal functions
 * (`src/removals/*`). They no longer append to a shared debug array; they call
 * {@link RemovalDiagnosticsSink.record} with the element they are about to
 * remove plus what they know about the removal (`step`/`reason`/`selector`).
 *
 * The sink owns the privacy boundary (RFC-2203 acceptance):
 * - describing the target — a deterministic element path (tag plus id/class
 *   tokens, `html > body > div.sidebar`) and a whitespace-collapsed text
 *   preview — happens here, once, before the event is created;
 * - the emitted {@link RemovalDiagnosticEvent} values are frozen summaries:
 *   no DOM nodes, no `outerHTML`, no `href`, no full text, and no URL
 *   credentials (enforced by `createRemovalDiagnosticEvent`);
 * - repeated events for the same target element are deduplicated, so a
 *   removal recorded by several passes is reported once;
 * - the sink records at most {@link MAX_REMOVAL_EVENTS} distinct targets;
 *   once the budget is exhausted, new targets are ignored, so `size` and
 *   `snapshot` never exceed it;
 * - {@link RemovalDiagnosticsSink.snapshot} projects the collected events
 *   onto the canonical {@link RemovalSnapshotEntry} shape
 *   (`step`/`selector`/`reason`/`text`/`path`) carried by stage
 *   observability (`CanonicalStageRemoval`).
 *
 * When constructed disabled (debug off) the sink is fully inert: `record`
 * extracts no path and no text and `snapshot` stays empty — the
 * no-debug performance path is preserved.
 *
 * Module constraints: reads the injected element through the standard DOM API
 * surface only (no host globals, no concrete linkedom/JSDOM classes); holds
 * element references solely for identity-based deduplication and never
 * exposes them.
 */

import {
	createRemovalDiagnosticEvent,
	MAX_REMOVAL_EVENTS,
	type RemovalDiagnosticEvent,
	type RemovalRecord
} from '../core/pipeline/removal-events';
import type { RemovalSnapshotEntry } from '../types';
import { getClassName } from '../utils/dom';

/** Diagnostics port injected into the removal functions. */
export interface RemovalDiagnosticsSink {
	/**
	 * Record one removal target together with why it is being removed.
	 * Repeated records for the same element are dropped, and new elements
	 * are ignored once the {@link MAX_REMOVAL_EVENTS} budget is exhausted.
	 */
	record(target: Element, record: RemovalRecord): void;
	/** Canonical removal snapshot of the collected events. */
	snapshot(): readonly RemovalSnapshotEntry[];
	/** Number of distinct recorded removal targets. */
	size(): number;
}

/**
 * Token filter for path segments. Rejects anything beyond conservative
 * identifier characters, so class/id values containing URLs, quotes, or
 * selector metacharacters never enter a path summary.
 */
const SAFE_PATH_TOKEN = /^[A-Za-z0-9_-]{1,64}$/;

/** Class tokens included per path segment — bounds segment length. */
const MAX_PATH_CLASSES = 3;

/** Ancestor levels walked per path — bounds traversal cost. */
const MAX_PATH_DEPTH = 32;

/** Projects one event onto the canonical {@link RemovalSnapshotEntry} shape. */
function projectRemoval(event: RemovalDiagnosticEvent): RemovalSnapshotEntry {
	return {
		step: event.step,
		...(event.selector !== undefined ? { selector: event.selector } : {}),
		...(event.reason !== undefined ? { reason: event.reason } : {}),
		text: event.text,
		path: event.path
	};
}

/** Builds one path segment: `tag#id` or `tag.class`, else the bare tag. */
function pathSegment(el: Element): string {
	const tag = el.tagName.toLowerCase();
	const id = el.getAttribute('id') || '';
	if (id && SAFE_PATH_TOKEN.test(id)) {
		return `${tag}#${id}`;
	}
	const classes = getClassName(el)
		.split(/\s+/)
		.filter(token => SAFE_PATH_TOKEN.test(token))
		.slice(0, MAX_PATH_CLASSES);
	return classes.length > 0 ? `${tag}.${classes.join('.')}` : tag;
}

/**
 * Deterministic element path for the removal target.
 *
 * Walks ancestor links (falling back to a subtree-relative path for elements
 * already detached from the document) and joins segments with ` > `, root
 * first. The event constructor truncates and redacts the result.
 */
function describeRemovalPath(target: Element): string {
	const segments: string[] = [];
	let current: Element | null = target;
	while (current !== null && segments.length < MAX_PATH_DEPTH) {
		segments.unshift(pathSegment(current));
		current = current.parentElement;
	}
	return segments.join(' > ');
}

/** Whitespace-collapsed text preview of the removal target. */
function describeRemovalText(target: Element): string {
	return (target.textContent || '').replace(/\s+/g, ' ').trim();
}

/**
 * Creates the removal diagnostics sink.
 *
 * Pass the pipeline's debug flag: when `enabled` is false the returned sink is
 * inert (no description work, empty snapshots), so the non-debug pipeline
 * never pays for diagnostics.
 */
export function createRemovalDiagnosticsSink(enabled: boolean): RemovalDiagnosticsSink {
	if (!enabled) {
		return {
			record: () => {},
			snapshot: () => [],
			size: () => 0
		};
	}

	const events: RemovalDiagnosticEvent[] = [];
	const recordedTargets = new Set<Element>();

	return {
		record(target, record) {
			if (events.length >= MAX_REMOVAL_EVENTS) return;
			if (recordedTargets.has(target)) return;
			recordedTargets.add(target);
			events.push(
				createRemovalDiagnosticEvent(record, {
					path: describeRemovalPath(target),
					text: describeRemovalText(target)
				})
			);
		},
		snapshot: () => events.map(projectRemoval),
		size: () => events.length
	};
}

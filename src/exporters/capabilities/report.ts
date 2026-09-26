/**
 * RFC-5201 Story C — capability-matrix Markdown report (pure data).
 *
 * Renders the registered capability descriptors (Story A schema, Story B
 * built-in matrix) into a stable, deterministic Markdown support-matrix
 * document. The document is fully derived from registry data at call time:
 * no format section, behavior row, level, fallback or loss unit is
 * hand-written here, so the document can never drift from the reviewed
 * claim table. Determinism guarantees:
 *
 * - sections are emitted in the fixed `CAPABILITY_FORMATS` order (all five
 *   built-in format families appear even when a format has no descriptors);
 * - within a section, descriptors are emitted in the registry's canonical
 *   (format, behaviorId) order;
 * - no timestamps, no absolute paths, no page-derived content: the only
 *   strings are descriptor fields (behavior ids, levels, fallbacks, loss
 *   details, repo-relative fixture refs) and fixed boilerplate;
 * - the output always ends with exactly one trailing newline and the same
 *   input registry always produces byte-identical output.
 *
 * Module constraints (mirrors `types.ts`): DOM-free, filesystem-free,
 * host-global-free; only sibling imports inside `exporters/capabilities`.
 */

import { CAPABILITY_FORMATS } from './formats';
import type { CapabilityFormat } from './formats';
import type { CapabilityDescriptor } from './types';
import type { CapabilityRegistry } from './registry';

/** Human-readable fixed labels for the closed capability-level set. */
const LEVEL_LABELS: Readonly<Record<CapabilityDescriptor['level'], string>> = Object.freeze({
	exact: 'exact',
	approximate: 'approximate',
	unsupported: 'unsupported',
});

/**
 * Render one descriptor as Markdown lines. Every value comes from the
 * descriptor itself — levels, fallback strategy/summary, feature key, loss
 * details and fixture refs are echoed, never re-authored.
 */
function renderDescriptorLines(descriptor: CapabilityDescriptor): string[] {
	const lines: string[] = [];
	const granularity =
		descriptor.granularity === 'feature' && descriptor.featureKey !== undefined
			? ` (feature: \`${descriptor.featureKey}\`)`
			: '';
	lines.push(
		`- \`${descriptor.behaviorId}\`${granularity} — ${LEVEL_LABELS[descriptor.level]}`
	);
	lines.push(`  - fallback: \`${descriptor.fallback.strategy}\` — ${descriptor.fallback.summary}`);
	if (descriptor.lossDetails.length > 0) {
		for (const detail of descriptor.lossDetails) {
			lines.push(`  - loss: ${detail}`);
		}
	}
	lines.push(`  - fixtures: ${descriptor.fixtureRefs.map((ref) => `\`${ref}\``).join(', ')}`);
	return lines;
}

/** One-line per-format level distribution summary, fixed member order. */
function renderFormatSummary(descriptors: readonly CapabilityDescriptor[]): string {
	const counts = { exact: 0, approximate: 0, unsupported: 0 };
	for (const descriptor of descriptors) {
		counts[descriptor.level] += 1;
	}
	return `exact: ${counts.exact} · approximate: ${counts.approximate} · unsupported: ${counts.unsupported} · total: ${descriptors.length}`;
}

/**
 * Generate the capability support-matrix document for one registry.
 * Pure function of the registry: same registry in, same document out.
 */
export function generateCapabilityMatrixReport(registry: CapabilityRegistry): string {
	const lines: string[] = [];
	lines.push('# Exporter capability matrix');
	lines.push('');
	lines.push(
		'This document is generated from the registered capability descriptors; do not edit it by hand. Claims are the single source shared by code, tests and documentation.'
	);
	lines.push('');
	lines.push('## Overview');
	lines.push('');
	for (const format of CAPABILITY_FORMATS) {
		const descriptors = registry.getCapabilitiesByFormat(format);
		lines.push(`- \`${format}\`: ${renderFormatSummary(descriptors)}`);
	}
	lines.push('');
	for (const format of CAPABILITY_FORMATS) {
		const descriptors = registry.getCapabilitiesByFormat(format);
		lines.push(`## ${format}`);
		lines.push('');
		if (descriptors.length === 0) {
			lines.push('No capability descriptors are registered for this format.');
			lines.push('');
			continue;
		}
		lines.push(renderFormatSummary(descriptors));
		lines.push('');
		for (const descriptor of descriptors) {
			lines.push(...renderDescriptorLines(descriptor));
		}
		lines.push('');
	}
	// The loop above always appends a trailing blank line per section; strip
	// trailing whitespace lines and append exactly one final newline so the
	// document is byte-stable regardless of section count.
	while (lines.length > 0 && lines[lines.length - 1] === '') {
		lines.pop();
	}
	return `${lines.join('\n')}\n`;
}

/** Re-exported for composition roots that want the fixed section order. */
export { CAPABILITY_FORMATS, type CapabilityFormat };

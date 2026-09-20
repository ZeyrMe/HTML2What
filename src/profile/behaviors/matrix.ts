/**
 * RFC-3201 Story B — stable, diffable behavior-matrix projection.
 *
 * Renders a registry's descriptors as a fixed-schema Markdown table:
 *
 * - Fixed column order: behavior id, Profile kind, input evidence, allowed
 *   fields, HTML projection elements, AST projection roles, fallback
 *   strategy, fixture references.
 * - Rows sorted by behavior id (the registry's own deterministic order is
 *   reused, so the projection is stable for a given registry instance).
 * - Fixed line endings (`\\n`) and a single trailing newline; cell text is
 *   pipe-escaped so summaries or future values can never break the table.
 * - Data source is exclusively the registry descriptors — no filesystem,
 *   network, DOM, handler, rule or exporter access; the module stays
 *   DOM-free and pure like the rest of `src/profile/behaviors`.
 */

import type { BehaviorRegistry } from './registry';
import { initialBehaviorRegistry } from './registry';

/** Escape one table cell: collapse newlines and escape pipes. */
function cell(value: string): string {
	return value.replace(/\r?\n/g, ' ').replace(/\|/g, '\\|');
}

/** Join a descriptor's list values with a fixed separator for one cell. */
function listCell(values: readonly string[]): string {
	return cell(values.join(', '));
}

/**
 * Render a behavior registry as a Markdown table with fixed columns and
 * deterministic row order. The output is a complete document ending in a
 * single newline, suitable for golden baselines and diffs.
 */
export function generateBehaviorMatrixMarkdown(registry: BehaviorRegistry): string {
	const lines: string[] = [
		'# Behavior Matrix',
		'',
		'Generated from the registered behavior descriptors. Stable column order, sorted by behavior id.',
		'',
		'| Behavior ID | Profile Kind | Input Evidence | Allowed Fields | HTML Elements | AST Roles | Fallback | Fixtures |',
		'| --- | --- | --- | --- | --- | --- | --- | --- |',
	];

	for (const descriptor of registry.listBehaviors()) {
		lines.push(
			[
				`| ${cell(descriptor.id)} `,
				`${cell(descriptor.profileKind)} `,
				`${listCell(descriptor.inputEvidence.evidence)} `,
				`${listCell(descriptor.allowedFields)} `,
				`${listCell(descriptor.htmlProjection.elements)} `,
				`${listCell(descriptor.astProjection.roles)} `,
				`${cell(descriptor.fallback.strategy)} `,
				`${listCell(descriptor.fixtureRefs)} |`,
			].join('| ')
		);
	}

	return `${lines.join('\n')}\n`;
}

/** Render the built-in initial-coverage registry's behavior matrix. */
export function generateInitialBehaviorMatrixMarkdown(): string {
	return generateBehaviorMatrixMarkdown(initialBehaviorRegistry);
}

import type { RemovalDiagnosticsSink } from '../../diagnostics/removal-sink';

/** Explicit host removals act on the working clone; preserve its content root. */
export function removeRuleElements(
	clone: Document,
	root: Element | null,
	selectors: readonly string[],
	sink: RemovalDiagnosticsSink,
): void {
	for (const selector of selectors) {
		for (const element of Array.from(clone.querySelectorAll(selector))) {
			if (element === clone.documentElement || element === clone.body || (root !== null && element.contains(root))) continue;
			sink.record(element, { step: 'removeBySelector', selector, reason: 'host-rule' });
			element.remove();
		}
	}
}

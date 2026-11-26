import type { ValidatedDocumentProfile } from './contracts';
import type { ProfileNode } from '../profile/nodes';

/** Targets only come from validated link references, never source DOM attributes. */
export function collectLinkTargets(profile: ValidatedDocumentProfile): Set<string> {
	const targets = new Set<string>();
	const visit = (value: unknown): void => {
		if (Array.isArray(value)) { for (const child of value) visit(child); return; }
		if (typeof value !== 'object' || value === null) return;
		const record = value as Record<string, unknown>;
		if (record.kind === 'link' && typeof record.targetId === 'string') targets.add(record.targetId);
		for (const key of ['children', 'items', 'caption', 'header', 'rows', 'cells', 'content']) visit(record[key]);
	};
	visit(profile.content);
	visit(profile.footnotes);
	return targets;
}

/** Explicit HTML anchors are the portable fallback for arbitrary Markdown targets. */
export function takeMarkdownAnchor(node: ProfileNode, targets: Set<string>): string {
	if (!targets.delete(node.id)) return '';
	return `<span id="h2w-node-${node.id}"></span>`;
}

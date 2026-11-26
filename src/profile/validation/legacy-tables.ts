/** Upgrade only the persisted 1.x table shape on the private validation copy. */
export function upgradeLegacyTables(profile: object): void {
	const root = profile as Record<string, unknown>;
	const version = root.schemaVersion;
	if (typeof version !== 'object' || version === null || Array.isArray(version)) return;
	const schema = version as Record<string, unknown>;
	if (schema.major !== 1 || typeof schema.minor !== 'number' || schema.minor < 0 || schema.minor > 2) return;
	const ids = new Set<string>();
	const scan = (value: unknown): void => {
		if (Array.isArray(value)) { value.forEach(scan); return; }
		if (typeof value !== 'object' || value === null) return;
		const record = value as Record<string, unknown>;
		if (typeof record.id === 'string') ids.add(record.id);
		Object.values(record).forEach(scan);
	};
	scan(profile);
	let sequence = 1;
	const mint = (): string => { while (ids.has(`n${sequence}`)) sequence++; const id = `n${sequence++}`; ids.add(id); return id; };
	const convert = (value: unknown): void => {
		if (Array.isArray(value)) { value.forEach(convert); return; }
		if (typeof value !== 'object' || value === null) return;
		const record = value as Record<string, unknown>;
		if (schema.minor !== 2 && record.kind === 'link' && typeof record.href === 'string' && record.href.startsWith('#') && record.targetId === undefined) {
			record.kind = 'unknownInline';
			record.reason = 'legacy-internal-link-unresolved';
			delete record.href;
			delete record.title;
		}
		if (record.kind === 'table' && (!Array.isArray(record.header) || 'caption' in record)) record.header = null;
		// Malformed legacy tables remain malformed and fail normal validation.
		if (record.kind === 'table' && Array.isArray(record.header) && Array.isArray(record.rows)) {
			const header = record.header;
			const rows = record.rows;
			if ([header, ...rows].every(row => Array.isArray(row) && row.every(Array.isArray))) {
				const row = (cells: unknown[], section: 'head' | 'body') => ({ section, cells: cells.map(cell => ({ header: section === 'head', children: [{ kind: 'paragraph', id: mint(), children: cell }] })) });
				record.rows = [...(header.length ? [row(header, 'head')] : []), ...rows.map(cells => row(cells, 'body'))];
				delete record.header;
			}
		}
		Object.values(record).forEach(convert);
	};
	convert(root.content);
	convert(root.footnotes);
	// Preserve the input version until its feature checks have run. The branding
	// boundary publishes 2.0 only after successful validation.
}

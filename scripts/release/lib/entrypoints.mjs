/**
 * Public package entrypoint contract shared by release smoke checks.
 * Keep this list as the single source of truth for the installed exports map.
 */

/** @type {const} */
export const PUBLIC_ENTRYPOINTS = Object.freeze([
	{ id: '.', check: 'named' },
	{ id: './browser', check: 'named' },
	{ id: './node', check: 'named' },
	{ id: './compatibility', check: 'compatibility' },
	{ id: './compat', check: 'legacy-default' },
	{ id: './full', check: 'legacy-default' },
	{ id: './hardfork', check: 'named' },
]);

export const PUBLIC_EXPORT_IDS = Object.freeze(
	PUBLIC_ENTRYPOINTS.map((entry) => entry.id).sort(),
);

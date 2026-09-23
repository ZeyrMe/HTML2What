import { describe, expect, test, vi } from 'vitest';
import {
	BUILT_IN_EXPORTER_REGISTRY,
	createExporterRegistry,
	runRegisteredExporter,
	type ExporterRegistry,
	type RegisteredExporterInput
} from '../../src/exporters/registry';
import { createExportSuccess, type ProfileExporter } from '../../src/exporters/contracts';
import { validateExporterProfile } from '../../src/profile/validation/exporter';

function validProfile(): Record<string, unknown> {
	return {
		schemaVersion: { major: 1, minor: 0 },
		metadata: { claims: [] },
		content: { kind: 'document', id: 'n1', children: [] },
		resources: [],
		diagnostics: [],
		provenance: []
	};
}

function validatedProfile() {
	const result = validateExporterProfile(validProfile());
	if (result.status !== 'success') throw new Error('test profile must validate');
	return result.profile;
}

function registryEntry(overrides: Record<string, unknown> = {}): RegisteredExporterInput {
	return {
		format: 'commonmark',
		mediaType: 'text/markdown',
		capabilities: [],
		renderer: null,
		...overrides
	} as RegisteredExporterInput;
}

describe('RFC-5101 Story C built-in exporter registry', () => {
	test('enumerates a frozen hard-fork registry without the legacy markdown format', () => {
		const registry = BUILT_IN_EXPORTER_REGISTRY;
		const lookup = registry.lookup('commonmark');

		// RFC-6101 Story C: the legacy `markdown` flavor family is deleted.
		expect(registry.formats).toEqual(['commonmark', 'gfm', 'html', 'obsidian', 'plain']);
		expect(registry.lookup('markdown').status).toBe('unknown-format');
		expect(Object.isFrozen(registry)).toBe(true);
		expect(Object.isFrozen(registry.formats)).toBe(true);
		expect(lookup.status).toBe('found');
		if (lookup.status !== 'found') return;
		expect(lookup.exporter.renderer).not.toBeNull();
		expect(Object.isFrozen(lookup.exporter.renderer)).toBe(true);
		expect(Object.isFrozen(lookup)).toBe(true);
		expect(Object.isFrozen(lookup.exporter)).toBe(true);
		expect(Object.isFrozen(lookup.exporter.capabilities)).toBe(true);

		const result = runRegisteredExporter(registry, validatedProfile(), 'commonmark');
		expect(result.status).toBe('success');
		if (result.status !== 'success') return;
		expect(result.output).toBe('');
		expect(result.diagnostics).toEqual([]);
		expect(Object.isFrozen(result)).toBe(true);
	});

	test('returns deterministic frozen misses without guessing an implementation', () => {
		const first = BUILT_IN_EXPORTER_REGISTRY.lookup('rtf');
		const second = BUILT_IN_EXPORTER_REGISTRY.lookup('rtf');

		expect(first).toEqual({
			status: 'unknown-format',
			format: 'rtf',
			registeredFormats: ['commonmark', 'gfm', 'html', 'obsidian', 'plain']
		});
		expect(first).toEqual(second);
		expect(Object.isFrozen(first)).toBe(true);
		if (first.status !== 'unknown-format') return;
		expect(Object.isFrozen(first.registeredFormats)).toBe(true);

		const result = runRegisteredExporter(BUILT_IN_EXPORTER_REGISTRY, validatedProfile(), 'rtf');
		expect(result.status).toBe('failure');
		if (result.status !== 'failure') return;
		expect(result.diagnostics).toEqual([{ code: 'EXPORT_UNKNOWN_FORMAT', path: '' }]);
	});

	test('copies, sorts, and deeply freezes static capabilities', () => {
		const capabilities = [
			{ kind: 'text' as const, level: 'exact' as const },
			{ kind: 'paragraph' as const, level: 'approximate' as const }
		];
		const registry = createExporterRegistry([
			registryEntry({ capabilities })
		]);
		capabilities.reverse();

		const lookup = registry.lookup('commonmark');
		expect(lookup.status).toBe('found');
		if (lookup.status !== 'found') return;
		expect(lookup.exporter.capabilities).toEqual([
			{ kind: 'paragraph', level: 'approximate' },
			{ kind: 'text', level: 'exact' }
		]);
		expect(Object.isFrozen(lookup.exporter.capabilities[0])).toBe(true);
		expect(Object.isFrozen(lookup.exporter.capabilities)).toBe(true);
	});

	test('rejects duplicate, unknown, and malformed registry entries fail-closed', () => {
		expect(() => createExporterRegistry([registryEntry(), registryEntry()])).toThrow(RangeError);
		expect(() => Reflect.apply(createExporterRegistry, undefined, [[registryEntry({ format: 'rtf' })]])).toThrow(
			RangeError
		);
		expect(() => Reflect.apply(createExporterRegistry, undefined, [[registryEntry({ mediaType: 'application/pdf' })]])).toThrow(
			RangeError
		);
		expect(() => Reflect.apply(createExporterRegistry, undefined, [[registryEntry({ renderer: {} })]])).toThrow(
			RangeError
		);
		expect(() => Reflect.apply(createExporterRegistry, undefined, [[registryEntry({
			capabilities: [
				{ kind: 'text', level: 'exact' },
				{ kind: 'text', level: 'approximate' }
			]
		})]])).toThrow(RangeError);
		expect(() => Reflect.apply(createExporterRegistry, undefined, [[registryEntry({
			capabilities: [{ kind: 'future', level: 'exact' }]
		})]])).toThrow(RangeError);
	});

	test('delegates to a registered Profile exporter without exposing registration at runtime', () => {
		const exportSpy = vi.fn(() => createExportSuccess({ output: '# ready', mediaType: 'text/markdown' }));
		const renderer: ProfileExporter = { export: exportSpy };
		const registry: ExporterRegistry = createExporterRegistry([registryEntry({ renderer })]);
		const profile = validatedProfile();
		const options = { common: { includeFrontmatter: true } };
		const lookup = registry.lookup('commonmark');
		expect(lookup.status).toBe('found');
		if (lookup.status !== 'found' || lookup.exporter.renderer === null) return;
		expect(lookup.exporter.renderer).not.toBe(renderer);
		expect(Object.isFrozen(lookup.exporter.renderer)).toBe(true);
		expect(Object.isFrozen(renderer)).toBe(false);
		renderer.export = vi.fn(() => createExportSuccess({ output: 'tampered', mediaType: 'text/markdown' }));

		const result = runRegisteredExporter(registry, profile, 'commonmark', options);

		expect(result).toEqual({
			status: 'success',
			output: '# ready',
			mediaType: 'text/markdown',
			diagnostics: [],
			capabilities: { entries: [] }
		});
		expect(exportSpy).toHaveBeenCalledOnce();
		expect(exportSpy).toHaveBeenCalledWith(profile, 'commonmark', options);
	});
});

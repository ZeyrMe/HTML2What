import { describe, expect, test } from 'vitest';
import {
	classifyVersionChange,
	classifyVersionChanges,
	type VersionChange
} from '../../src/public/compatibility/classifier';

function change(kind: VersionChange['kind']): VersionChange {
	return { kind, detail: kind };
}

describe('RFC-5303 Story B version change classifier', () => {
	test('uses the explicit compatibility table for patch, minor, and major changes', () => {
		expect(classifyVersionChange(change('documentation'))).toMatchObject({ impact: 'patch' });
		expect(classifyVersionChange(change('profile-field-add-optional'))).toMatchObject({ impact: 'minor' });
		expect(classifyVersionChange(change('exporter-add'))).toMatchObject({ impact: 'minor' });
		expect(classifyVersionChange(change('profile-kind-remove'))).toMatchObject({ impact: 'major' });
		expect(classifyVersionChange(change('profile-field-remove'))).toMatchObject({ impact: 'major' });
		expect(classifyVersionChange(change('default-output-change'))).toMatchObject({ impact: 'major' });
		expect(classifyVersionChange(change('handler-params-required'))).toMatchObject({ impact: 'major' });
	});

	test('aggregates the highest required bump and never guesses unknown changes as patch', () => {
		const minor = classifyVersionChanges([change('documentation'), change('profile-field-add-optional')]);
		expect(minor).toMatchObject({ impact: 'minor', release: 'minor' });
		const major = classifyVersionChanges([change('exporter-add'), change('handler-abi-change')]);
		expect(major).toMatchObject({ impact: 'major', release: 'major' });
		const unknown = classifyVersionChange({ kind: 'future-change', detail: 'future' } as VersionChange);
		expect(unknown).toMatchObject({ impact: 'major', releaseRequired: true });
	});

	test('does not classify TypeScript-only additions as the sole compatibility signal', () => {
		const result = classifyVersionChanges([change('type-only-addition'), change('default-output-change')]);
		expect(result.impact).toBe('major');
		expect(result.reasons).toEqual(expect.arrayContaining([
			'external default output changed'
		]));
	});
});

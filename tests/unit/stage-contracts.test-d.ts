import type {
	ExportedOutput,
	FilteredContent,
	LocatedContent,
	NormalizedContent,
	RecoveredContent
} from '../../src/core/pipeline/contracts';

interface FakeElement {
	readonly tagName: string;
}

declare const located: LocatedContent<FakeElement>;
declare const recovered: RecoveredContent<FakeElement>;
declare const filtered: FilteredContent<FakeElement>;
declare const normalized: NormalizedContent;

// @ts-expect-error A find result cannot be consumed as recovered content.
const invalidRecovered: RecoveredContent<FakeElement> = located;
// @ts-expect-error A recover result cannot be consumed as filtered content.
const invalidFiltered: FilteredContent<FakeElement> = recovered;
// @ts-expect-error A filter result cannot be consumed as normalized content.
const invalidNormalized: NormalizedContent = filtered;
// @ts-expect-error A normalized result cannot be consumed as exported output.
const invalidExported: ExportedOutput = normalized;

void invalidRecovered;
void invalidFiltered;
void invalidNormalized;
void invalidExported;

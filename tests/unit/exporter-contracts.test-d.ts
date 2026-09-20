import type { NormalizedHtml } from '../../src/exporters/contracts';
import { createNormalizedHtml } from '../../src/exporters/contracts';

const normalized: NormalizedHtml = createNormalizedHtml('<article></article>');
void normalized;

// @ts-expect-error Plain strings must not satisfy the normalized HTML brand.
const invalid: NormalizedHtml = '<article></article>';
void invalid;

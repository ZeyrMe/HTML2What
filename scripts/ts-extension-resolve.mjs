/**
 * Dev-only Node loader hook: resolve extensionless relative TypeScript
 * imports (e.g. `./evidence-reader`) to their `.ts` files when running the
 * type-stripping self-check scripts (`scripts/selfcheck-*.ts`).
 *
 * Production sources keep plain extensionless specifiers (root tsconfig),
 * so the runtime chain inside `src/handlers/math/` needs this hook only
 * under `node --experimental-strip-types`.
 *
 * Usage: node --import ./scripts/ts-extension-resolve.mjs scripts/selfcheck-math-handler.ts
 */

import { register } from 'node:module';
import { pathToFileURL } from 'node:url';

register(new URL('./ts-extension-hooks.mjs', import.meta.url));
void pathToFileURL;

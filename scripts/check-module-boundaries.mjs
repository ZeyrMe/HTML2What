// RFC-2301 Story C — exporter module-boundary gate.
//
// Parses every TypeScript file under <source-root>/exporters with the real
// TypeScript AST and rejects module specifiers that leave the exporter
// boundary. Exporters may only see normalized input and export options, so
// the only legal dependencies are:
//
//   - modules inside exporters/ itself (e.g. `./contracts`,
//     `../exporters/contracts`), and
//   - the `profile/*` data model referenced type-only by the P5 contract
//     and validation boundary (`import type` / `export type { ... } from`
//     only — any runtime reference, including `import 'mod'`, `require()`
//     or dynamic `import()`, is rejected).
//
// Everything else is forbidden: dom, removals, elements, extractors, rules,
// stages, find/filter/source and any other page-understanding or engine
// module, imports that escape the source root, and bare package specifiers
// (exporters must stay portable and DOM-free).
//
// The gate never matches directory names in comments or plain strings: only
// real module specifiers from ImportDeclaration / ExportDeclaration /
// ImportEqualsDeclaration (plus dynamic `import()` and `require()` calls)
// survive `ts.createSourceFile` parsing, so it cannot be bypassed by hiding
// or faking text around the import.
//
// Usage:
//   node scripts/check-module-boundaries.mjs              # scan <repo>/src
//   node scripts/check-module-boundaries.mjs --root DIR   # scan DIR/exporters
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const exporterDirectoryName = 'exporters';

// Non-exporter modules an exporter may reference at runtime, as
// extension-stripped paths relative to the source root. RFC-6101 Story C
// deleted the legacy markdown renderer, so this set is empty: exporters
// depend on nothing outside `exporters/` at runtime.
const runtimeAllowedModules = new Set();

// Modules an exporter may reference type-only: the DOM-free profile data
// model the P5 contract (RFC-5101 Story A) names — the node-kind closed
// set and the behavior fallback strategy — plus the RFC-5101 Story B
// validation boundary (`profile/validation/validated-profile`), from which the
// contract re-exports only the opaque `ValidatedDocumentProfile` brand
// type. Only `import type { ... } from` (or an all-type inline
// `import { type A } from`) and `export type { ... } from` count as
// type-only; any runtime reference to these modules is rejected so the
// exporter boundary stays runtime-import-free of the engine.
const typeOnlyAllowedModules = new Set([
	'profile/document',
	'profile/nodes',
	'profile/behaviors/types',
	'profile/validation/validated-profile'
]);

// Page-understanding module roots that must never cross the export boundary.
// `find`/`filter` currently live under stages/ but are listed for the target
// layout too.
const pageUnderstandingRoots = new Set([
	'dom',
	'removals',
	'elements',
	'extractors',
	'rules',
	'stages',
	'find',
	'filter',
	'source',
	'sources'
]);

const violations = [];

function usage() {
	console.error('Usage: node scripts/check-module-boundaries.mjs [--root <source-root>]');
}

function parseRootArgument(argv) {
	for (let index = 0; index < argv.length; index++) {
		const argument = argv[index];
		if (argument === '--root') {
			const value = argv[index + 1];
			if (value === undefined) {
				console.error('Missing <directory> value for --root.');
				usage();
				process.exit(1);
			}
			return value;
		}
		if (argument.startsWith('--root=')) {
			return argument.slice('--root='.length);
		}
		console.error(`Unknown argument '${argument}'.`);
		usage();
		process.exit(1);
	}
	return null;
}

/** True when `candidate` is `parent` itself or nested inside it. */
function isWithinDirectory(parent, candidate) {
	const relative = path.relative(parent, candidate);
	if (path.isAbsolute(relative)) return false;
	return relative !== '..' && !relative.startsWith(`..${path.sep}`);
}

function stripModuleExtension(value) {
	return value.replace(/\.(d\.ts|mts|cts|tsx|ts)$/, '');
}

/** Extension-stripped POSIX key of `absolutePath` relative to `sourceRoot`. */
function moduleKey(absolutePath, sourceRoot) {
	return stripModuleExtension(path.relative(sourceRoot, absolutePath).split(path.sep).join('/'));
}

function typeScriptFiles(root) {
	return fs.readdirSync(root, { withFileTypes: true }).flatMap(entry => {
		if (entry.name === 'node_modules' || entry.name === 'dist') return [];
		const entryPath = path.join(root, entry.name);
		if (entry.isDirectory()) return typeScriptFiles(entryPath);
		return entry.isFile() && /\.tsx?$/.test(entry.name) ? [entryPath] : [];
	});
}

function location(sourceFile, node) {
	const { line, character } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
	return `${sourceFile.fileName}:${line + 1}:${character + 1}`;
}

/**
 * True when an ImportDeclaration pulls no runtime value from its module:
 * `import type { ... } from`, `import type 'mod'`, or an import whose named
 * specifiers are all inline-typed (`import { type A, type B } from`).
 * Side-effect imports and namespace imports are runtime references.
 */
function isTypeOnlyImportDeclaration(node) {
	const clause = node.importClause;
	if (clause === undefined) return false;
	if (clause.isTypeOnly === true) return true;
	const namedBindings = clause.namedBindings;
	if (namedBindings !== undefined && ts.isNamedImports(namedBindings)) {
		return namedBindings.elements.every(element => element.isTypeOnly === true);
	}
	return false;
}

/**
 * True when a module reference carries no runtime dependency on the target:
 * type-only import/export declarations only. `require()` calls, dynamic
 * `import()` calls, and `import x = require('mod')` without the `type`
 * modifier are always runtime references.
 */
function isTypeOnlyReference(node) {
	if (ts.isImportTypeNode(node)) return !node.isTypeOf;
	if (ts.isImportDeclaration(node)) return isTypeOnlyImportDeclaration(node);
	if (ts.isExportDeclaration(node) && node.moduleSpecifier !== undefined) {
		return node.isTypeOnly === true;
	}
	if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
		return node.isTypeOnly === true;
	}
	return false;
}

/**
 * Collect every real module-specifier string literal in the file, paired
 * with the owning declaration/call node so the gate can tell type-only
 * references from runtime ones.
 */
function moduleReferenceNodes(sourceFile) {
	const references = [];

	function record(owner, specifier) {
		if (ts.isStringLiteral(specifier)) references.push({ owner, specifier });
	}

	function visit(node) {
		if (ts.isImportDeclaration(node)) {
			record(node, node.moduleSpecifier);
		} else if (ts.isExportDeclaration(node) && node.moduleSpecifier !== undefined) {
			record(node, node.moduleSpecifier);
		} else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
			record(node, node.moduleReference.expression);
		} else if (ts.isCallExpression(node)) {
			const isDynamicImport = node.expression.kind === ts.SyntaxKind.ImportKeyword;
			const isRequireCall = ts.isIdentifier(node.expression) && node.expression.text === 'require';
			if ((isDynamicImport || isRequireCall) && node.arguments.length === 1) {
				record(node, node.arguments[0]);
			}
		} else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
			record(node, node.argument.literal);
		}
		ts.forEachChild(node, visit);
	}

	visit(sourceFile);
	return references;
}

function describeForbiddenTarget(resolved, sourceRoot) {
	const relative = path.relative(sourceRoot, resolved);
	if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
		return 'module outside the exporter source root';
	}
	const firstSegment = stripModuleExtension(relative.split(path.sep)[0] ?? relative);
	if (pageUnderstandingRoots.has(firstSegment)) {
		return `page-understanding module '${firstSegment}'`;
	}
	return `non-allowlisted module '${firstSegment}'`;
}

const rootArgument = parseRootArgument(process.argv.slice(2));
const sourceRoot = path.resolve(rootArgument ?? path.join(repoRoot, 'src'));
const exportersDirectory = path.join(sourceRoot, exporterDirectoryName);

if (!fs.existsSync(exportersDirectory) || !fs.statSync(exportersDirectory).isDirectory()) {
	console.error(`Module-boundary gate failed: exporters directory not found at ${exportersDirectory}.`);
	process.exit(1);
}

const exporterFiles = typeScriptFiles(exportersDirectory);
for (const fileName of exporterFiles) {
	const sourceFile = ts.createSourceFile(fileName, fs.readFileSync(fileName, 'utf8'), ts.ScriptTarget.Latest, true);
	for (const { owner, specifier } of moduleReferenceNodes(sourceFile)) {
		const moduleName = specifier.text;
		if (!moduleName.startsWith('.')) {
			violations.push(`${location(sourceFile, specifier)} forbidden exporter import '${moduleName}' (bare package specifier)`);
			continue;
		}
		const resolved = path.resolve(path.dirname(fileName), moduleName);
		if (isWithinDirectory(exportersDirectory, resolved)) continue;
		const key = moduleKey(resolved, sourceRoot);
		if (runtimeAllowedModules.has(key)) continue;
		if (typeOnlyAllowedModules.has(key)) {
			if (isTypeOnlyReference(owner)) continue;
			violations.push(
				`${location(sourceFile, specifier)} runtime reference to type-only-allowlisted module '${moduleName}' (use a type-only import or export)`
			);
			continue;
		}
		violations.push(
			`${location(sourceFile, specifier)} forbidden exporter import '${moduleName}' (${describeForbiddenTarget(resolved, sourceRoot)})`
		);
	}
}

// Profile contracts and validation must not depend on the API or exporters,
// even through types. Otherwise the branded input and its consumer form a cycle.
const profileDirectory = path.join(sourceRoot, 'profile');
const profileFiles = fs.existsSync(profileDirectory) ? typeScriptFiles(profileDirectory) : [];
const profileAllowedRoots = new Set(['profile', 'diagnostics']);
for (const fileName of profileFiles) {
	const sourceFile = ts.createSourceFile(fileName, fs.readFileSync(fileName, 'utf8'), ts.ScriptTarget.Latest, true);
	for (const { specifier } of moduleReferenceNodes(sourceFile)) {
		const moduleName = specifier.text;
		const resolved = path.resolve(path.dirname(fileName), moduleName);
		const root = moduleKey(resolved, sourceRoot).split('/')[0];
		if (!moduleName.startsWith('.') || !profileAllowedRoots.has(root)) {
			violations.push(`${location(sourceFile, specifier)} forbidden Profile import '${moduleName}' (keep Profile independent of consumers)`);
		}
	}
}

if (violations.length > 0) {
	console.error(`RFC-2301 module-boundary gate failed with ${violations.length} forbidden module reference(s):`);
	console.error(violations.join('\n'));
	process.exit(1);
}

console.log(
	`RFC-2301 module-boundary gate passed: ${exporterFiles.length} exporter file(s) stay within exporters/ plus the allowlisted dependencies (profile/* type-only); ${profileFiles.length} Profile file(s) remain independent of consumers.`
);

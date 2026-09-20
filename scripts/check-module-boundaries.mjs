// RFC-2301 Story C — exporter module-boundary gate.
//
// Parses every TypeScript file under <source-root>/exporters with the real
// TypeScript AST and rejects module specifiers that leave the exporter
// boundary. Exporters may only see normalized input and export options, so
// the only legal dependencies are:
//
//   - modules inside exporters/ itself (e.g. `./contracts`,
//     `../exporters/contracts`), and
//   - the explicitly allowlisted external dependency `markdown` (the wrapped
//     legacy renderer used by the markdown adapter).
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

// Non-exporter modules an exporter may still depend on, as extension-stripped
// paths relative to the source root. `markdown` is the wrapped renderer the
// legacy markdown adapter (Story B) is allowed to call into.
const allowedExternalModules = new Set(['markdown']);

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

/** Collect every real module-specifier string literal in the file. */
function moduleSpecifierNodes(sourceFile) {
	const specifiers = [];

	function record(node) {
		if (ts.isStringLiteral(node)) specifiers.push(node);
	}

	function visit(node) {
		if (ts.isImportDeclaration(node)) {
			record(node.moduleSpecifier);
		} else if (ts.isExportDeclaration(node) && node.moduleSpecifier !== undefined) {
			record(node.moduleSpecifier);
		} else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
			record(node.moduleReference.expression);
		} else if (ts.isCallExpression(node)) {
			const isDynamicImport = node.expression.kind === ts.SyntaxKind.ImportKeyword;
			const isRequireCall = ts.isIdentifier(node.expression) && node.expression.text === 'require';
			if ((isDynamicImport || isRequireCall) && node.arguments.length === 1) {
				record(node.arguments[0]);
			}
		}
		ts.forEachChild(node, visit);
	}

	visit(sourceFile);
	return specifiers;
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
	for (const specifier of moduleSpecifierNodes(sourceFile)) {
		const moduleName = specifier.text;
		if (!moduleName.startsWith('.')) {
			violations.push(`${location(sourceFile, specifier)} forbidden exporter import '${moduleName}' (bare package specifier)`);
			continue;
		}
		const resolved = path.resolve(path.dirname(fileName), moduleName);
		if (isWithinDirectory(exportersDirectory, resolved)) continue;
		if (allowedExternalModules.has(moduleKey(resolved, sourceRoot))) continue;
		violations.push(
			`${location(sourceFile, specifier)} forbidden exporter import '${moduleName}' (${describeForbiddenTarget(resolved, sourceRoot)})`
		);
	}
}

if (violations.length > 0) {
	console.error(`RFC-2301 module-boundary gate failed with ${violations.length} forbidden exporter import(s):`);
	console.error(violations.join('\n'));
	process.exit(1);
}

console.log(
	`RFC-2301 module-boundary gate passed: ${exporterFiles.length} exporter file(s) import only exporters/contracts and allowlisted dependencies.`
);

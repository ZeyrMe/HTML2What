import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import ts from 'typescript';

const sourceRoot = 'src';
const concreteDomPackages = new Set(['linkedom', 'jsdom', 'happy-dom']);
const concreteDomAdapters = new Set(['src/utils/linkedom-compat.ts']);
const forbiddenGlobals = new Set(['window', 'document', 'DOMParser']);
const violations = [];

function sourceFiles(root) {
	return fs.readdirSync(root, { withFileTypes: true }).flatMap(entry => {
		const filePath = path.join(root, entry.name);
		if (entry.isDirectory()) return sourceFiles(filePath);
		return entry.isFile() && /\.tsx?$/.test(entry.name) ? [filePath] : [];
	});
}

function location(sourceFile, node) {
	const { line, character } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
	return `${sourceFile.fileName}:${line + 1}:${character + 1}`;
}

function isPropertyName(node) {
	return node.parent && (
		(ts.isPropertyAccessExpression(node.parent) && node.parent.name === node) ||
		(ts.isPropertyAssignment(node.parent) && node.parent.name === node) ||
		(ts.isMethodDeclaration(node.parent) && node.parent.name === node)
	);
}

function isHostGlobal(checker, node) {
	if (isPropertyName(node)) {
		return ts.isPropertyAccessExpression(node.parent) &&
			node.parent.expression.getText() === 'globalThis';
	}

	const symbol = checker.getSymbolAtLocation(node);
	if (!symbol) return true;
	const declarations = symbol.getDeclarations() ?? [];
	return declarations.length > 0 && declarations.every(declaration => declaration.getSourceFile().isDeclarationFile);
}

function visit(checker, sourceFile, node) {
	if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
		const moduleName = node.moduleSpecifier.text;
		const relativeFileName = path.relative(process.cwd(), sourceFile.fileName);
		if (concreteDomPackages.has(moduleName) && !concreteDomAdapters.has(relativeFileName)) {
			violations.push(`${location(sourceFile, node)} concrete DOM import '${moduleName}'`);
		}
	}

	if (ts.isIdentifier(node) && forbiddenGlobals.has(node.text) && isHostGlobal(checker, node)) {
		violations.push(`${location(sourceFile, node)} host global '${node.text}'`);
	}

	if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.InstanceOfKeyword) {
		const right = node.right.getText(sourceFile);
		if (/^(Node|Element|HTMLElement|Document|DOMParser)$/.test(right)) {
			violations.push(`${location(sourceFile, node)} DOM constructor instanceof '${right}'`);
		}
	}

	ts.forEachChild(node, child => visit(checker, sourceFile, child));
}

const fileNames = sourceFiles(sourceRoot);
const program = ts.createProgram(fileNames, {
	lib: ['lib.dom.d.ts', 'lib.es2019.d.ts'],
	module: ts.ModuleKind.CommonJS,
	target: ts.ScriptTarget.ES2019,
});
const checker = program.getTypeChecker();
for (const fileName of fileNames) {
	const sourceFile = program.getSourceFile(fileName);
	if (sourceFile) visit(checker, sourceFile, sourceFile);
}

if (violations.length > 0) {
	console.error(`DOM-boundary gate failed with ${violations.length} violation(s):`);
	console.error(violations.join('\n'));
	process.exit(1);
}

console.log('DOM-boundary gate passed: no concrete DOM leakage or host-global dependency.');

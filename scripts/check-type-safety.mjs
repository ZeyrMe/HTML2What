import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import ts from 'typescript';

const roots = ['src', 'tests', 'website/src'];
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

function visit(sourceFile, node) {
	if (node.kind === ts.SyntaxKind.AnyKeyword) {
		violations.push(`${location(sourceFile, node)} explicit any`);
	}

	if (ts.isAsExpression(node) || ts.isTypeAssertionExpression(node)) {
		const expression = node.expression;
		if (ts.isAsExpression(expression) || ts.isTypeAssertionExpression(expression)) {
			violations.push(`${location(sourceFile, node)} nested type assertion`);
		}
	}

	if (ts.isNonNullExpression(node) && (sourceFile.fileName.startsWith('src/') || sourceFile.fileName.startsWith('website/src/'))) {
		violations.push(`${location(sourceFile, node)} non-null assertion in production code`);
	}

	ts.forEachChild(node, child => visit(sourceFile, child));
}

for (const fileName of roots.flatMap(sourceFiles)) {
	const text = fs.readFileSync(fileName, 'utf8');
	const sourceFile = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true);
	visit(sourceFile, sourceFile);

	for (const match of text.matchAll(/@ts-ignore\b/g)) {
		const position = sourceFile.getLineAndCharacterOfPosition(match.index);
		violations.push(`${fileName}:${position.line + 1}:${position.character + 1} @ts-ignore`);
	}
}

if (violations.length > 0) {
	console.error(`Type-safety gate failed with ${violations.length} violation(s):`);
	console.error(violations.join('\n'));
	process.exit(1);
}

console.log('Type-safety gate passed: no explicit any, nested assertions, @ts-ignore, or production non-null assertions.');

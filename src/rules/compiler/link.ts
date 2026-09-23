/**
 * RFC-4302 Story B — static linking compiler: rule package + published
 * handler registry manifest → linked compile unit.
 *
 * This is the trust boundary where declarative rule data is *resolved*, not
 * executed:
 * - every selector string in the schema-declared selector fields
 *   (`selectors.content` / `selectors.removeExact` / `selectors.removePartial`
 *   and the `match.dom` selector lists) is parsed by the structured
 *   selector parser — invalid, empty, or executable-ish selectors are
 *   rejected as frozen error data;
 * - every handler reference is statically linked against the registry
 *   manifest: dangling ids, non-SemVer or caret-incompatible versions, and
 *   params that violate the handler's published schema are rejected;
 * - the registry manifest itself is re-validated from `unknown` (unknown
 *   fields, functions, duplicate ids, dangling dependency ids, and
 *   dependency cycles are all rejected, because the linker trusts no types.
 *
 * The linker never instantiates a handler, never imports handler code, never
 * touches the DOM, the network, or any host global. Results (and errors) are
 * deeply frozen plain data; error traversal order is fixed (canonical rule
 * id order, then the fixed selector-field order, then the handler
 * reference), so identical inputs produce identical outputs.
 *
 * Out of scope (Story C): duplicate-id tolerance, exclusion cycles,
 * intentional overrides, conflict graphs.
 *
 * Module constraints:
 * - Pure and DOM-free; imports only from pure `src/rules/schema`,
 *   `src/handlers` validation/contract modules, the pure compatibility gate,
 *   and this directory.
 * - No `any`, no type-escape assertions, no non-null assertions.
 * - Total: never throws.
 */

import { validateHandlerParams, validateHandlerParamsSchema } from '../../handlers/validation';
import type { HandlerStage } from '../../handlers/contracts';
import { checkRulePackageCompatibility } from '../../compatibility/gate';
import {
	CURRENT_COMPATIBILITY_MANIFEST
} from '../../compatibility/manifest';
import type { CompatibilityManifest } from '../../compatibility/manifest';
import { compileRulePackage } from './compile';
import { parseSelector } from './selector-parser';
import type { ParsedSelectorList } from './selector-parser';
import { parseSemverVersion, satisfiesCaret } from './semver';
import type {
	HandlerManifestEntry,
	HandlerRegistryManifest,
	LinkedCompileUnit,
	LinkedHandlerBinding,
	LinkedRuleEntry,
	LinkedRuleSelectors,
	LinkError,
	LinkResult,
	RegistryManifestError,
	RegistryManifestResult
} from './linking-contracts';
import {
	HANDLER_MANIFEST_ENTRY_FIELDS,
	REGISTRY_MANIFEST_FIELDS
} from './linking-contracts';

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

function asRecord(value: unknown): Record<string, unknown> | undefined {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) {
		return undefined;
	}
	return value as Record<string, unknown>;
}

/** `namespace.name` id format shared by rules and handlers. */
const ID_PATTERN = /^[a-z][a-z0-9-]*\.[a-z][a-z0-9-]*$/;

/** Closed handler stages (RFC-4201 ABI). */
const HANDLER_STAGES: ReadonlySet<string> = new Set(['recover', 'normalize']);

function linkFail(
	reason: LinkError['reason'],
	extra?: {
		field?: string;
		index?: number;
		id?: string;
		cause?: LinkError['cause'];
	}
): { ok: false; error: LinkError } {
	return {
		ok: false,
		error: Object.freeze({
			reason,
			...(extra !== undefined && extra.field !== undefined ? { field: extra.field } : {}),
			...(extra !== undefined && extra.index !== undefined ? { index: extra.index } : {}),
			...(extra !== undefined && extra.id !== undefined ? { id: extra.id } : {}),
			...(extra !== undefined && extra.cause !== undefined ? { cause: extra.cause } : {})
		})
	};
}

function registryFail(
	reason: RegistryManifestError['reason'],
	extra?: {
		field?: string;
		index?: number;
		id?: string;
		cause?: RegistryManifestError['cause'];
		cycle?: readonly string[];
	}
): { ok: false; error: RegistryManifestError } {
	return {
		ok: false,
		error: Object.freeze({
			reason,
			...(extra !== undefined && extra.field !== undefined ? { field: extra.field } : {}),
			...(extra !== undefined && extra.index !== undefined ? { index: extra.index } : {}),
			...(extra !== undefined && extra.id !== undefined ? { id: extra.id } : {}),
			...(extra !== undefined && extra.cause !== undefined ? { cause: extra.cause } : {}),
			...(extra !== undefined && extra.cycle !== undefined
				? { cycle: Object.freeze([...extra.cycle]) }
				: {})
		})
	};
}

// ---------------------------------------------------------------------------
// Registry manifest constructor
// ---------------------------------------------------------------------------

/**
 * Construct a frozen {@link HandlerRegistryManifest} from `unknown` input.
 * Rejects unknown fields, non-data values, malformed ids/versions/stages,
 * invalid params schemas, duplicate handler ids, dependencies naming
 * handlers that are not published in the same manifest, and dependency
 * cycles (reported with the normalized cycle path). Entries are sorted
 * by id in code-unit order. Never throws.
 */
export function createHandlerRegistryManifest(input: unknown): RegistryManifestResult {
	try {
		return createRegistryManifestUnchecked(input);
	} catch {
		return registryFail('not-an-object');
	}
}

function validateDependencyList(
	value: unknown,
	field: string
): { ok: true; value: readonly string[] } | { ok: false; error: RegistryManifestError } {
	if (!Array.isArray(value)) {
		return registryFail('not-a-string-list', { field });
	}
	for (let i = 0; i < value.length; i++) {
		const item: unknown = value[i];
		if (typeof item !== 'string' || item === '') {
			return registryFail('not-a-string-list', { field: `${field}[${i}]` });
		}
	}
	return { ok: true, value: Object.freeze([...value]) };
}

/**
 * Detect a dependency cycle among manifest entries (RFC-4202). Returns the
 * normalized cycle (rotated so its lexicographically smallest id comes
 * first, closed by repeating the first id) or `undefined` when the graph is
 * acyclic. Iterative DFS in input-entry order: deterministic, no recursion,
 * never throws. Self-dependencies (`a` depends on `a`) are cycles too — they
 * resolve to a known id, so only this check catches them.
 */
function findDependencyCycle(
	entries: readonly HandlerManifestEntry[]
): readonly string[] | undefined {
	const dependenciesOf = new Map<string, readonly string[]>();
	for (const entry of entries) {
		dependenciesOf.set(entry.id, entry.dependencies ?? []);
	}
	// 0 = unvisited, 1 = on the current path, 2 = finished.
	const state = new Map<string, number>();
	for (const entry of entries) {
		if (state.get(entry.id) !== undefined) {
			continue;
		}
		// Stack of [id, next-dependency-index] frames.
		const stack: Array<[string, number]> = [[entry.id, 0]];
		state.set(entry.id, 1);
		while (stack.length > 0) {
			const frame = stack[stack.length - 1];
			if (frame === undefined) {
				break;
			}
			const id = frame[0];
			const deps = dependenciesOf.get(id) ?? [];
			if (frame[1] >= deps.length) {
				state.set(id, 2);
				stack.pop();
				continue;
			}
			const dependency = deps[frame[1]];
			frame[1] += 1;
			if (dependency === undefined) {
				continue;
			}
			const dependencyState = state.get(dependency);
			if (dependencyState === 1) {
				// Back edge: reconstruct the cycle from the stack frames.
				const path: string[] = [];
				for (let i = 0; i < stack.length; i++) {
					const frameId = stack[i]?.[0];
					if (frameId === undefined) {
						break;
					}
					if (frameId === dependency) {
						path.push(...stack.slice(i).map((item) => item[0]));
						break;
					}
				}
				if (path.length === 0) {
					path.push(id);
				}
				const rotated = rotateToSmallest(path);
				return Object.freeze([...rotated, rotated[0] ?? dependency]);
			}
			if (dependencyState === undefined) {
				state.set(dependency, 1);
				stack.push([dependency, 0]);
			}
		}
	}
	return undefined;
}

/** Rotate a cycle so its lexicographically smallest member comes first. */
function rotateToSmallest(cycle: readonly string[]): string[] {
	let smallest = 0;
	for (let i = 1; i < cycle.length; i++) {
		const current = cycle[i];
		const best = cycle[smallest];
		if (current !== undefined && best !== undefined && current < best) {
			smallest = i;
		}
	}
	return [...cycle.slice(smallest), ...cycle.slice(0, smallest)];
}

function createRegistryManifestUnchecked(input: unknown): RegistryManifestResult {
	const record = asRecord(input);
	if (record === undefined) {
		return registryFail('not-an-object');
	}
	for (const key of Object.keys(record)) {
		if (!REGISTRY_MANIFEST_FIELDS.has(key)) {
			return registryFail('undeclared-field', { field: key });
		}
	}

	const rawHandlers: unknown = record['handlers'];
	if (rawHandlers === undefined) {
		return registryFail('missing-handlers', { field: 'handlers' });
	}
	if (!Array.isArray(rawHandlers)) {
		return registryFail('not-a-list', { field: 'handlers' });
	}

	const entries: HandlerManifestEntry[] = [];
	const seen = new Map<string, number>();
	for (let i = 0; i < rawHandlers.length; i++) {
		const entry = asRecord(rawHandlers[i]);
		if (entry === undefined) {
			return registryFail('not-an-object', { field: `handlers[${i}]`, index: i });
		}
		for (const key of Object.keys(entry)) {
			if (!HANDLER_MANIFEST_ENTRY_FIELDS.has(key)) {
				return registryFail('undeclared-field', {
					field: `handlers[${i}].${key}`,
					index: i
				});
			}
		}

		const id = entry['id'];
		if (typeof id !== 'string') {
			return registryFail('not-a-string', { field: `handlers[${i}].id`, index: i });
		}
		if (id === '') {
			return registryFail('empty-id', { field: `handlers[${i}].id`, index: i });
		}
		if (!ID_PATTERN.test(id)) {
			return registryFail('invalid-id-format', { field: `handlers[${i}].id`, index: i });
		}
		const earlierIndex = seen.get(id);
		if (earlierIndex !== undefined) {
			return registryFail('duplicate-handler-id', {
				field: `handlers[${i}].id`,
				index: i,
				id
			});
		}
		seen.set(id, i);

		const version = entry['version'];
		if (typeof version !== 'string' || version === '') {
			return registryFail('not-a-string', {
				field: `handlers[${i}].version`,
				index: i
			});
		}
		if (parseSemverVersion(version) === undefined) {
			return registryFail('not-semver', {
				field: `handlers[${i}].version`,
				index: i
			});
		}

		let stage: HandlerStage | undefined;
		const rawStage: unknown = entry['stage'];
		if (rawStage !== undefined) {
			if (
				typeof rawStage !== 'string' ||
				!HANDLER_STAGES.has(rawStage)
			) {
				return registryFail('unknown-stage', {
					field: `handlers[${i}].stage`,
					index: i
				});
			}
			stage = rawStage as HandlerStage;
		}

		let paramsSchema: HandlerManifestEntry['paramsSchema'];
		const rawSchema: unknown = entry['paramsSchema'];
		if (rawSchema !== undefined) {
			const schemaResult = validateHandlerParamsSchema(rawSchema);
			if (!schemaResult.ok) {
				return registryFail('invalid-params-schema', {
					field: `handlers[${i}].paramsSchema`,
					index: i,
					cause: schemaResult.error
				});
			}
			paramsSchema = schemaResult.value;
		}

		let dependencies: readonly string[] | undefined;
		const rawDependencies: unknown = entry['dependencies'];
		if (rawDependencies !== undefined) {
			const dependenciesResult = validateDependencyList(
				rawDependencies,
				`handlers[${i}].dependencies`
			);
			if (!dependenciesResult.ok) {
				return registryFail(dependenciesResult.error.reason, {
					field: dependenciesResult.error.field,
					index: i
				});
			}
			dependencies = dependenciesResult.value;
		}

		entries.push(
			Object.freeze({
				id,
				version,
				...(stage !== undefined ? { stage } : {}),
				...(paramsSchema !== undefined ? { paramsSchema } : {}),
				...(dependencies !== undefined ? { dependencies } : {})
			})
		);
	}

	// Dependencies must resolve inside the same manifest: a dangling
	// dependency is a registry build error, never silently ignored.
	for (let i = 0; i < entries.length; i++) {
		const entry = entries[i];
		if (entry === undefined) {
			continue;
		}
		const dependencies = entry.dependencies;
		if (dependencies === undefined) {
			continue;
		}
		for (let j = 0; j < dependencies.length; j++) {
			const dependency = dependencies[j];
			if (dependency === undefined) {
				continue;
			}
			if (!seen.has(dependency)) {
				return registryFail('unknown-handler-dependency', {
					field: `handlers[${i}].dependencies[${j}]`,
					index: i,
					id: dependency
				});
			}
		}
	}

	// Dependency cycles are a registry build failure (RFC-4202): no
	// topological order exists, so the manifest must be rejected with the
	// normalized cycle path. Deterministic: entries are visited in input
	// order and the cycle is rotated so its smallest id comes first.
	const cycle = findDependencyCycle(entries);
	if (cycle !== undefined) {
		return registryFail('dependency-cycle', { id: cycle[0], cycle });
	}

	// Canonical order: id in code-unit order, independent of registration.
	entries.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

	return {
		ok: true,
		value: Object.freeze({ handlers: Object.freeze(entries) })
	};
}

// ---------------------------------------------------------------------------
// Selector linking
// ---------------------------------------------------------------------------

/**
 * Parse every declared selector of one rule, in fixed field order, into a
 * frozen record of parsed lists. Declaration order inside a list is kept
 * (it is semantic); parse failures are reported with the exact field path.
 */
function linkRuleSelectors(
	ruleFieldPath: string,
	selectorLists: ReadonlyArray<
		readonly [field: string, values: readonly string[] | undefined]
	>
): { ok: true; value: LinkedRuleSelectors } | { ok: false; error: LinkError } {
	let selectors: LinkedRuleSelectors = Object.freeze({});
	for (const pair of selectorLists) {
		const field = pair[0];
		const values = pair[1];
		if (values === undefined) {
			continue;
		}
		const parsed: ParsedSelectorList[] = [];
		for (let j = 0; j < values.length; j++) {
			const selector = values[j];
			if (selector === undefined) {
				continue;
			}
			const result = parseSelector(selector);
			if (!result.ok) {
				return linkFail('invalid-selector', {
					field: `${ruleFieldPath}.${field}[${j}]`,
					index: j,
					cause: result.error
				});
			}
			parsed.push(result.value);
		}
		selectors = Object.freeze({
			...selectors,
			[field]: Object.freeze(parsed)
		});
	}
	return { ok: true, value: selectors };
}

// ---------------------------------------------------------------------------
// Handler linking
// ---------------------------------------------------------------------------

function linkHandlerReference(
	ruleFieldPath: string,
	rule: { readonly id: string; readonly handler?: { readonly id: string; readonly version: string; readonly params?: Readonly<Record<string, string | number | boolean>> } },
	registry: ReadonlyMap<string, HandlerManifestEntry>
): { ok: true; value: LinkedHandlerBinding | undefined } | { ok: false; error: LinkError } {
	const reference = rule.handler;
	if (reference === undefined) {
		return { ok: true, value: undefined };
	}

	const entry = registry.get(reference.id);
	if (entry === undefined) {
		return linkFail('unknown-handler', {
			field: `${ruleFieldPath}.handler.id`,
			id: reference.id
		});
	}

	const declared = parseSemverVersion(reference.version);
	if (declared === undefined) {
		return linkFail('invalid-handler-version', {
			field: `${ruleFieldPath}.handler.version`,
			id: reference.id
		});
	}
	const published = parseSemverVersion(entry.version);
	if (published === undefined) {
		// Unreachable: the manifest constructor rejects non-SemVer versions.
		return linkFail('registry-rejected', {
			field: `handlers.${entry.id}.version`,
			id: entry.id
		});
	}
	if (!satisfiesCaret(declared, published)) {
		return linkFail('handler-version-incompatible', {
			field: `${ruleFieldPath}.handler.version`,
			id: reference.id
		});
	}

	const paramsResult = validateHandlerParams(
		entry.paramsSchema,
		reference.params ?? {}
	);
	if (!paramsResult.ok) {
		return linkFail('handler-params-rejected', {
			field: `${ruleFieldPath}.handler.params`,
			id: reference.id,
			cause: paramsResult.error
		});
	}

	const binding: LinkedHandlerBinding = Object.freeze({
		handlerId: entry.id,
		handlerVersion: entry.version,
		stage: entry.stage,
		params: paramsResult.value
	});
	return { ok: true, value: binding };
}

// ---------------------------------------------------------------------------
// Public linker API
// ---------------------------------------------------------------------------

/**
 * Statically link a parsed rule package against a published handler
 * registry manifest.
 *
 * `packageInput` is anything `compileRulePackage` accepts (the compiler
 * re-validates it from `unknown`); `registryManifest` is anything
 * {@link createHandlerRegistryManifest} accepts. Linking parses every
 * declared selector with the structured parser, resolves every handler
 * reference against the manifest (existence, caret version compatibility,
 * params schema), checks all rule-package ABI dimensions against the
 * compatibility manifest, and emits a deeply frozen {@link LinkedCompileUnit}.
 * The optional compatibility manifest is injectable for hosts that pin a
 * manifest explicitly; production callers use the current engine manifest.
 * Never throws; never instantiates a handler or a DOM node; never performs
 * dynamic imports or network access.
 */
export function linkRulePackage(
	packageInput: unknown,
	registryManifest: unknown,
	compatibilityManifest: CompatibilityManifest = CURRENT_COMPATIBILITY_MANIFEST
): LinkResult {
	try {
		return linkRulePackageUnchecked(packageInput, registryManifest, compatibilityManifest);
	} catch {
		// Unreachable for data inputs; the linker boundary stays total.
		return linkFail('package-rejected');
	}
}

function linkRulePackageUnchecked(
	packageInput: unknown,
	registryManifest: unknown,
	compatibilityManifest: CompatibilityManifest
): LinkResult {
	// Stage A compile: canonical, sorted, hashed unit (re-validated).
	const unitResult = compileRulePackage(packageInput);
	if (!unitResult.ok) {
		return linkFail('package-rejected', { cause: unitResult.error });
	}
	const unit = unitResult.value;

	// Compatibility is checked before the compiled unit can be accepted by the
	// linker. The handler ABI is the ABI of this engine's published registry;
	// compiler and engine ABIs come from the untrusted compiled unit.
	const compatibility = checkRulePackageCompatibility(
		{
			handlerAbi: CURRENT_COMPATIBILITY_MANIFEST.handlerAbi,
			ruleCompilerAbi: unit.compilerAbi,
			ruleEngineAbi: unit.engineAbi
		},
		compatibilityManifest
	);
	if (compatibility.status !== 'compatible') {
		const field =
			compatibility.error.code === 'handler-abi-mismatch'
				? 'handlerAbi'
				: 'compilerAbi/engineAbi';
		return linkFail('abi-mismatch', { field });
	}

	// Registry manifest: re-validated from unknown, sorted by id.
	const registryResult = createHandlerRegistryManifest(registryManifest);
	if (!registryResult.ok) {
		return linkFail('registry-rejected', {
			field: registryResult.error.field,
			cause: registryResult.error
		});
	}
	const registry = registryResult.value;
	const byId = new Map<string, HandlerManifestEntry>();
	for (const entry of registry.handlers) {
		byId.set(entry.id, entry);
	}

	const linkedRules: LinkedRuleEntry[] = [];
	for (let i = 0; i < unit.rules.length; i++) {
		const entry = unit.rules[i];
		if (entry === undefined) {
			continue;
		}
		const rule = entry.rule;
		const ruleFieldPath = `rules[${i}]`;

		const selectorsResult = linkRuleSelectors(ruleFieldPath, [
			['content', rule.selectors?.content],
			['removeExact', rule.selectors?.removeExact],
			['removePartial', rule.selectors?.removePartial],
			['match.dom.requiredSelectors', rule.match.dom?.requiredSelectors],
			['match.dom.forbiddenSelectors', rule.match.dom?.forbiddenSelectors]
		]);
		if (!selectorsResult.ok) {
			return selectorsResult;
		}

		const handlerResult = linkHandlerReference(ruleFieldPath, rule, byId);
		if (!handlerResult.ok) {
			return handlerResult;
		}

		linkedRules.push(
			Object.freeze({
				rule,
				hash: entry.hash,
				selectors: selectorsResult.value,
				...(handlerResult.value !== undefined
					? { handler: handlerResult.value }
					: {})
			})
		);
	}

	const linked: LinkedCompileUnit = Object.freeze({
		compilerAbi: unit.compilerAbi,
		engineAbi: unit.engineAbi,
		packageId: unit.packageId,
		packageVersion: unit.packageVersion,
		engineRange: unit.engineRange,
		hash: unit.hash,
		registry: Object.freeze(
			registry.handlers.map((handler) => `${handler.id}@${handler.version}`)
		),
		linkedRules: Object.freeze(linkedRules)
	});
	return { ok: true, value: linked };
}

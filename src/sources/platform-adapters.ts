/**
 * RFC-4406 Story B — platform source adapter batch orchestration.
 *
 * Splits the 28-extractor migration into three independently switchable
 * batches and turns each batch's declared platform sources into
 * `SourceAdapterRegistration`s that `loadSourceDocument` (RFC-4102 Story C
 * orchestrator) can consume directly:
 *
 * - `'selector'` — legacy extractors whose output is a `contentSelector`
 *   (the content stays in the caller's working document);
 * - `'sync-content'` — legacy extractors whose output is a synchronous
 *   `contentHtml` string, no network;
 * - `'async-api'` — legacy extractors that fetch a platform API; their
 *   registrations declare the closed `'network'` requirement, so the
 *   selector rejects them (rather than the load failing) in hosts without
 *   network capability.
 *
 * Batch flags and scoped rollback:
 * - Each batch carries an independent `legacy | new` mode. The default is
 *   all-`'legacy'`: nothing is registered, the unchanged legacy pipeline
 *   keeps handling every platform, and the produced set contains only the
 *   pinned DOM fallback.
 * - `withPlatformBatchMode` / `rollBackPlatformBatch` produce a *new*
 *   frozen flags object for exactly one batch; the other batches are
 *   untouched, so rolling back one batch never affects the others.
 * - A batch in `'legacy'` mode is *deferred*: its sources are reported but
 *   not registered, so they stay on the legacy code path with zero
 *   behavior change.
 *
 * Load semantics (closed `SourceLoadOutcome` union, RFC-4102 Story A):
 * - The legacy extractor is run only through the injected
 *   `runLegacyExtractor` port; the extracted `contentSelector`/`contentHtml`
 *   is converted with `createLegacyExtractorSourceDocument`, so every
 *   success is a validated `SourceDocument` — this module never returns
 *   Markdown or a Profile, and can never bypass the Profile validator.
 * - Every non-success outcome (`not-applicable`, `incomplete`, `failed`)
 *   terminates in the pinned DOM fallback inside `loadSourceDocument`, so a
 *   failed platform API always falls back to the DOM.
 * - Ownership (RFC-4101): selector-mode success hands the caller's working
 *   document to the produced `SourceDocument`; that only happens on
 *   success, which ends the orchestrator loop, so the DOM fallback never
 *   needs a document that was already handed over.
 *
 * Internal API: this module is deliberately not re-exported from
 * the public entries (`src/node.ts` / `src/browser.ts`); the Defuddle main orchestration is
 * untouched until Story C wires it in.
 *
 * Module constraints (same family as `sources/selection/*`):
 * - DOM-free and transport-free: no host globals, no fetch, no concrete
 *   linkedom/JSDOM/browser classes. All page access (extractor execution,
 *   HTML parsing) happens through the injected ports; host extraction from
 *   the probe URL is pure string work.
 * - Total: never throws on user-shaped input; validation failures are
 *   structured `PlatformAdapterError` results; load failures are structured
 *   `SourceLoadOutcome`s.
 * - Closed schemas: undeclared fields are rejected; enum values are closed
 *   sets checked exhaustively.
 * - All emitted plain-data values are deep-frozen.
 */

import type { UrlSource } from '../core/input/contracts';
import type { ProvenanceEntry } from '../diagnostics/provenance';
import {
	createDomSourceDocument,
	DOM_SOURCE_ADAPTER_ID,
} from './dom-adapter';
import {
	createLegacyExtractorSourceDocument,
	type SafeHtmlParsePort,
} from './legacy-extractor-adapter';
import {
	createSourceMatch,
	createSourceSelectionError,
	type SourceCapability,
	type SourceDomHint,
	type SourceDomHintKind,
	type SourceLoadOutcome,
	type SourceMatch,
	type SourceProbe,
	type SourceSelectionResult,
} from './selection/contracts';
import {
	MAX_SOURCE_ADAPTER_PRIORITY,
	MIN_SOURCE_ADAPTER_PRIORITY,
	type SourceAdapterRegistration,
} from './selection/selector';

// ---------------------------------------------------------------------------
// Vocabulary
// ---------------------------------------------------------------------------

/**
 * Closed set of migration batches (RFC-4406 Story B). The order is the
 * fixed reporting order used by the registration set.
 */
export type PlatformAdapterBatch = 'selector' | 'sync-content' | 'async-api';

/** The three batches in fixed reporting order. */
export const PLATFORM_ADAPTER_BATCHES: readonly PlatformAdapterBatch[] = Object.freeze([
	'selector',
	'sync-content',
	'async-api',
]);

/**
 * Closed per-batch mode.
 * - `'legacy'`: the batch is deferred; the legacy pipeline keeps its
 *   extractors (zero behavior change).
 * - `'new'`: the batch is registered on the source-adapter path.
 */
export type PlatformAdapterMode = 'legacy' | 'new';

/** Per-batch flags; every batch is independently switchable. */
export interface PlatformAdapterBatchFlags {
	readonly selector: PlatformAdapterMode;
	readonly 'sync-content': PlatformAdapterMode;
	readonly 'async-api': PlatformAdapterMode;
}

/** Stable identifier prefix for generated platform adapter ids. */
export const PLATFORM_ADAPTER_ID_PREFIX = 'defuddle.platform.';

/** Maximum platform sources accepted per build. */
export const MAX_PLATFORM_SOURCES = 64;

/** Maximum pattern / substring / hint length inside a descriptor. */
export const MAX_PLATFORM_PATTERN_LENGTH = 256;

/** Inclusive bounds for a declared platform adapter specificity. */
export const MIN_PLATFORM_SPECIFICITY = 0;
export const MAX_PLATFORM_SPECIFICITY = 1000;

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/**
 * Closed set of stable, machine-readable validation error codes.
 * - `'not-an-object'` / `'undeclared-field'` / `'missing-required-field'` /
 *   `'wrong-type'`: structural input problems.
 * - `'unknown-batch'` / `'unknown-mode'`: enum values outside the closed
 *   sets.
 * - `'unknown-requirement'`: a capability outside the closed capability set.
 * - `'invalid-extractor-id'`: empty, over-length, or charset-invalid
 *   extractor id (including generated adapter id over the shared bound).
 * - `'duplicate-extractor-id'`: the same extractor declared twice.
 * - `'invalid-host-pattern'`: a host pattern that is not a DNS-shaped host
 *   or `*.host` suffix pattern.
 * - `'invalid-specificity'` / `'invalid-priority'`: out-of-bounds numbers.
 * - `'too-many-sources'`: the descriptor budget is exceeded.
 */
export type PlatformAdapterErrorCode =
	| 'not-an-object'
	| 'undeclared-field'
	| 'missing-required-field'
	| 'wrong-type'
	| 'unknown-batch'
	| 'unknown-mode'
	| 'unknown-requirement'
	| 'invalid-extractor-id'
	| 'duplicate-extractor-id'
	| 'invalid-host-pattern'
	| 'invalid-specificity'
	| 'invalid-priority'
	| 'too-many-sources';

/** Structured, stable validation error. Never throws on bad input. */
export interface PlatformAdapterError {
	readonly code: PlatformAdapterErrorCode;
	readonly field?: string;
	readonly message: string;
}

/** Discriminated result; check `ok` before reading `value`/`error`. */
export type PlatformAdapterResult<T> =
	| { readonly ok: true; readonly value: T }
	| { readonly ok: false; readonly error: PlatformAdapterError };

/** Construct a frozen, structured `PlatformAdapterError`. */
export function createPlatformAdapterError(
	code: PlatformAdapterErrorCode,
	message: string,
	field?: string,
): PlatformAdapterError {
	return Object.freeze({ code, message, ...(field !== undefined ? { field } : {}) });
}

function failure(
	code: PlatformAdapterErrorCode,
	message: string,
	field?: string,
): { readonly ok: false; readonly error: PlatformAdapterError } {
	return { ok: false, error: createPlatformAdapterError(code, message, field) };
}

// ---------------------------------------------------------------------------
// Batch flags
// ---------------------------------------------------------------------------

const FLAG_FIELDS = new Set<string>(['selector', 'sync-content', 'async-api']);
const MODES = new Set<string>(['legacy', 'new']);

/**
 * Build one validated, frozen per-batch flags object. `undefined` input is
 * the all-`'legacy'` default, so a caller that supplies no flags changes
 * nothing. Closed schema: every batch must be present with a closed mode.
 */
export function createPlatformAdapterBatchFlags(
	input: unknown,
): PlatformAdapterResult<PlatformAdapterBatchFlags> {
	try {
		return createPlatformAdapterBatchFlagsUnchecked(input);
	} catch {
		return failure(
			'wrong-type',
			'platform adapter batch flags construction failed unexpectedly',
		);
	}
}

function createPlatformAdapterBatchFlagsUnchecked(
	input: unknown,
): PlatformAdapterResult<PlatformAdapterBatchFlags> {
	if (input === undefined) {
		return {
			ok: true,
			value: Object.freeze({
				selector: 'legacy' as const,
				'sync-content': 'legacy' as const,
				'async-api': 'legacy' as const,
			}),
		};
	}
	if (!isRecord(input)) {
		return failure('not-an-object', 'platform adapter batch flags input must be an object');
	}
	for (const key of Object.keys(input)) {
		if (!FLAG_FIELDS.has(key)) {
			return failure('undeclared-field', `undeclared field '${key}'`, key);
		}
	}
	const value: Record<string, PlatformAdapterMode> = {};
	for (const batch of PLATFORM_ADAPTER_BATCHES) {
		const mode = input[batch];
		if (mode === undefined) {
			return failure('missing-required-field', `batch '${batch}' is required`, batch);
		}
		if (typeof mode !== 'string' || !MODES.has(mode)) {
			return failure('unknown-mode', "batch mode must be legacy|new", batch);
		}
		value[batch] = mode as PlatformAdapterMode;
	}
	return {
		ok: true,
		value: Object.freeze({
			selector: value['selector'] as PlatformAdapterMode,
			'sync-content': value['sync-content'] as PlatformAdapterMode,
			'async-api': value['async-api'] as PlatformAdapterMode,
		}),
	};
}

/**
 * Switch exactly one batch to a mode, returning a new frozen flags object.
 * This is the scoped-rollback primitive: rolling one batch back to
 * `'legacy'` leaves the other batches' registrations untouched.
 */
export function withPlatformBatchMode(
	flags: unknown,
	batch: unknown,
	mode: unknown,
): PlatformAdapterResult<PlatformAdapterBatchFlags> {
	const current = createPlatformAdapterBatchFlags(flags);
	if (!current.ok) return current;
	if (typeof batch !== 'string' || !BATCHES.has(batch)) {
		return failure('unknown-batch', 'batch must be selector|sync-content|async-api', 'batch');
	}
	if (typeof mode !== 'string' || !MODES.has(mode)) {
		return failure('unknown-mode', 'mode must be legacy|new', 'mode');
	}
	const value: Record<string, PlatformAdapterMode> = {
		selector: current.value.selector,
		'sync-content': current.value['sync-content'],
		'async-api': current.value['async-api'],
	};
	value[batch] = mode as PlatformAdapterMode;
	return {
		ok: true,
		value: Object.freeze({
			selector: value['selector'] as PlatformAdapterMode,
			'sync-content': value['sync-content'] as PlatformAdapterMode,
			'async-api': value['async-api'] as PlatformAdapterMode,
		}),
	};
}

/** Scoped rollback: one batch back to `'legacy'`, the others untouched. */
export function rollBackPlatformBatch(
	flags: unknown,
	batch: unknown,
): PlatformAdapterResult<PlatformAdapterBatchFlags> {
	return withPlatformBatchMode(flags, batch, 'legacy');
}

// ---------------------------------------------------------------------------
// Platform source descriptor
// ---------------------------------------------------------------------------

const BATCHES = new Set<string>(['selector', 'sync-content', 'async-api']);
const REQUIREMENTS = new Set<string>(['network', 'credentials']);
const PROBE_CAPABILITIES = new Set<string>(['network', 'credentials']);
const PROBE_DOM_HINT_KINDS = new Set<string>(['selector-hit', 'meta', 'element-present']);

const HOST_PATTERN_RE =
	/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*\.[a-z]{2,}$/i;

/**
 * Pure-data declaration of one platform source. Applicability is a pure
 * function of the `SourceProbe`: host-boundary patterns (exact host or
 * `*.suffix` subdomain pattern), optional URL substrings, and optional
 * pre-collected DOM hint values. The precise page-shape gate stays with the
 * legacy extractor itself, which the injected runner port executes at load
 * time.
 */
export interface PlatformSourceDescriptor {
	/** Stable legacy extractor id (e.g. `reddit`). */
	readonly extractorId: string;
	/** Migration batch this source belongs to. */
	readonly batch: PlatformAdapterBatch;
	/**
	 * Host patterns: a plain host (e.g. `reddit.com`) matches the host
	 * itself and its subdomains; the `*.suffix` form is equivalent. Ignored
	 * when `matchAnyHost` is true.
	 */
	readonly hostPatterns: readonly string[];
	/** Plain substrings that must ALL occur in the probe URL. */
	readonly urlSubstrings: readonly string[];
	/** Probe `domHints` values that must ALL be present. */
	readonly requiredDomHints: readonly string[];
	/** True for multi-tenant platforms whose host cannot be declared. */
	readonly matchAnyHost: boolean;
	/** Deterministic ordering weight; higher is tried first. */
	readonly specificity: number;
	/** Legacy registration-order preference; higher wins ties. */
	readonly priority: number;
	/** Closed-set capabilities required at load time (e.g. `network`). */
	readonly requirements: readonly SourceCapability[];
}

const DESCRIPTOR_FIELDS = new Set<string>([
	'extractorId',
	'batch',
	'hostPatterns',
	'urlSubstrings',
	'requiredDomHints',
	'matchAnyHost',
	'specificity',
	'priority',
	'requirements',
]);

/**
 * Validate one platform source descriptor. Total: every failure is a
 * structured result; the generated adapter id (`defuddle.platform.<id>`)
 * must respect the shared adapter id bounds.
 */
export function createPlatformSourceDescriptor(
	input: unknown,
): PlatformAdapterResult<PlatformSourceDescriptor> {
	try {
		return createPlatformSourceDescriptorUnchecked(input);
	} catch {
		return failure(
			'wrong-type',
			'platform source descriptor construction failed unexpectedly',
		);
	}
}

function createPlatformSourceDescriptorUnchecked(
	input: unknown,
): PlatformAdapterResult<PlatformSourceDescriptor> {
	if (!isRecord(input)) {
		return failure('not-an-object', 'platform source descriptor input must be an object');
	}
	for (const key of Object.keys(input)) {
		if (!DESCRIPTOR_FIELDS.has(key)) {
			return failure('undeclared-field', `undeclared field '${key}'`, key);
		}
	}

	const extractorId = input['extractorId'];
	if (
		typeof extractorId !== 'string' ||
		extractorId.length === 0 ||
		extractorId.length > 128 ||
		!/^[\w.-]+$/.test(extractorId)
	) {
		return failure(
			'invalid-extractor-id',
			'extractorId must be 1-128 chars of [A-Za-z0-9_.-]',
			'extractorId',
		);
	}
	if (extractorId.length + PLATFORM_ADAPTER_ID_PREFIX.length > 128) {
		return failure(
			'invalid-extractor-id',
			`generated adapter id exceeds 128 chars for extractorId '${extractorId}'`,
			'extractorId',
		);
	}

	const batch = input['batch'];
	if (typeof batch !== 'string' || !BATCHES.has(batch)) {
		return failure(
			'unknown-batch',
			'batch must be selector|sync-content|async-api',
			'batch',
		);
	}

	const matchAnyHost = input['matchAnyHost'];
	if (typeof matchAnyHost !== 'boolean') {
		return failure('wrong-type', 'matchAnyHost must be a boolean', 'matchAnyHost');
	}

	const hostPatterns = readPatternList(input['hostPatterns'], 'hostPatterns', (value) =>
		isValidHostPattern(value),
	);
	if (!hostPatterns.ok) return hostPatterns;
	if (!matchAnyHost && hostPatterns.value.length === 0) {
		return failure(
			'missing-required-field',
			'hostPatterns must not be empty when matchAnyHost is false',
			'hostPatterns',
		);
	}

	const urlSubstrings = readPatternList(
		input['urlSubstrings'],
		'urlSubstrings',
		() => true,
	);
	if (!urlSubstrings.ok) return urlSubstrings;

	const requiredDomHints = readPatternList(
		input['requiredDomHints'],
		'requiredDomHints',
		() => true,
	);
	if (!requiredDomHints.ok) return requiredDomHints;

	const specificity = input['specificity'];
	if (
		typeof specificity !== 'number' ||
		!Number.isInteger(specificity) ||
		specificity < MIN_PLATFORM_SPECIFICITY ||
		specificity > MAX_PLATFORM_SPECIFICITY
	) {
		return failure(
			'invalid-specificity',
			`specificity must be an integer in [${MIN_PLATFORM_SPECIFICITY}, ${MAX_PLATFORM_SPECIFICITY}]`,
			'specificity',
		);
	}

	const priority = input['priority'];
	if (
		typeof priority !== 'number' ||
		!Number.isInteger(priority) ||
		priority < MIN_SOURCE_ADAPTER_PRIORITY ||
		priority > MAX_SOURCE_ADAPTER_PRIORITY
	) {
		return failure(
			'invalid-priority',
			`priority must be an integer in [${MIN_SOURCE_ADAPTER_PRIORITY}, ${MAX_SOURCE_ADAPTER_PRIORITY}]`,
			'priority',
		);
	}

	const requirements = readRequirementSet(input['requirements']);
	if (!requirements.ok) return requirements;

	return {
		ok: true,
		value: Object.freeze({
			extractorId,
			batch: batch as PlatformAdapterBatch,
			hostPatterns: Object.freeze(hostPatterns.value.slice()) as readonly string[],
			urlSubstrings: Object.freeze(urlSubstrings.value.slice()) as readonly string[],
			requiredDomHints: Object.freeze(
				requiredDomHints.value.slice(),
			) as readonly string[],
			matchAnyHost,
			specificity,
			priority,
			requirements: Object.freeze(
				requirements.value.slice(),
			) as readonly SourceCapability[],
		}),
	};
}

function isValidHostPattern(value: string): boolean {
	if (value.length === 0 || value.length > MAX_PLATFORM_PATTERN_LENGTH) return false;
	if (/\s/.test(value)) return false;
	const bare = value.startsWith('*.') ? value.slice(2) : value;
	return HOST_PATTERN_RE.test(bare);
}

function readPatternList(
	raw: unknown,
	field: string,
	valid: (value: string) => boolean,
): PlatformAdapterResult<string[]> {
	if (raw === undefined) raw = [];
	if (!Array.isArray(raw)) {
		return failure('wrong-type', `${field} must be an array`, field);
	}
	const values: string[] = [];
	for (const entry of raw) {
		if (
			typeof entry !== 'string' ||
			entry.length === 0 ||
			entry.length > MAX_PLATFORM_PATTERN_LENGTH
		) {
			return failure(
				'wrong-type',
				`${field} entries must be non-empty strings of at most ${MAX_PLATFORM_PATTERN_LENGTH} chars`,
				field,
			);
		}
		if (!valid(entry)) {
			return failure(
				field === 'hostPatterns' ? 'invalid-host-pattern' : 'wrong-type',
				`invalid host pattern '${entry}'`,
				field,
			);
		}
		if (values.includes(entry)) {
			return failure('wrong-type', `duplicate entry '${entry}' in ${field}`, field);
		}
		values.push(entry);
	}
	return { ok: true, value: values };
}

function readRequirementSet(
	raw: unknown,
): PlatformAdapterResult<SourceCapability[]> {
	if (raw === undefined) raw = [];
	if (!Array.isArray(raw)) {
		return failure('wrong-type', 'requirements must be an array', 'requirements');
	}
	const values: SourceCapability[] = [];
	for (const entry of raw) {
		if (typeof entry !== 'string' || !REQUIREMENTS.has(entry)) {
			return failure(
				'unknown-requirement',
				'requirements must be network|credentials',
				'requirements',
			);
		}
		if (values.includes(entry as SourceCapability)) {
			return failure(
				'wrong-type',
				`duplicate requirement '${entry}'`,
				'requirements',
			);
		}
		values.push(entry as SourceCapability);
	}
	return { ok: true, value: values };
}

// ---------------------------------------------------------------------------
// Injected ports
// ---------------------------------------------------------------------------

/**
 * Input handed to the injected legacy-extractor runner port.
 * - `extractorId` / `url`: from the descriptor and the probe.
 * - `document`: the caller's working document, handed over verbatim; the
 *   port may pass it to the legacy extractor (which reads it) and must not
 *   claim ownership — ownership decisions stay with this module.
 * - `signal`: the caller's abort signal, for cooperative cancellation.
 */
export interface PlatformExtractorRunInput {
	readonly extractorId: string;
	readonly url: string;
	readonly document: unknown;
	readonly signal: AbortSignal | undefined;
}

/**
 * Expected resolution of the runner port: a subset of the legacy
 * `ExtractorResult` shape.
 * - `applicable: false`: the legacy extractor's own page-shape gate (e.g.
 *   `canExtract`) reported the page is not applicable; the load settles as
 *   `'not-applicable'`.
 * - `contentSelector` (non-empty after trim) wins over `contentHtml`
 *   (historical precedence preserved from the legacy extractor contract).
 * - An empty/absent `contentHtml` without a selector settles as
 *   `'incomplete'` with `'incomplete-data'`, which falls back to the DOM.
 */
export interface PlatformExtractorRunResult {
	readonly applicable?: boolean;
	readonly contentSelector?: string;
	readonly contentHtml?: string;
}

/**
 * Injected legacy-extractor runner port. The port owns the lookup,
 * instantiation, and `extract`/`extractAsync` call of the legacy extractor
 * (including the fetch port the async-API extractors receive through their
 * options) and resolves to `PlatformExtractorRunResult`. It may reject;
 * rejections become structured `'failed'` outcomes.
 */
export type PlatformExtractorRunnerPort = (
	input: PlatformExtractorRunInput,
) => PlatformExtractorRunResult | Promise<PlatformExtractorRunResult>;

/**
 * Injected ports for all external behavior. This module performs no page
 * access and no transport of its own.
 * - `runLegacyExtractor`: executes the named legacy extractor.
 * - `parseHtml`: inert HTML parse port (template-based, no script
 *   execution, no resource loading) used when the extractor produced
 *   `contentHtml`.
 */
export interface PlatformAdapterPorts {
	readonly runLegacyExtractor: PlatformExtractorRunnerPort;
	readonly parseHtml: SafeHtmlParsePort;
}

// ---------------------------------------------------------------------------
// Builder input
// ---------------------------------------------------------------------------

/**
 * Input for the registration builder.
 * - `descriptors`: pure-data platform source declarations (see the default
 *   table `PLATFORM_SOURCE_DESCRIPTORS`).
 * - `flags`: per-batch `legacy|new` modes (validated; all-legacy default).
 * - `ports`: injected external-behavior ports.
 * - `workingDocument`: the caller's working document; selector-mode
 *   successes hand it to the produced `SourceDocument`, and the DOM
 *   fallback registration hands it to `createDomSourceDocument`.
 * - `urlSource`: closed-set provenance of the probe URL, recorded on the
 *   produced source documents (default `'explicit'`).
 * - `inheritedProvenance`: already-recorded canonical provenance entries to
 *   carry over (re-validated by the source document constructors).
 */
export interface PlatformAdapterBuilderInput {
	readonly descriptors: readonly PlatformSourceDescriptor[];
	readonly flags: PlatformAdapterBatchFlags;
	readonly ports: PlatformAdapterPorts;
	readonly workingDocument: unknown;
	readonly urlSource?: UrlSource;
	readonly inheritedProvenance?: readonly ProvenanceEntry[];
}

const BUILDER_FIELDS = new Set<string>([
	'descriptors',
	'flags',
	'ports',
	'workingDocument',
	'urlSource',
	'inheritedProvenance',
]);

const URL_SOURCES = new Set<string>(['explicit', 'document', 'fallback', 'none']);

const PORT_FIELDS = new Set<string>(['runLegacyExtractor', 'parseHtml']);

/** One batch's registration report: what is live vs. deferred to legacy. */
export interface PlatformBatchReport {
	readonly batch: PlatformAdapterBatch;
	readonly mode: PlatformAdapterMode;
	/** Adapter ids registered for this batch (empty in `'legacy'` mode). */
	readonly registered: readonly string[];
	/** Extractor ids deferred to the unchanged legacy pipeline. */
	readonly deferred: readonly string[];
}

/**
 * The frozen build output. `registrations` is directly consumable by
 * `loadSourceDocument` (it always includes the pinned DOM fallback), and
 * `batches` reports the per-batch flag state for rollback/diff tooling.
 */
export interface PlatformAdapterRegistrationSet {
	readonly registrations: readonly SourceAdapterRegistration[];
	readonly batches: readonly PlatformBatchReport[];
	/** Deterministic one-line summary of the build. */
	readonly explanation: string;
}

// ---------------------------------------------------------------------------
// Builder
// ---------------------------------------------------------------------------

/**
 * Build the platform adapter registration set. Total: malformed input
 * settles as a structured `PlatformAdapterError`; on success every batch in
 * `'new'` mode contributes one registration per source, every batch in
 * `'legacy'` mode is reported deferred, and the DOM fallback registration
 * is always appended last so `loadSourceDocument` can fall back to it.
 */
export function buildPlatformAdapterRegistrations(
	input: unknown,
): PlatformAdapterResult<PlatformAdapterRegistrationSet> {
	try {
		return buildPlatformAdapterRegistrationsUnchecked(input);
	} catch {
		return failure(
			'wrong-type',
			'platform adapter registration build failed unexpectedly',
		);
	}
}

function buildPlatformAdapterRegistrationsUnchecked(
	input: unknown,
): PlatformAdapterResult<PlatformAdapterRegistrationSet> {
	if (!isRecord(input)) {
		return failure('not-an-object', 'platform adapter builder input must be an object');
	}
	for (const key of Object.keys(input)) {
		if (!BUILDER_FIELDS.has(key)) {
			return failure('undeclared-field', `undeclared field '${key}'`, key);
		}
	}

	const rawDescriptors = input['descriptors'];
	if (!Array.isArray(rawDescriptors)) {
		return failure('wrong-type', 'descriptors must be an array', 'descriptors');
	}
	if (rawDescriptors.length > MAX_PLATFORM_SOURCES) {
		return failure(
			'too-many-sources',
			`descriptors exceeds ${MAX_PLATFORM_SOURCES} entries`,
			'descriptors',
		);
	}
	const descriptors: PlatformSourceDescriptor[] = [];
	const seen = new Set<string>();
	for (const raw of rawDescriptors) {
		const descriptor = createPlatformSourceDescriptor(raw);
		if (!descriptor.ok) return descriptor;
		if (seen.has(descriptor.value.extractorId)) {
			return failure(
				'duplicate-extractor-id',
				`duplicate extractorId '${descriptor.value.extractorId}'`,
				'descriptors',
			);
		}
		seen.add(descriptor.value.extractorId);
		descriptors.push(descriptor.value);
	}

	const flagsResult = createPlatformAdapterBatchFlags(input['flags']);
	if (!flagsResult.ok) return flagsResult;
	const flags = flagsResult.value;

	const portsResult = readPorts(input['ports']);
	if (!portsResult.ok) return portsResult;
	const ports = portsResult.value;

	if (input['workingDocument'] === undefined) {
		return failure(
			'missing-required-field',
			'workingDocument is required',
			'workingDocument',
		);
	}
	const workingDocument = input['workingDocument'];

	const rawUrlSource = input['urlSource'];
	let urlSource: UrlSource = 'explicit';
	if (rawUrlSource !== undefined) {
		if (typeof rawUrlSource !== 'string' || !URL_SOURCES.has(rawUrlSource)) {
			return failure(
				'wrong-type',
				'urlSource must be one of explicit|document|fallback|none',
				'urlSource',
			);
		}
		urlSource = rawUrlSource as UrlSource;
	}

	const rawInherited = input['inheritedProvenance'];
	if (
		rawInherited !== undefined &&
		(!Array.isArray(rawInherited) ||
			rawInherited.some((entry) => typeof entry !== 'object' || entry === null))
	) {
		return failure(
			'wrong-type',
			'inheritedProvenance must be an array of provenance entries',
			'inheritedProvenance',
		);
	}
	const inheritedProvenance: readonly ProvenanceEntry[] =
		(rawInherited as readonly ProvenanceEntry[] | undefined) ?? [];

	const registrations: SourceAdapterRegistration[] = [];
	const batchReports: PlatformBatchReport[] = [];
	for (const batch of PLATFORM_ADAPTER_BATCHES) {
		const mode = flags[batch];
		const members = descriptors.filter((d) => d.batch === batch);
		const registered: string[] = [];
		for (const descriptor of members) {
			if (mode === 'new') {
				const registration = buildPlatformRegistration(
					descriptor,
					mode,
					ports,
					workingDocument,
					urlSource,
					inheritedProvenance,
				);
				registrations.push(registration);
				registered.push(registration.id);
			}
		}
		batchReports.push(
			Object.freeze({
				batch,
				mode,
				registered: Object.freeze(registered.slice()) as readonly string[],
				deferred: Object.freeze(
					members
						.filter((d) => mode !== 'new')
						.map((d) => d.extractorId),
				) as readonly string[],
			}),
		);
	}

	registrations.push(
		buildDomRegistration(workingDocument, urlSource, inheritedProvenance),
	);

	const liveCount = registrations.length - 1;
	const explanation = sanitizeExplanation(
		`platform adapters: ${liveCount} live; ` +
			batchReports
				.map((r) => `${r.batch}=${r.mode}(${r.registered.length} registered, ${r.deferred.length} deferred)`)
				.join('; ') +
			`; ${DOM_SOURCE_ADAPTER_ID} pinned as fallback`,
	);

	return {
		ok: true,
		value: Object.freeze({
			registrations: Object.freeze(registrations.slice()) as readonly SourceAdapterRegistration[],
			batches: Object.freeze(batchReports.slice()) as readonly PlatformBatchReport[],
			explanation,
		}),
	};
}

function readPorts(raw: unknown): PlatformAdapterResult<PlatformAdapterPorts> {
	if (!isRecord(raw)) {
		return failure('not-an-object', 'ports must be an object', 'ports');
	}
	for (const key of Object.keys(raw)) {
		if (!PORT_FIELDS.has(key)) {
			return failure('undeclared-field', `undeclared field '${key}' on ports`, 'ports');
		}
	}
	const runLegacyExtractor = raw['runLegacyExtractor'];
	if (typeof runLegacyExtractor !== 'function') {
		return failure(
			'wrong-type',
			'runLegacyExtractor must be an injected runner port function',
			'ports',
		);
	}
	const parseHtml = raw['parseHtml'];
	if (typeof parseHtml !== 'function') {
		return failure(
			'wrong-type',
			'parseHtml must be an injected safe parse port function',
			'ports',
		);
	}
	return {
		ok: true,
		value: Object.freeze({
			runLegacyExtractor: runLegacyExtractor as PlatformExtractorRunnerPort,
			parseHtml: parseHtml as SafeHtmlParsePort,
		}),
	};
}

// ---------------------------------------------------------------------------
// Registration construction
// ---------------------------------------------------------------------------

/**
 * One platform adapter registration. `canHandle` is a synchronous pure
 * function of the probe (host patterns, URL substrings, DOM hints,
 * declared capabilities); `load` runs the legacy extractor through the
 * injected runner port and converts its result with
 * `createLegacyExtractorSourceDocument`. Both are total.
 */
function buildPlatformRegistration(
	descriptor: PlatformSourceDescriptor,
	mode: PlatformAdapterMode,
	ports: PlatformAdapterPorts,
	workingDocument: unknown,
	urlSource: UrlSource,
	inheritedProvenance: readonly ProvenanceEntry[],
): SourceAdapterRegistration {
	const adapterId = `${PLATFORM_ADAPTER_ID_PREFIX}${descriptor.extractorId}`;
	return Object.freeze({
		id: adapterId,
		priority: descriptor.priority,
		canHandle: (probe: SourceProbe): SourceSelectionResult<SourceMatch> =>
			probePlatformAdapter(descriptor, mode, probe),
		load: (input: unknown): Promise<SourceLoadOutcome> =>
			loadPlatformAdapter(
				descriptor,
				mode,
				ports,
				workingDocument,
				urlSource,
				inheritedProvenance,
				input,
			),
	});
}

/**
 * Cheap synchronous applicability probe. In `'legacy'` mode the adapter
 * reports not-applicable (defensive: legacy batches are not registered by
 * the builder, but the registration can be probed standalone). The closed
 * capability requirements are declared on the match so the selector
 * rejects the adapter in hosts that lack them, before any load runs.
 */
function probePlatformAdapter(
	descriptor: PlatformSourceDescriptor,
	mode: PlatformAdapterMode,
	probe: SourceProbe,
): SourceSelectionResult<SourceMatch> {
	try {
		if (mode === 'legacy') {
			return createSourceMatch({
				applicable: false,
				specificity: 0,
				requirements: descriptor.requirements,
				explanation: `batch '${descriptor.batch}' is in legacy mode; the legacy pipeline keeps this platform`,
			});
		}
		const verdict = evaluateApplicability(descriptor, probe, false);
		if (verdict !== true) {
			return createSourceMatch({
				applicable: false,
				specificity: 0,
				requirements: descriptor.requirements,
				explanation: verdict,
			});
		}
		return createSourceMatch({
			applicable: true,
			specificity: descriptor.specificity,
			requirements: descriptor.requirements,
			explanation: `platform '${descriptor.extractorId}' matched for batch '${descriptor.batch}'`,
		});
	} catch {
		return {
			ok: false,
			error: createSourceSelectionError(
				'wrong-type',
				`platform adapter '${descriptor.extractorId}' probe failed unexpectedly`,
			),
		};
	}
}

/**
 * Shared applicability predicate for probe and load re-check. Returns
 * `true` when applicable, otherwise a bounded human-readable reason.
 *
 * Capability availability is only checked on the load re-check
 * (`checkCapabilities: true`): at probe time the requirements are declared
 * on the `SourceMatch` so the selector emits its dedicated
 * `'missing-requirements'` rejection instead of a plain not-applicable.
 */
function evaluateApplicability(
	descriptor: PlatformSourceDescriptor,
	probe: SourceProbe,
	checkCapabilities: boolean,
): true | string {
	if (typeof probe['url'] !== 'string') {
		return "probe 'url' is not a string";
	}
	const url = probe['url'] as string;
	if (!descriptor.matchAnyHost) {
		const host = extractHost(url);
		if (host === undefined) {
			return 'probe url has no host component';
		}
		const matched = descriptor.hostPatterns.some((pattern) =>
			hostMatchesPattern(host, pattern),
		);
		if (!matched) {
			return `host '${host}' does not match any declared host pattern`;
		}
	}
	for (const substring of descriptor.urlSubstrings) {
		if (!url.includes(substring)) {
			return `probe url lacks required substring '${substring}'`;
		}
	}
	const hints = Array.isArray(probe['domHints']) ? probe['domHints'] : [];
	for (const hint of descriptor.requiredDomHints) {
		const present = hints.some(
			(entry) => isRecord(entry) && entry['value'] === hint,
		);
		if (!present) {
			return `probe is missing required dom hint '${hint}'`;
		}
	}
	const capabilities = Array.isArray(probe['capabilities'])
		? (probe['capabilities'] as readonly unknown[])
		: [];
	if (checkCapabilities) {
		for (const requirement of descriptor.requirements) {
			if (!capabilities.includes(requirement)) {
				return `match requires unavailable capability '${requirement}'`;
			}
		}
	}
	return true;
}

/**
 * One platform adapter load. Never rejects; every failure mode settles as
 * a closed-set `SourceLoadOutcome`:
 * - legacy mode / applicability re-check miss -> `'not-applicable'`
 * - aborted before the run -> `'failed'` (code `platform-adapter-aborted`)
 * - runner port rejection -> `'failed'` (code `platform-extractor-failed`)
 * - non-conforming runner result -> `'failed'`
 *   (code `platform-extractor-invalid-result`)
 * - source document construction failure -> `'failed'`
 *   (code `platform-source-document`)
 * - applicable page but no selector and no content -> `'incomplete'`
 *   with `'incomplete-data'`
 * - success -> validated `SourceDocument` (kind `'extractor'`)
 *
 * Only `'success'` ends the orchestrator loop; every other outcome falls
 * back to the next candidate and, ultimately, the pinned DOM adapter.
 */
async function loadPlatformAdapter(
	descriptor: PlatformSourceDescriptor,
	mode: PlatformAdapterMode,
	ports: PlatformAdapterPorts,
	workingDocument: unknown,
	urlSource: UrlSource,
	inheritedProvenance: readonly ProvenanceEntry[],
	input: unknown,
): Promise<SourceLoadOutcome> {
	try {
		const read = readLoadInput(input);
		if (!read.ok) {
			return failedOutcome(
				'platform-adapter-invalid-input',
				read.message,
			);
		}
		const { probe, signal } = read.value;

		if (mode === 'legacy') {
			return {
				status: 'not-applicable',
				reason: `batch '${descriptor.batch}' is in legacy mode; the legacy pipeline keeps this platform`,
			};
		}
		const verdict = evaluateApplicability(descriptor, probe, true);
		if (verdict !== true) {
			return {
				status: 'not-applicable',
				reason: `platform '${descriptor.extractorId}' load re-check: ${verdict}`,
			};
		}
		if (signal !== undefined && signal.aborted) {
			return failedOutcome(
				'platform-adapter-aborted',
				`aborted before the legacy extractor '${descriptor.extractorId}' ran`,
			);
		}

		let raw: unknown;
		try {
			raw = await ports.runLegacyExtractor({
				extractorId: descriptor.extractorId,
				url: probe.url,
				document: workingDocument,
				signal,
			});
		} catch (thrown) {
			return failedOutcome(
				'platform-extractor-failed',
				`legacy extractor '${descriptor.extractorId}' run failed: ${describeThrown(thrown)}`,
			);
		}

		const runResult = readRunResult(raw);
		if (!runResult.ok) {
			return failedOutcome('platform-extractor-invalid-result', runResult.message);
		}
		if (runResult.value.applicable === false) {
			return {
				status: 'not-applicable',
				reason: `legacy extractor '${descriptor.extractorId}' reported the page is not applicable`,
			};
		}

		const contentSelector =
			typeof runResult.value.contentSelector === 'string'
				? runResult.value.contentSelector.trim()
				: '';
		const inherited =
			inheritedProvenance.length > 0 ? { inheritedProvenance } : {};
		if (contentSelector !== '') {
			const adapted = createLegacyExtractorSourceDocument({
				extracted: { contentSelector },
				document: workingDocument,
				effectiveUrl: probe.url,
				urlSource,
				parseHtml: ports.parseHtml,
				extractorId: descriptor.extractorId,
				...inherited,
			});
			if (!adapted.ok) {
				return failedOutcome('platform-source-document', adapted.error.message);
			}
			return { status: 'success', document: adapted.value };
		}

		const contentHtml =
			typeof runResult.value.contentHtml === 'string'
				? runResult.value.contentHtml
				: '';
		if (contentHtml.trim() === '') {
			return {
				status: 'incomplete',
				reason: `legacy extractor '${descriptor.extractorId}' produced no content`,
				missingReasons: ['incomplete-data'],
			};
		}
		const adapted = createLegacyExtractorSourceDocument({
			extracted: { contentHtml },
			effectiveUrl: probe.url,
			urlSource,
			parseHtml: ports.parseHtml,
			extractorId: descriptor.extractorId,
			...inherited,
		});
		if (!adapted.ok) {
			return failedOutcome('platform-source-document', adapted.error.message);
		}
		return { status: 'success', document: adapted.value };
	} catch {
		return failedOutcome(
			'platform-adapter-internal-error',
			`platform adapter for '${descriptor.extractorId}' failed unexpectedly`,
		);
	}
}

/**
 * The pinned DOM fallback registration. Its load wraps the same caller
 * working document through `createDomSourceDocument`; a construction
 * failure settles as a structured `'failed'` outcome, which the
 * orchestrator reports as an exhausted run.
 */
function buildDomRegistration(
	workingDocument: unknown,
	urlSource: UrlSource,
	inheritedProvenance: readonly ProvenanceEntry[],
): SourceAdapterRegistration {
	return Object.freeze({
		id: DOM_SOURCE_ADAPTER_ID,
		priority: 0,
		canHandle: (): SourceSelectionResult<SourceMatch> =>
			createSourceMatch({
				applicable: true,
				specificity: 0,
				requirements: [],
				explanation:
					'local DOM fallback; always available without network capabilities',
			}),
		load: async (input: unknown): Promise<SourceLoadOutcome> => {
			try {
				const read = readLoadInput(input);
				if (!read.ok) {
					return failedOutcome('dom-source-document', read.message);
				}
				const documentResult = createDomSourceDocument({
					document: workingDocument,
					effectiveUrl: read.value.probe.url,
					urlSource,
					...(inheritedProvenance.length > 0
						? { inheritedProvenance }
						: {}),
				});
				if (!documentResult.ok) {
					return failedOutcome('dom-source-document', documentResult.error.message);
				}
				return { status: 'success', document: documentResult.value };
			} catch {
				return failedOutcome(
					'dom-source-document',
					'dom source document construction failed unexpectedly',
				);
			}
		},
	});
}

// ---------------------------------------------------------------------------
// Default batch table (Story A inventory, machine-readable host patterns)
// ---------------------------------------------------------------------------

/**
 * Default pure-data batch table for the 26 concrete registry extractors,
 * classified per the Story A migration inventory:
 *
 * - `selector` batch (16): xarticle, gmail, hackernews, github, linkedin,
 *   threads, bluesky, medium, c2wiki, substack, nytimes, wikipedia,
 *   mastodon, discourse, leetcode, lwn;
 * - `sync-content` batch (1): bbcode-data;
 * - `async-api` batch (9): twitter, xoembed, reddit, youtube, bilibili,
 *   chatgpt, claude, grok, gemini (all require `network`).
 *
 * Host patterns mirror the registry's string patterns with host-boundary
 * semantics; the registry's path-level regular expressions (e.g.
 * chatgpt `/c|share/`) stay inside the legacy extractors, whose `canExtract`
 * gate the injected runner port executes at load time. Multi-tenant
 * platforms (mastodon, discourse) and the any-URL bbcode-data fallback use
 * `matchAnyHost` plus required DOM hints so applicability still needs a
 * host-collected fingerprint.
 *
 * `priority` mirrors the legacy registration order (higher = earlier
 * registered = preferred on ties), which preserves the documented
 * XArticle > Twitter > XOembed precedence on x.com. `specificity` is 20 for
 * declared hosts and 10 for `matchAnyHost` sources, so any declared-host
 * adapter outranks the any-host fallbacks.
 */
export const PLATFORM_SOURCE_DESCRIPTORS: readonly PlatformSourceDescriptor[] = Object.freeze([
	frozenDescriptor({
		extractorId: 'xarticle',
		batch: 'selector',
		hostPatterns: ['x.com', 'twitter.com'],
		urlSubstrings: [],
		requiredDomHints: [],
		matchAnyHost: false,
		specificity: 20,
		priority: 99,
		requirements: [],
	}),
	frozenDescriptor({
		extractorId: 'twitter',
		batch: 'async-api',
		hostPatterns: ['x.com', 'twitter.com'],
		urlSubstrings: [],
		requiredDomHints: [],
		matchAnyHost: false,
		specificity: 20,
		priority: 98,
		requirements: ['network'],
	}),
	frozenDescriptor({
		extractorId: 'xoembed',
		batch: 'async-api',
		hostPatterns: ['x.com', 'twitter.com'],
		urlSubstrings: [],
		requiredDomHints: [],
		matchAnyHost: false,
		specificity: 20,
		priority: 97,
		requirements: ['network'],
	}),
	frozenDescriptor({
		extractorId: 'gmail',
		batch: 'selector',
		hostPatterns: ['mail.google.com'],
		urlSubstrings: [],
		requiredDomHints: [],
		matchAnyHost: false,
		specificity: 20,
		priority: 96,
		requirements: [],
	}),
	frozenDescriptor({
		extractorId: 'reddit',
		batch: 'async-api',
		hostPatterns: ['reddit.com'],
		urlSubstrings: [],
		requiredDomHints: [],
		matchAnyHost: false,
		specificity: 20,
		priority: 95,
		requirements: ['network'],
	}),
	frozenDescriptor({
		extractorId: 'youtube',
		batch: 'async-api',
		hostPatterns: ['youtube.com', 'youtu.be'],
		urlSubstrings: [],
		requiredDomHints: [],
		matchAnyHost: false,
		specificity: 20,
		priority: 94,
		requirements: ['network'],
	}),
	frozenDescriptor({
		extractorId: 'bilibili',
		batch: 'async-api',
		hostPatterns: ['bilibili.com'],
		urlSubstrings: [],
		requiredDomHints: [],
		matchAnyHost: false,
		specificity: 20,
		priority: 93,
		requirements: ['network'],
	}),
	frozenDescriptor({
		extractorId: 'hackernews',
		batch: 'selector',
		hostPatterns: ['news.ycombinator.com'],
		urlSubstrings: [],
		requiredDomHints: [],
		matchAnyHost: false,
		specificity: 20,
		priority: 92,
		requirements: [],
	}),
	frozenDescriptor({
		extractorId: 'chatgpt',
		batch: 'async-api',
		hostPatterns: ['chatgpt.com'],
		urlSubstrings: [],
		requiredDomHints: [],
		matchAnyHost: false,
		specificity: 20,
		priority: 91,
		requirements: ['network'],
	}),
	frozenDescriptor({
		extractorId: 'claude',
		batch: 'async-api',
		hostPatterns: ['claude.ai'],
		urlSubstrings: [],
		requiredDomHints: [],
		matchAnyHost: false,
		specificity: 20,
		priority: 90,
		requirements: ['network'],
	}),
	frozenDescriptor({
		extractorId: 'grok',
		batch: 'async-api',
		hostPatterns: ['grok.com'],
		urlSubstrings: [],
		requiredDomHints: [],
		matchAnyHost: false,
		specificity: 20,
		priority: 89,
		requirements: ['network'],
	}),
	frozenDescriptor({
		extractorId: 'gemini',
		batch: 'async-api',
		hostPatterns: ['gemini.google.com'],
		urlSubstrings: [],
		requiredDomHints: [],
		matchAnyHost: false,
		specificity: 20,
		priority: 88,
		requirements: ['network'],
	}),
	frozenDescriptor({
		extractorId: 'github',
		batch: 'selector',
		hostPatterns: ['github.com'],
		urlSubstrings: [],
		requiredDomHints: [],
		matchAnyHost: false,
		specificity: 20,
		priority: 87,
		requirements: [],
	}),
	frozenDescriptor({
		extractorId: 'linkedin',
		batch: 'selector',
		hostPatterns: ['linkedin.com'],
		urlSubstrings: [],
		requiredDomHints: [],
		matchAnyHost: false,
		specificity: 20,
		priority: 86,
		requirements: [],
	}),
	frozenDescriptor({
		extractorId: 'threads',
		batch: 'selector',
		hostPatterns: ['threads.net', 'threads.com'],
		urlSubstrings: [],
		requiredDomHints: [],
		matchAnyHost: false,
		specificity: 20,
		priority: 85,
		requirements: [],
	}),
	frozenDescriptor({
		extractorId: 'bluesky',
		batch: 'selector',
		hostPatterns: ['bsky.app'],
		urlSubstrings: [],
		requiredDomHints: [],
		matchAnyHost: false,
		specificity: 20,
		priority: 84,
		requirements: [],
	}),
	frozenDescriptor({
		extractorId: 'medium',
		batch: 'selector',
		hostPatterns: ['medium.com'],
		urlSubstrings: [],
		requiredDomHints: [],
		matchAnyHost: false,
		specificity: 20,
		priority: 83,
		requirements: [],
	}),
	frozenDescriptor({
		extractorId: 'c2wiki',
		batch: 'selector',
		hostPatterns: ['wiki.c2.com'],
		urlSubstrings: [],
		requiredDomHints: [],
		matchAnyHost: false,
		specificity: 20,
		priority: 82,
		requirements: [],
	}),
	frozenDescriptor({
		extractorId: 'substack',
		batch: 'selector',
		hostPatterns: ['substack.com'],
		urlSubstrings: [],
		requiredDomHints: [],
		matchAnyHost: false,
		specificity: 20,
		priority: 81,
		requirements: [],
	}),
	frozenDescriptor({
		extractorId: 'nytimes',
		batch: 'selector',
		hostPatterns: ['nytimes.com'],
		urlSubstrings: [],
		requiredDomHints: [],
		matchAnyHost: false,
		specificity: 20,
		priority: 80,
		requirements: [],
	}),
	frozenDescriptor({
		extractorId: 'wikipedia',
		batch: 'selector',
		hostPatterns: ['wikipedia.org'],
		urlSubstrings: [],
		requiredDomHints: [],
		matchAnyHost: false,
		specificity: 20,
		priority: 79,
		requirements: [],
	}),
	frozenDescriptor({
		extractorId: 'mastodon',
		batch: 'selector',
		hostPatterns: [],
		urlSubstrings: [],
		requiredDomHints: ['mastodon-status-card'],
		matchAnyHost: true,
		specificity: 10,
		priority: 78,
		requirements: [],
	}),
	frozenDescriptor({
		extractorId: 'discourse',
		batch: 'selector',
		hostPatterns: [],
		urlSubstrings: [],
		requiredDomHints: ['discourse-topic-posts'],
		matchAnyHost: true,
		specificity: 10,
		priority: 77,
		requirements: [],
	}),
	frozenDescriptor({
		extractorId: 'leetcode',
		batch: 'selector',
		hostPatterns: ['leetcode.com'],
		urlSubstrings: [],
		requiredDomHints: [],
		matchAnyHost: false,
		specificity: 20,
		priority: 76,
		requirements: [],
	}),
	frozenDescriptor({
		extractorId: 'lwn',
		batch: 'selector',
		hostPatterns: ['lwn.net'],
		urlSubstrings: [],
		requiredDomHints: [],
		matchAnyHost: false,
		specificity: 20,
		priority: 75,
		requirements: [],
	}),
	frozenDescriptor({
		extractorId: 'bbcode-data',
		batch: 'sync-content',
		hostPatterns: [],
		urlSubstrings: [],
		requiredDomHints: ['bbcode-data'],
		matchAnyHost: true,
		specificity: 10,
		priority: 74,
		requirements: [],
	}),
]);

/** Validate and freeze one default-table literal (dev-time invariant). */
function frozenDescriptor(
	input: PlatformSourceDescriptor,
): PlatformSourceDescriptor {
	const result = createPlatformSourceDescriptor(input);
	if (!result.ok) {
		throw new Error(
			`invalid default platform source descriptor for '${input.extractorId}': ${result.error.message}`,
		);
	}
	return result.value;
}

// ---------------------------------------------------------------------------
// Internals
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Read the orchestrator's load input `{ probe, signal, adapterId }` with a
 * structural duck check so a direct (non-orchestrated) call still settles
 * as a structured outcome instead of throwing.
 */
function readLoadInput(
	input: unknown,
):
	| {
			ok: true;
			value: {
				probe: SourceProbe;
				signal: AbortSignal | undefined;
			};
	  }
	| { ok: false; message: string } {
	if (!isRecord(input)) {
		return { ok: false, message: 'load input must be an object' };
	}
	const rawProbe = input['probe'];
	if (
		!isRecord(rawProbe) ||
		typeof rawProbe['url'] !== 'string' ||
		!Array.isArray(rawProbe['capabilities']) ||
		!Array.isArray(rawProbe['domHints'])
	) {
		return {
			ok: false,
			message: "load input 'probe' must be a SourceProbe-shaped object",
		};
	}
	const capabilities: SourceCapability[] = [];
	for (const entry of rawProbe['capabilities'] as readonly unknown[]) {
		if (typeof entry !== 'string' || !PROBE_CAPABILITIES.has(entry)) {
			return {
				ok: false,
				message: "load input 'probe' must be a SourceProbe-shaped object",
			};
		}
		capabilities.push(entry as SourceCapability);
	}
	const domHints: SourceDomHint[] = [];
	for (const entry of rawProbe['domHints'] as readonly unknown[]) {
		if (
			!isRecord(entry) ||
			typeof entry['kind'] !== 'string' ||
			!PROBE_DOM_HINT_KINDS.has(entry['kind']) ||
			typeof entry['value'] !== 'string'
		) {
			return {
				ok: false,
				message: "load input 'probe' must be a SourceProbe-shaped object",
			};
		}
		domHints.push({
			kind: entry['kind'] as SourceDomHintKind,
			value: entry['value'],
		});
	}
	const probe: SourceProbe = {
		url: rawProbe['url'] as string,
		capabilities,
		domHints,
	};

	const rawSignal = input['signal'];
	let signal: AbortSignal | undefined;
	if (rawSignal !== undefined) {
		if (
			typeof rawSignal !== 'object' ||
			rawSignal === null ||
			typeof (rawSignal as { readonly aborted?: unknown })['aborted'] !== 'boolean'
		) {
			return {
				ok: false,
				message: "load input 'signal' must be an AbortSignal or undefined",
			};
		}
		signal = rawSignal as AbortSignal;
	}
	return { ok: true, value: { probe, signal } };
}

/**
 * Validate the runner port's resolution against the closed
 * `PlatformExtractorRunResult` subset; anything else is a structured
 * failure reason.
 */
function readRunResult(
	raw: unknown,
): { ok: true; value: PlatformExtractorRunResult } | { ok: false; message: string } {
	if (!isRecord(raw)) {
		return {
			ok: false,
			message: 'runner port must resolve to an ExtractorResult-shaped object',
		};
	}
	const applicable = raw['applicable'];
	if (applicable !== undefined && typeof applicable !== 'boolean') {
		return { ok: false, message: "'applicable' must be a boolean when present" };
	}
	const contentSelector = raw['contentSelector'];
	if (contentSelector !== undefined && typeof contentSelector !== 'string') {
		return {
			ok: false,
			message: "'contentSelector' must be a string when present",
		};
	}
	const contentHtml = raw['contentHtml'];
	if (contentHtml !== undefined && typeof contentHtml !== 'string') {
		return { ok: false, message: "'contentHtml' must be a string when present" };
	}
	return {
		ok: true,
		value: Object.freeze({
			...(applicable !== undefined ? { applicable } : {}),
			...(contentSelector !== undefined ? { contentSelector } : {}),
			...(contentHtml !== undefined ? { contentHtml } : {}),
		}),
	};
}

/**
 * Pure host extraction from an absolute URL (scheme prefix, authority up
 * to the first path/query/fragment char, port stripped). No host globals.
 */
function extractHost(url: string): string | undefined {
	const schemeEnd = url.indexOf('://');
	if (schemeEnd < 0) return undefined;
	let authority = url.slice(schemeEnd + 3);
	for (const stop of ['/', '?', '#']) {
		const index = authority.indexOf(stop);
		if (index >= 0) authority = authority.slice(0, index);
	}
	const colon = authority.lastIndexOf(':');
	if (colon >= 0) authority = authority.slice(0, colon);
	authority = authority.toLowerCase();
	return authority === '' ? undefined : authority;
}

/**
 * Exact host, subdomain, or `*.suffix` pattern match, case-insensitive. A
 * plain host pattern (e.g. `reddit.com`) matches the host itself *and* its
 * subdomains (`old.reddit.com`), mirroring the legacy registry's
 * `domain.includes(pattern)` behavior with host-boundary semantics; the
 * `*.suffix` form is accepted and equivalent.
 */
function hostMatchesPattern(host: string, pattern: string): boolean {
	const normalized = pattern.toLowerCase().replace(/^\*\./, '');
	return host === normalized || host.endsWith(`.${normalized}`);
}

/** Bounded, control-character-free description of a thrown value. */
function describeThrown(thrown: unknown): string {
	const message =
		thrown instanceof Error ? thrown.message : 'runner port rejected with a non-error value';
	return message.replace(/[\u0000-\u001F\u007F]/g, ' ').slice(0, 256);
}

/** One closed-set `'failed'` outcome with a stable error code. */
function failedOutcome(code: string, message: string): SourceLoadOutcome {
	return {
		status: 'failed',
		error: Object.freeze({
			code,
			message: message.replace(/[\u0000-\u001F\u007F]/g, ' ').slice(0, 512),
		}),
	};
}

function sanitizeExplanation(value: string): string {
	return value.replace(/[\u0000-\u001F\u007F]/g, ' ').slice(0, 512);
}

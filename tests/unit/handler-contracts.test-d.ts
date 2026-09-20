import type {
	DomElement,
	HandlerContext,
	HandlerDefinition,
	HandlerResult,
} from '../../src/handlers/contracts';

declare const element: DomElement;
declare const context: Readonly<HandlerContext>;

const handler: HandlerDefinition = {
	id: 'fixture.recover',
	version: '1.0.0',
	stage: 'recover',
	paramsSchema: {
		mode: { type: 'string', required: true },
	},
	dependencies: [],
	applies: (node, readContext) => {
		void node.tagName;
		void readContext.params;
		return true;
	},
	run: (node, runContext) => {
		void node;
		void runContext.adapter;
		return {
			changed: false,
			status: 'skipped',
			diagnostics: [],
			provenance: [],
		};
	},
};

void handler;

// @ts-expect-error Handler stages are closed to recover and normalize.
const invalidStage: HandlerDefinition = { ...handler, stage: 'find' };
void invalidStage;

declare const concreteElement: Element;
// @ts-expect-error Concrete DOM Elements must not cross the narrow DomElement port.
const invalidDomPort: DomElement = concreteElement;
void invalidDomPort;

// @ts-expect-error Handler context is readonly.
context.params = {};
// @ts-expect-error DomElement snapshots are readonly.
element.tagName = 'section';

// @ts-expect-error The ABI exposes no network/global fetch capability.
void context.fetch;
// @ts-expect-error A handler cannot reach browser storage through context.
void context.storage;
// @ts-expect-error A handler cannot reach an exporter through context.
void context.exporter;

// @ts-expect-error Failed results must still provide changed, diagnostics, and provenance.
const incompleteResult: HandlerResult = { status: 'failed' };
void incompleteResult;
const invalidResultStatus: HandlerResult = {
	changed: false,
	// @ts-expect-error Unknown result statuses are rejected by the closed union.
	status: 'error',
	diagnostics: [],
	provenance: [],
};
void invalidResultStatus;

import { DOMParser, parseHTML } from 'linkedom';

// Turndown's browser build checks for window.DOMParser at module load time.
// Provide it from linkedom so turndown can parse HTML strings in Workers.
if (!Reflect.has(globalThis, 'DOMParser')) {
	Reflect.set(globalThis, 'DOMParser', DOMParser);
}
if (!Reflect.has(globalThis, 'window')) {
	Reflect.set(globalThis, 'window', globalThis);
}
if (!Reflect.has(globalThis, 'document')) {
	// Create a minimal document for turndown's canParseHTMLNatively() check
	const { document } = parseHTML('');
	Reflect.set(globalThis, 'document', document);
}
if (!Reflect.has(globalThis, 'Node')) {
	Reflect.set(globalThis, 'Node', {
		ELEMENT_NODE: 1,
		TEXT_NODE: 3,
	});
}

// Stub getComputedStyle — linkedom doesn't implement it.
// Defuddle uses it for empty-element cleanup; returning a minimal
// object with display:'' lets the logic proceed without errors.
if (!Reflect.has(globalThis, 'getComputedStyle')) {
	Reflect.set(globalThis, 'getComputedStyle', () => ({ display: '' }));
}

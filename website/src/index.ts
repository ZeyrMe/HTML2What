import './polyfill';
import Stripe from 'stripe';
import { getLandingPage } from './landing';
import { getPlaygroundPage } from './playground';
import { getDocsPage } from './docs';
import { getTermsPage } from './terms';
import { getPrivacyPage } from './privacy';
import { getPricingPage } from './pricing';
import { getSuccessPage } from './success';
import { getPageMarkdown, markdownPaths } from './page-markdown';
import { convertToHtml, convertToMarkdown, formatResponse, parseHtml } from './convert';
import type { ConversionResult } from './convert';
import { getBoolean, getNumber, getPath, getRecord, getString } from '../../src/utils/unknown';
import { readResponseBytes } from '../../src/utils/response';

const PRIMARY_HOST = 'defuddle.md';
const BLOCKED_HOSTS = [PRIMARY_HOST, 'defuddle.dev', 'localhost'];

const STATIC_PAGES = new Set(['/', '', '/playground', '/docs', '/terms', '/privacy', '/pricing', '/favicon.ico', ...markdownPaths]);
const CACHE_TTL = 300; // 5 minutes
const MONTHLY_RATE_LIMIT = 1000;

const BLOCKS: Record<string, { requests: number; price: number; name: string }> = {
	'1000': { requests: 1000, price: 500, name: '1,000 requests' },
	'10000': { requests: 10000, price: 4000, name: '10,000 requests' },
	'100000': { requests: 100000, price: 30000, name: '100,000 requests' },
};

type Env = {
	RATE_LIMIT?: KVNamespace;
	STRIPE_SECRET_KEY?: string;
	STRIPE_WEBHOOK_SECRET?: string;
	API_KEY_BALANCES: DurableObjectNamespace;
	CHECKOUT_FULFILLMENTS: DurableObjectNamespace;
};

type SessionRecord = {
	status: 'pending' | 'completed';
	api_key: string;
	block: string;
	stripe_session_id: string;
};

type ApiKeyMutationResult = {
	ok: boolean;
	exists: boolean;
	remaining: number;
};

type ApiKeyAuthResult =
	| { ok: true; apiKey: string }
	| { ok: false; response: Response };

function parseSessionRecord(value: unknown): SessionRecord | null {
	const status = getString(value, 'status');
	const apiKey = getString(value, 'api_key');
	const block = getString(value, 'block');
	const stripeSessionId = getString(value, 'stripe_session_id');
	if ((status !== 'pending' && status !== 'completed') || !apiKey || !block || !stripeSessionId) return null;
	return { status, api_key: apiKey, block, stripe_session_id: stripeSessionId };
}

function parseApiKeyMutationResult(value: unknown): ApiKeyMutationResult {
	const ok = getBoolean(value, 'ok');
	const exists = getBoolean(value, 'exists');
	const remaining = getNumber(value, 'remaining');
	if (ok === undefined || exists === undefined || remaining === undefined) {
		throw new Error('Invalid API key service response');
	}
	return { ok, exists, remaining };
}

type EdgeCacheStorage = CacheStorage & { default: Cache };

function hasDefaultCache(storage: CacheStorage): storage is EdgeCacheStorage {
	return 'default' in storage;
}

function getDefaultCache(): Cache {
	if (!hasDefaultCache(caches)) {
		throw new Error('Default edge cache is unavailable');
	}

	return caches.default;
}

function isLocal(url: URL): boolean {
	return url.hostname === 'localhost' || url.hostname === '127.0.0.1';
}

/** RFC-6201 Story D: cache decisions use canonical output/diagnostics only. */
function hasCacheableResult(result: ConversionResult): boolean {
	if (result.status !== 'success') return false;
	if (result.output.trim() !== '') return true;
	return (result.profile?.metadata.claims.length ?? 0) > 0;
}

export default {
	async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
		try {
			// Bound actual streamed bytes before JSON, form or webhook parsing allocates more data.
			if (request.body) {
				try {
					const body = await readResponseBytes(new Response(request.body, { headers: request.headers }));
					request = new Request(request, { body });
				} catch (error) {
					const tooLarge = error instanceof Error && error.message === 'Response too large (max 5MB)';
					return errorResponse(tooLarge ? 'Request body too large (max 5MB).' : 'Could not read request body.', tooLarge ? 413 : 400);
				}
			}
			const url = new URL(request.url);
			const path = url.pathname;
			const useCache = !isLocal(url);

			// Redirect defuddle.dev to defuddle.md
			if (url.hostname.includes('defuddle.dev')) {
				const redirectUrl = new URL(request.url);
				redirectUrl.hostname = PRIMARY_HOST;
				return Response.redirect(redirectUrl.toString(), 301);
			}

			// Cache static pages at the edge
			if (useCache && request.method === 'GET' && STATIC_PAGES.has(path)) {
				const cache = getDefaultCache();
				const cacheKey = new Request(url.toString(), request);
				const cachedResponse = await cache.match(cacheKey);
				if (cachedResponse) {
					return cachedResponse;
				}

				const response = await handleRequest(request, url, path, env, ctx, useCache);
				if (response.ok && response.status !== 204 && response.status !== 205) {
					ctx.waitUntil(cache.put(cacheKey, response.clone()));
				}
				return response;
			}

			return await handleRequest(request, url, path, env, ctx, useCache);
		} catch {
			return errorResponse('An unexpected error occurred.', 500);
		}
	},
} satisfies ExportedHandler<Env>;

// --- Shared helpers ---

function toHex(bytes: Uint8Array): string {
	return Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join('');
}

function getClientIp(request: Request): string {
	return request.headers.get('cf-connecting-ip') || request.headers.get('x-forwarded-for') || 'unknown';
}

function htmlResponse(body: string, privateResponse = false): Response {
	return new Response(body, {
		headers: {
			'Content-Type': 'text/html; charset=utf-8',
			'Cache-Control': privateResponse ? 'no-store' : 'public, max-age=3600',
			'Referrer-Policy': 'no-referrer',
			'X-Content-Type-Options': 'nosniff',
		},
	});
}

function jsonResponse(data: unknown, status = 200): Response {
	return new Response(JSON.stringify(data), {
		status,
		headers: {
			'Content-Type': 'application/json; charset=utf-8',
			'Access-Control-Allow-Origin': '*',
			'Cache-Control': 'no-store',
			'X-Content-Type-Options': 'nosniff',
		},
	});
}

function errorResponse(message: string, status: number): Response {
	return jsonResponse({ error: message }, status);
}

// --- Rate limiting ---

function getRateLimitKey(ip: string): string {
	const now = new Date();
	const month = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
	return `rate:${ip}:${month}`;
}

function secondsUntilMonthEnd(): number {
	const now = new Date();
	const nextMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
	return Math.ceil((nextMonth.getTime() - now.getTime()) / 1000);
}

async function checkRateLimit(kv: KVNamespace, ip: string): Promise<{ allowed: boolean; count: number }> {
	const key = getRateLimitKey(ip);
	const value = await kv.get(key);
	const count = value ? parseInt(value, 10) : 0;
	return { allowed: count < MONTHLY_RATE_LIMIT, count };
}

async function incrementRateLimit(kv: KVNamespace, ip: string): Promise<void> {
	const key = getRateLimitKey(ip);
	const value = await kv.get(key);
	const count = value ? parseInt(value, 10) : 0;
	await kv.put(key, String(count + 1), { expirationTtl: secondsUntilMonthEnd() });
}

// --- API key helpers ---

const API_KEY_PATTERN = /^df_[0-9a-f]{48}$/;

function generateApiKey(): string {
	const bytes = new Uint8Array(24);
	crypto.getRandomValues(bytes);
	return 'df_' + toHex(bytes);
}

function generateSessionToken(): string {
	const bytes = new Uint8Array(32);
	crypto.getRandomValues(bytes);
	return toHex(bytes);
}

function isValidApiKey(key: string): boolean {
	return API_KEY_PATTERN.test(key);
}

async function hashForMetadata(value: string): Promise<string> {
	const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
	return toHex(new Uint8Array(hash)).slice(0, 16);
}

function getStripe(env: Env): Stripe {
	const secretKey = env.STRIPE_SECRET_KEY;
	if (!secretKey) throw new Error('Stripe is not configured');
	return new Stripe(secretKey, { apiVersion: '2025-04-30.basil' as Stripe.LatestApiVersion });
}

function getApiKeyBalanceStub(env: Env, apiKey: string): DurableObjectStub {
	return env.API_KEY_BALANCES.get(env.API_KEY_BALANCES.idFromName(apiKey));
}

function getCheckoutFulfillmentStub(env: Env, stripeSessionId: string): DurableObjectStub {
	return env.CHECKOUT_FULFILLMENTS.get(env.CHECKOUT_FULFILLMENTS.idFromName(stripeSessionId));
}

async function doApiKeyFetch(
	env: Env,
	apiKey: string,
	action: 'status' | 'credit' | 'consume',
	extra?: Record<string, unknown>,
): Promise<ApiKeyMutationResult> {
	const response = await getApiKeyBalanceStub(env, apiKey).fetch(`https://internal/${action}`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ apiKey, ...extra }),
	});
	const result: unknown = await response.json();
	return parseApiKeyMutationResult(result);
}

function getApiKeyStatus(env: Env, apiKey: string) {
	return doApiKeyFetch(env, apiKey, 'status');
}

function creditApiKey(env: Env, apiKey: string, delta: number) {
	return doApiKeyFetch(env, apiKey, 'credit', { delta });
}

function consumeApiKeyRequest(env: Env, apiKey: string) {
	return doApiKeyFetch(env, apiKey, 'consume');
}

function getBearerApiKey(request: Request): ApiKeyAuthResult {
	const authHeader = request.headers.get('authorization');
	if (!authHeader?.startsWith('Bearer ')) {
		return { ok: false, response: errorResponse('Missing Authorization: Bearer API key.', 401) };
	}

	const apiKey = authHeader.slice(7);
	if (!isValidApiKey(apiKey)) {
		return { ok: false, response: errorResponse('Invalid API key format.', 401) };
	}

	return { ok: true, apiKey };
}

function constantTimeEquals(a: string, b: string): boolean {
	if (a.length !== b.length) return false;
	let mismatch = 0;
	for (let i = 0; i < a.length; i++) {
		mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
	}
	return mismatch === 0;
}

// --- Stripe helpers ---

async function verifyStripeWebhook(payload: string, signature: string, secret: string): Promise<boolean> {
	let timestamp: string | null = null;
	const v1Values: string[] = [];
	for (const part of signature.split(',')) {
		const [k, v] = part.split('=');
		if (!k || !v) continue;
		if (k === 't') timestamp = v;
		if (k === 'v1') v1Values.push(v);
	}

	if (!timestamp || v1Values.length === 0) return false;

	const parsedTimestamp = parseInt(timestamp, 10);
	if (!Number.isFinite(parsedTimestamp)) return false;

	// Reject signatures outside the 5 minute tolerance window.
	const age = Math.floor(Date.now() / 1000) - parsedTimestamp;
	if (Math.abs(age) > 300) return false;

	const signedPayload = `${parsedTimestamp}.${payload}`;
	const key = await crypto.subtle.importKey(
		'raw',
		new TextEncoder().encode(secret),
		{ name: 'HMAC', hash: 'SHA-256' },
		false,
		['sign'],
	);
	const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(signedPayload));
	const expected = toHex(new Uint8Array(sig));

	return v1Values.some(v1 => constantTimeEquals(expected, v1));
}

async function createCheckoutFlow(
	env: Env,
	url: URL,
	apiKey: string,
	blockId: string,
	isTopup: boolean,
): Promise<Response> {
	const rateLimit = env.RATE_LIMIT;
	if (!rateLimit) return errorResponse('Payments not configured.', 503);
	const block = BLOCKS[blockId];
	if (!block) {
		return errorResponse(`Invalid block. Options: ${Object.keys(BLOCKS).join(', ')}`, 400);
	}

	const sessionToken = generateSessionToken();
	const keyHash = await hashForMetadata(apiKey);
	const stripe = getStripe(env);
	const baseUrl = `${url.protocol}//${url.host}`;

	const session = await stripe.checkout.sessions.create({
		mode: 'payment',
		line_items: [{
			price_data: {
				currency: 'usd',
				unit_amount: block.price,
				product_data: { name: `Defuddle API — ${block.name}${isTopup ? ' (top-up)' : ''}` },
			},
			quantity: 1,
		}],
		metadata: { key_hash: keyHash, block: blockId, ...(isTopup && { topup: 'true' }) },
		success_url: `${baseUrl}/success?session=${sessionToken}`,
		cancel_url: `${baseUrl}/pricing`,
	});

	await Promise.all([
		rateLimit.put(`session:${sessionToken}`, JSON.stringify({
			status: 'pending',
			api_key: apiKey,
			block: blockId,
			stripe_session_id: session.id,
		} satisfies SessionRecord), { expirationTtl: 86400 }),
		rateLimit.put(`stripe_session:${session.id}`, sessionToken, {
			expirationTtl: 86400,
		}),
	]);

	return jsonResponse({
		checkout_url: session.url,
		session_id: sessionToken,
	});
}

// --- Request handler ---

async function handleRequest(request: Request, url: URL, path: string, env: Env, ctx: ExecutionContext, useCache: boolean): Promise<Response> {
	// Landing page
	if (path === '/' || path === '') {
		return htmlResponse(getLandingPage());
	}

	// Handle CORS preflight
	if (request.method === 'OPTIONS') {
		return new Response(null, {
			headers: {
				'Access-Control-Allow-Origin': '*',
				'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
				'Access-Control-Allow-Headers': 'Content-Type, Authorization',
			},
		});
	}

	// favicon
	if (path === '/favicon.ico') {
		return new Response(null, { status: 204 });
	}

	// Playground
	if (path === '/playground') {
		let prefillHtml = '';
		if (request.method === 'POST') {
			try {
				const formData = await request.formData();
				prefillHtml = formData.get('html')?.toString() || '';
			} catch {}
		}
		return htmlResponse(getPlaygroundPage(prefillHtml), request.method === 'POST');
	}

	// API: parse HTML to markdown
	if (path === '/api/parse' && request.method === 'POST') {
		try {
			const body: unknown = await request.json();
			const html = getString(body, 'html');
			if (!html) {
				return errorResponse('Missing "html" field in request body.', 400);
			}
			const result = await parseHtml(html, getString(body, 'url') || '');
			return jsonResponse(result);
		} catch {
			return errorResponse('Could not parse the document.', 500);
		}
	}

	// Static pages
	const markdown = getPageMarkdown(path);
	if (markdown !== undefined) return new Response(markdown, {
		headers: { 'Content-Type': 'text/markdown; charset=utf-8', 'X-Content-Type-Options': 'nosniff' },
	});
	if (path === '/docs') return htmlResponse(getDocsPage());
	if (path === '/terms') return htmlResponse(getTermsPage());
	if (path === '/privacy') return htmlResponse(getPrivacyPage());
	if (path === '/pricing') return htmlResponse(getPricingPage());
	if (path === '/success') return htmlResponse(getSuccessPage(url.searchParams.get('session') || ''), true);

	// --- API key routes ---

	// List available blocks
	if ((path === '/api/keys' || path === '/api/keys/blocks') && request.method === 'GET') {
		const blocks = Object.entries(BLOCKS).map(([id, b]) => ({
			id,
			requests: b.requests,
			price: `$${(b.price / 100).toFixed(2)}`,
		}));
		return jsonResponse({
			blocks,
			usage: 'POST /api/keys with {"block":"1000"} to purchase.',
		});
	}

	// Create new API key (buy a block)
	if (path === '/api/keys' && request.method === 'POST') {
		if (!env.STRIPE_SECRET_KEY || !env.RATE_LIMIT) {
			return errorResponse('Payments not configured.', 503);
		}

		const body: unknown = await request.json();
		const apiKey = generateApiKey();
		return createCheckoutFlow(env, url, apiKey, getString(body, 'block') || '1000', false);
	}

	// Poll for key after checkout
	const sessionMatch = path.match(/^\/api\/keys\/sessions\/(.+)$/);
	if (sessionMatch && request.method === 'GET') {
		if (!env.RATE_LIMIT) return errorResponse('Not configured.', 503);

		const sessionId = sessionMatch[1];
		const data = await env.RATE_LIMIT.get(`session:${sessionId}`);
		if (!data) {
			return errorResponse('Session not found.', 404);
		}

		const session = parseSessionRecord(JSON.parse(data));
		if (!session) return errorResponse('Invalid session data.', 500);
		if (session.status === 'pending') {
			return jsonResponse({ status: 'pending' }, 202);
		}

		const remaining = (await getApiKeyStatus(env, session.api_key)).remaining;
		return jsonResponse({
			status: 'completed',
			api_key: session.api_key,
			remaining,
		});
	}

	// Top up existing key
	if (path === '/api/keys/topup' && request.method === 'POST') {
		if (!env.STRIPE_SECRET_KEY || !env.RATE_LIMIT) {
			return errorResponse('Payments not configured.', 503);
		}

		const auth = getBearerApiKey(request);
		if (!auth.ok) return auth.response;

		const keyStatus = await getApiKeyStatus(env, auth.apiKey);
		if (!keyStatus.exists) {
			return errorResponse('API key not found.', 404);
		}

		const body: unknown = await request.json();
		return createCheckoutFlow(env, url, auth.apiKey, getString(body, 'block') || '1000', true);
	}

	// Check usage
	if (path === '/api/keys/usage' && request.method === 'GET') {
		if (!env.RATE_LIMIT) return errorResponse('Not configured.', 503);

		const auth = getBearerApiKey(request);
		if (!auth.ok) return auth.response;

		const keyStatus = await getApiKeyStatus(env, auth.apiKey);
		if (!keyStatus.exists) {
			return errorResponse('API key not found.', 404);
		}
		return jsonResponse({ remaining: keyStatus.remaining });
	}

	// Stripe webhook
	if (path === '/api/webhooks/stripe' && request.method === 'POST') {
		if (!env.STRIPE_WEBHOOK_SECRET || !env.RATE_LIMIT) {
			return errorResponse('Webhook not configured.', 503);
		}

		const body = await request.text();
		const signature = request.headers.get('stripe-signature');
		if (!signature) {
			return errorResponse('Missing signature.', 400);
		}

		const valid = await verifyStripeWebhook(body, signature, env.STRIPE_WEBHOOK_SECRET);
		if (!valid) {
			return errorResponse('Invalid signature.', 401);
		}

		const event: unknown = JSON.parse(body);

		if (getString(event, 'type') === 'checkout.session.completed') {
			const stripeSession = getPath(event, ['data', 'object']);
			const stripeSessionId = getString(stripeSession, 'id');
			const blockId = getString(getRecord(stripeSession, 'metadata'), 'block');

			// Look up our session token from the Stripe session ID
			const sessionToken = stripeSessionId ? await env.RATE_LIMIT.get(`stripe_session:${stripeSessionId}`) : null;
			if (sessionToken && stripeSessionId && blockId && BLOCKS[blockId]) {
				const fulfillmentResponse = await getCheckoutFulfillmentStub(env, stripeSessionId).fetch('https://internal/process', {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({ sessionToken, blockId }),
				});
				if (!fulfillmentResponse.ok) {
					const message = await fulfillmentResponse.text();
					return errorResponse(message || 'Webhook fulfillment failed.', 500);
				}
			}
		}

		return jsonResponse({ received: true });
	}

	// --- URL conversion route (catch-all) ---

	// Unknown API routes should 404, not fall through to URL conversion
	if (path.startsWith('/api/')) {
		return errorResponse('Not found.', 404);
	}

	// Check for /html/ prefix — returns clean HTML instead of markdown
	const htmlMode = path.startsWith('/html/');
	const urlPath = htmlMode ? path.slice(5) : path;

	// Parse target URL from path
	let targetUrl = urlPath.replace(/^\/+/, '');
	try {
		targetUrl = decodeURIComponent(targetUrl);
	} catch {
		return errorResponse('Invalid URL. Please provide a valid web address.', 400);
	}

	if (!targetUrl.match(/^https?:\/\//)) {
		targetUrl = 'https://' + targetUrl;
	}

	// Validate URL
	let parsedTarget: URL;
	try {
		parsedTarget = new URL(targetUrl);
	} catch {
		return errorResponse('Invalid URL. Please provide a valid web address.', 400);
	}
	if (!['http:', 'https:'].includes(parsedTarget.protocol) || parsedTarget.username || parsedTarget.password) {
		return errorResponse('Cannot convert this URL.', 400);
	}
	// The service credential belongs only to this request, never the source or cache key.
	for (const [name, value] of url.searchParams) {
		if (name !== 'key') parsedTarget.searchParams.append(name, value);
	}
	targetUrl = parsedTarget.href;

	// Block self-referential requests
	if (BLOCKED_HOSTS.some(host => parsedTarget.hostname.includes(host))) {
		return errorResponse('Cannot convert this URL.', 400);
	}

	// Extract preferred language from Accept-Language header (first tag, strip q-value)
	const language = request.headers.get('Accept-Language')?.split(',')[0]?.split(';')[0]?.trim() || undefined;

	// Build cache key before auth so we can check cache before consuming API key credits
	// Include language so different locales don't share cached results
	const cacheUrl = new URL(targetUrl, 'https://defuddle.md');
	if (htmlMode) cacheUrl.searchParams.set('_fmt', 'html');
	if (language) cacheUrl.searchParams.set('_lang', language);
	const cacheKey = useCache ? new Request(cacheUrl.toString()) : null;

	// Auth: check for API key (header or query param) or fall back to IP rate limit
	const authHeader = request.headers.get('authorization');
	let apiKey: string | null = null;

	if (authHeader?.startsWith('Bearer ')) {
		apiKey = authHeader.slice(7);
	} else {
		apiKey = url.searchParams.get('key');
	}

	if (apiKey) {
		if (!isValidApiKey(apiKey)) {
			return errorResponse('Invalid API key format.', 401);
		}

		// Check cache before consuming a credit
		if (cacheKey) {
			const cachedResponse = await getDefaultCache().match(cacheKey);
			if (cachedResponse) return cachedResponse;
		}

		// Atomically decrement balance before doing work
		const consumeResult = await consumeApiKeyRequest(env, apiKey);
		if (!consumeResult.ok) {
			if (!consumeResult.exists) {
				return errorResponse('API key not found.', 404);
			}
			return errorResponse('API key has no remaining requests. Purchase more at /api/keys or top up at /api/keys/topup with Authorization: Bearer YOUR_KEY.', 402);
		}
	} else {
		// IP-based rate limiting for unauthenticated requests
		const ip = getClientIp(request);
		if (env.RATE_LIMIT) {
			const { allowed } = await checkRateLimit(env.RATE_LIMIT, ip);
			if (!allowed) {
				return new Response('Error: Monthly rate limit exceeded (1,000 requests/month). Purchase API keys at /api/keys for higher limits.', {
					status: 429,
					headers: {
						'Access-Control-Allow-Origin': '*',
						'Retry-After': String(secondsUntilMonthEnd()),
						'X-RateLimit-Limit': String(MONTHLY_RATE_LIMIT),
						'X-RateLimit-Remaining': '0',
					},
				});
			}
		}

		// Check cache for unauthenticated requests (after rate limit check)
		if (cacheKey) {
			const cachedResponse = await getDefaultCache().match(cacheKey);
			if (cachedResponse) {
				if (env.RATE_LIMIT) {
					ctx.waitUntil(incrementRateLimit(env.RATE_LIMIT, ip));
				}
				return cachedResponse;
			}
		}
	}

	try {
		const result = htmlMode
			? await convertToHtml(targetUrl, language)
			: await convertToMarkdown(targetUrl, language);
		if (result.status === 'failure') {
			return errorResponse(`Conversion failed: ${result.error.code}`, 502);
		}
		const body = htmlMode ? result.output : formatResponse(result, targetUrl);
		const contentType = htmlMode ? 'text/html; charset=utf-8' : 'text/markdown; charset=utf-8';

		// Cache when the canonical output has content, or when the profile carries
		// metadata claims (e.g. YouTube without transcript — avoids hammering
		// InnerTube on every request)
		const shouldCache = hasCacheableResult(result);

		const response = new Response(body, {
			headers: {
				'Content-Type': contentType,
				'Access-Control-Allow-Origin': '*',
				'X-Content-Type-Options': 'nosniff',
				'Referrer-Policy': 'no-referrer',
				...(htmlMode && {
					'Content-Security-Policy': "sandbox; default-src 'none'; img-src https: http:; base-uri 'none'; form-action 'none'",
				}),
				...(cacheKey && shouldCache && {
					'Cache-Control': `s-maxage=${CACHE_TTL}`,
				}),
			},
		});

		if (cacheKey && shouldCache) {
			ctx.waitUntil(getDefaultCache().put(cacheKey, response.clone()));
		}

		// Only count IP rate limit for unauthenticated requests
		if (!apiKey && env.RATE_LIMIT) {
			ctx.waitUntil(incrementRateLimit(env.RATE_LIMIT, getClientIp(request)));
		}

		return response;
	} catch {
		return errorResponse('Could not convert the document.', 502);
	}
}

export class ApiKeyBalanceDO implements DurableObject {
	private readonly ctx: DurableObjectState;
	private readonly env: Env;
	private initialized = false;

	constructor(ctx: DurableObjectState, env: Env) {
		this.ctx = ctx;
		this.env = env;
	}

	private async ensureInitialized(apiKey: string): Promise<void> {
		if (this.initialized) return;

		const stored = await this.ctx.storage.get<boolean>('initialized');
		if (stored) {
			this.initialized = true;
			return;
		}

		let balance = 0;
		let exists = false;
		if (this.env.RATE_LIMIT) {
			const kvValue = await this.env.RATE_LIMIT.get(`key:${apiKey}`);
			if (kvValue !== null) {
				balance = parseInt(kvValue, 10) || 0;
				exists = true;
			}
		}

		await this.ctx.storage.put({
			initialized: true,
			exists,
			balance,
		});
		this.initialized = true;
	}

	private async mirrorToKv(apiKey: string, balance: number): Promise<void> {
		if (!this.env.RATE_LIMIT) return;
		await this.env.RATE_LIMIT.put(`key:${apiKey}`, String(balance));
	}

	private async status(apiKey: string): Promise<ApiKeyMutationResult> {
		return await this.ctx.blockConcurrencyWhile(async () => {
			await this.ensureInitialized(apiKey);
			const [exists, balance] = await Promise.all([
				this.ctx.storage.get<boolean>('exists'),
				this.ctx.storage.get<number>('balance'),
			]);
			return {
				ok: true,
				exists: Boolean(exists),
				remaining: balance ?? 0,
			};
		});
	}

	private async credit(apiKey: string, delta: number): Promise<ApiKeyMutationResult> {
		return await this.ctx.blockConcurrencyWhile(async () => {
			await this.ensureInitialized(apiKey);
			const current = (await this.ctx.storage.get<number>('balance')) ?? 0;
			const updated = Math.max(0, current + delta);
			await this.ctx.storage.put({
				exists: true,
				balance: updated,
			});
			await this.mirrorToKv(apiKey, updated);
			return {
				ok: true,
				exists: true,
				remaining: updated,
			};
		});
	}

	private async consume(apiKey: string): Promise<ApiKeyMutationResult> {
		return await this.ctx.blockConcurrencyWhile(async () => {
			await this.ensureInitialized(apiKey);
			const exists = (await this.ctx.storage.get<boolean>('exists')) ?? false;
			const current = (await this.ctx.storage.get<number>('balance')) ?? 0;
			if (!exists) {
				return {
					ok: false,
					exists: false,
					remaining: 0,
				};
			}
			if (current <= 0) {
				return {
					ok: false,
					exists: true,
					remaining: 0,
				};
			}

			const updated = current - 1;
			await this.ctx.storage.put('balance', updated);
			await this.mirrorToKv(apiKey, updated);
			return {
				ok: true,
				exists: true,
				remaining: updated,
			};
		});
	}

	async fetch(request: Request): Promise<Response> {
		const { pathname } = new URL(request.url);
		const body: unknown = await request.json();
		const apiKey = getString(body, 'apiKey');
		if (!apiKey || !isValidApiKey(apiKey)) {
			return jsonResponse({ ok: false, exists: false, remaining: 0 }, 400);
		}

		if (pathname === '/status') {
			return jsonResponse(await this.status(apiKey));
		}
		if (pathname === '/credit') {
			return jsonResponse(await this.credit(apiKey, getNumber(body, 'delta') ?? 0));
		}
		if (pathname === '/consume') {
			return jsonResponse(await this.consume(apiKey));
		}
		return errorResponse('Not found.', 404);
	}
}

export class CheckoutFulfillmentDO implements DurableObject {
	private readonly ctx: DurableObjectState;
	private readonly env: Env;

	constructor(ctx: DurableObjectState, env: Env) {
		this.ctx = ctx;
		this.env = env;
	}

	async fetch(request: Request): Promise<Response> {
		const { pathname } = new URL(request.url);
		if (pathname !== '/process' || request.method !== 'POST') {
			return errorResponse('Not found.', 404);
		}

		const body: unknown = await request.json();
		const sessionToken = getString(body, 'sessionToken');
		const requestedBlockId = getString(body, 'blockId');
		const rateLimit = this.env.RATE_LIMIT;
		if (!sessionToken || !requestedBlockId || !BLOCKS[requestedBlockId] || !rateLimit) {
			return errorResponse('Invalid request.', 400);
		}

		return await this.ctx.blockConcurrencyWhile(async () => {
			const processed = await this.ctx.storage.get<boolean>('processed');
			if (processed) {
				return jsonResponse({ processed: true, duplicate: true });
			}

			const sessionData = await rateLimit.get(`session:${sessionToken}`);
			if (!sessionData) {
				return errorResponse('Session not found.', 404);
			}

			const session = parseSessionRecord(JSON.parse(sessionData));
			if (!session) return errorResponse('Invalid session data.', 500);
			const blockId = session.block || requestedBlockId;
			if (!BLOCKS[blockId]) {
				return errorResponse('Invalid block.', 400);
			}
			if (session.block && session.block !== requestedBlockId) {
				return errorResponse('Block mismatch.', 409);
			}

			await creditApiKey(this.env, session.api_key, BLOCKS[blockId].requests);

			session.status = 'completed';
			await rateLimit.put(`session:${sessionToken}`, JSON.stringify(session), {
				expirationTtl: 86400,
			});
			await this.ctx.storage.put({
				processed: true,
				sessionToken,
				apiKey: session.api_key,
				blockId,
			});

			return jsonResponse({ processed: true, duplicate: false });
		});
	}
}

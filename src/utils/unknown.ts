export type UnknownRecord = Record<string, unknown>;

export function isRecord(value: unknown): value is UnknownRecord {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function getRecord(value: unknown, key: string): UnknownRecord | undefined {
	if (!isRecord(value)) return undefined;
	const child = value[key];
	return isRecord(child) ? child : undefined;
}

export function getArray(value: unknown, key: string): unknown[] | undefined {
	if (!isRecord(value)) return undefined;
	const child = value[key];
	return Array.isArray(child) ? child : undefined;
}

export function getString(value: unknown, key: string): string | undefined {
	if (!isRecord(value)) return undefined;
	const child = value[key];
	return typeof child === 'string' ? child : undefined;
}

export function getNumber(value: unknown, key: string): number | undefined {
	if (!isRecord(value)) return undefined;
	const child = value[key];
	return typeof child === 'number' && Number.isFinite(child) ? child : undefined;
}

export function getBoolean(value: unknown, key: string): boolean | undefined {
	if (!isRecord(value)) return undefined;
	const child = value[key];
	return typeof child === 'boolean' ? child : undefined;
}

export function getPath(value: unknown, path: readonly string[]): unknown {
	let current = value;
	for (const key of path) {
		if (!isRecord(current)) return undefined;
		current = current[key];
	}
	return current;
}

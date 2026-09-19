export function requireElement<T extends Element>(value: T | null, description: string): T {
	if (!value) throw new Error(`Missing required element: ${description}`);
	return value;
}

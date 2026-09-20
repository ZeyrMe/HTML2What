import { createResourceRegistry, type ResourceId, type ResourceInput } from '../../src/profile/resources';

const input: ResourceInput = { url: 'https://example.com/image.png' };
const result = createResourceRegistry([input], 'https://example.com/');
if (result.ok) {
	for (const resource of result.value.resources) {
		const id: ResourceId = resource.id;
		void id;
	}
}

// @ts-expect-error ResourceId is branded and cannot be supplied as an arbitrary string.
const invalidId: ResourceId = 'r1';
void invalidId;

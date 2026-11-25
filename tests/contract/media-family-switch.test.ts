import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { parseDocument } from '../helpers';
import { recoverMediaFamily } from '../../src/stages/recover/media';
import { deduplicateMediaImages } from '../../src/stages/normalize/media-resources';

const fixtureUrl = 'https://www.example.com/article/test-article';

describe('media family recover pass (recover stage)', () => {
	test('promotes lazy noscript figures before the filter stage', () => {
		const html = readFileSync(`${__dirname}/../fixtures/issues--227-noscript-lazy-images.html`, 'utf8');
		const document = parseDocument(html, fixtureUrl);
		const root = document.querySelector('#maincontent');
		if (!root) throw new Error('fixture main content missing');

		const stats = recoverMediaFamily(root, document, fixtureUrl);

		expect(root.querySelectorAll('noscript')).toHaveLength(0);
		expect(Array.from(root.querySelectorAll('img')).map(image => image.getAttribute('src'))).toEqual([
			'https://www.example.com/images/hero.webp',
			'https://www.example.com/images/hero.webp',
			'https://www.example.com/images/gallery-1.jpg',
			'https://www.example.com/images/gallery-2.jpg',
			'https://www.example.com/images/inline-photo.jpg',
			'https://www.example.com/images/inline-photo-2.jpg',
		]);
		expect(stats.resourceInputs.map(input => input.url)).toEqual([
			'https://www.example.com/images/hero.webp',
			'https://www.example.com/images/gallery-1.jpg',
			'https://www.example.com/images/gallery-2.jpg',
			'https://www.example.com/images/inline-photo.jpg',
			'https://www.example.com/images/inline-photo-2.jpg',
		]);

		const afterFirstPass = root.innerHTML;
		const secondPass = recoverMediaFamily(root, document, fixtureUrl);
		expect(secondPass.processedCount).toBe(0);
		expect(root.innerHTML).toBe(afterFirstPass);
	});

	test('folds recovered resources into the frozen registry while deduplicating proven responsive images', () => {
		const document = parseDocument(
			'<main><figure><img alt="Hero" src="https://cdn.example/hero-w320.jpg"><img alt="Hero" src="https://cdn.example/hero-w1200.jpg" srcset="https://cdn.example/hero-w320.jpg 320w, https://cdn.example/hero-w1200.jpg 1200w"></figure></main>',
			fixtureUrl,
		);
		const root = document.querySelector('main');
		if (!root) throw new Error('synthetic main content missing');

		const result = deduplicateMediaImages(root, [
			{ url: 'https://cdn.example/hero-w1200.jpg', alt: 'Hero', source: 'src' },
			{ url: 'https://cdn.example/hero-w1200.jpg', title: 'Largest hero' },
		], fixtureUrl);

		expect(result.removedCount).toBe(1);
		expect(root.querySelectorAll('figure img')).toHaveLength(1);
		expect(result.registry?.resources).toEqual([
			{
				id: 'r1',
				url: 'https://cdn.example/hero-w1200.jpg',
				alt: 'Hero',
				source: 'src',
				title: 'Largest hero',
			},
		]);
		expect(Object.isFrozen(result.registry)).toBe(true);
	});

	test('includes a media root itself in the resource bridge', () => {
		const document = parseDocument('<img alt="Root image" data-src="/root.jpg">', fixtureUrl);
		const root = document.querySelector('img');
		if (!root) throw new Error('synthetic root image missing');

		const stats = recoverMediaFamily(root, document, fixtureUrl);

		expect(root.getAttribute('src')).toBe('https://www.example.com/root.jpg');
		expect(stats.resourceInputs).toEqual([
			{
				url: 'https://www.example.com/root.jpg',
				alt: 'Root image',
				source: 'data-src',
			},
		]);
	});
});

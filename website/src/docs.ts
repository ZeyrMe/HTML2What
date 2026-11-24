import { getDocsLayout } from './docs-layout';
import { docs } from './docs-data';

export function getDocsPage(): string {
	return getDocsLayout({
		id: 'docs',
		title: 'Documentation',
		description: 'HTML2What Engine API, local package installation and inherited HTTP integration.',
		intro: 'HTML2What converts web documents into a validated Profile and exports Markdown, HTML or plain text.',
		...docs,
	});
}

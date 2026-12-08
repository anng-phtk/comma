import type {
	CalendarEventItem,
	SpreadsheetColumnMeta,
} from '../contracts/metadata-contracts';

function serializeInline(node: Node): string {
	if (node.nodeType === Node.TEXT_NODE) {
		return node.textContent ?? '';
	}
	if (node.nodeType !== Node.ELEMENT_NODE) return '';

	const el = node as HTMLElement;
	const tag = el.tagName.toLowerCase();
	const inner = Array.from(el.childNodes).map(serializeInline).join('');

	switch (tag) {
		case 'strong':
		case 'b':
			return `**${inner}**`;
		case 'em':
		case 'i':
			return `*${inner}*`;
		case 'code':
			return `\`${inner}\``;
		case 'br':
			return '\n';
		case 'img': {
			const alt = el.getAttribute('alt')?.trim();
			return `[Image: ${alt || 'embedded image'}]`;
		}
		case 'a': {
			const href = el.getAttribute('href')?.trim();
			return href ? `[${inner || href}](${href})` : inner;
		}
		case 'mark':
			return inner;
		default:
			return inner;
	}
}

function serializeList(listEl: HTMLElement, ordered: boolean, depth = 0): string {
	const indent = '  '.repeat(depth);
	const lines: string[] = [];
	let index = 1;

	for (const child of Array.from(listEl.children)) {
		if (child.tagName.toLowerCase() !== 'li') continue;
		const prefix = ordered ? `${index++}. ` : '- ';
		const parts: string[] = [];
		const nested: string[] = [];

		for (const liChild of Array.from(child.childNodes)) {
			if (liChild.nodeType === Node.ELEMENT_NODE) {
				const tag = (liChild as HTMLElement).tagName.toLowerCase();
				if (tag === 'ul') {
					nested.push(serializeList(liChild as HTMLElement, false, depth + 1));
					continue;
				}
				if (tag === 'ol') {
					nested.push(serializeList(liChild as HTMLElement, true, depth + 1));
					continue;
				}
			}
			parts.push(serializeInline(liChild));
		}

		const lineText = parts.join('').replace(/\s+/g, ' ').trim();
		if (lineText) {
			lines.push(`${indent}${prefix}${lineText}`);
		}
		if (nested.length > 0) {
			lines.push(...nested);
		}
	}

	return lines.join('\n');
}

function serializeTable(tableEl: HTMLElement): string {
	const rows = Array.from(tableEl.querySelectorAll('tr'));
	if (rows.length === 0) return '';

	const mdRows: string[] = [];
	rows.forEach((tr, idx) => {
		const cells = Array.from(tr.children).map((cell) =>
			serializeInline(cell).replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim()
		);
		mdRows.push(`| ${cells.join(' | ')} |`);
		if (idx === 0) {
			mdRows.push(`| ${cells.map(() => '---').join(' | ')} |`);
		}
	});
	return mdRows.join('\n');
}

function serializeSpreadsheetWidget(el: HTMLElement): string {
	const title = el.getAttribute('data-widget-title') || 'Spreadsheet';
	const raw = el.getAttribute('data-widget-data');
	if (!raw) return `[Spreadsheet: ${title}]`;

	try {
		const parsed = JSON.parse(raw) as {
			columns?: SpreadsheetColumnMeta[];
			data?: Array<Array<string | number | boolean>>;
		};
		const rows = Array.isArray(parsed.data) ? parsed.data : [];
		const colCount = Math.max(
			parsed.columns?.length ?? 0,
			rows.reduce((max, r) => Math.max(max, r.length), 0)
		);
		if (colCount === 0) return `[Spreadsheet: ${title}]`;

		const headers = Array.from({ length: colCount }, (_, i) =>
			(parsed.columns?.[i]?.title || String.fromCharCode(65 + (i % 26))).replace(/\|/g, '\\|')
		);
		const mdLines: string[] = [
			`#### Spreadsheet: ${title}`,
			`| ${headers.join(' | ')} |`,
			`| ${headers.map(() => '---').join(' | ')} |`,
		];
		for (const row of rows) {
			const cells = Array.from({ length: colCount }, (_, i) =>
				String(row[i] ?? '').replace(/\|/g, '\\|').replace(/\s+/g, ' ')
			);
			mdLines.push(`| ${cells.join(' | ')} |`);
		}
		return mdLines.join('\n');
	} catch {
		return `[Spreadsheet: ${title}]`;
	}
}

function serializeCalendarWidget(el: HTMLElement): string {
	const title = el.getAttribute('data-widget-title') || 'Calendar';
	const raw = el.getAttribute('data-widget-data');
	if (!raw) return `[Calendar: ${title}]`;

	try {
		const parsed = JSON.parse(raw) as {
			selectedDate?: string;
			events?: CalendarEventItem[];
		};
		const events = Array.isArray(parsed.events) ? parsed.events : [];
		if (events.length === 0) {
			return `#### Calendar: ${title}\n- No scheduled events (selected: ${parsed.selectedDate ?? 'today'})`;
		}
		const lines = events.map(
			(ev) => `- ${ev.date}: **${ev.title}**${ev.notes ? ` — ${ev.notes}` : ''}`
		);
		return `#### Calendar: ${title}\n${lines.join('\n')}`;
	} catch {
		return `[Calendar: ${title}]`;
	}
}

function serializeBlock(node: Node): string {
	if (node.nodeType === Node.TEXT_NODE) {
		return (node.textContent ?? '').trim();
	}
	if (node.nodeType !== Node.ELEMENT_NODE) return '';

	const el = node as HTMLElement;
	const widgetType = el.getAttribute('data-comma-widget');
	if (widgetType === 'spreadsheet') {
		return serializeSpreadsheetWidget(el);
	}
	if (widgetType === 'calendar') {
		return serializeCalendarWidget(el);
	}

	const tag = el.tagName.toLowerCase();

	switch (tag) {
		case 'h1':
			return `# ${serializeInline(el).trim()}`;
		case 'h2':
			return `## ${serializeInline(el).trim()}`;
		case 'h3':
			return `### ${serializeInline(el).trim()}`;
		case 'p':
			return serializeInline(el).trim();
		case 'ul':
			return serializeList(el, false);
		case 'ol':
			return serializeList(el, true);
		case 'pre': {
			const code = el.textContent ?? '';
			return `\`\`\`\n${code.replace(/\n+$/, '')}\n\`\`\``;
		}
		case 'blockquote':
			return serializeInline(el)
				.split('\n')
				.map((l) => `> ${l}`)
				.join('\n');
		case 'table':
			return serializeTable(el);
		case 'img': {
			const alt = el.getAttribute('alt')?.trim();
			return `[Image: ${alt || 'embedded image'}]`;
		}
		default:
			return Array.from(el.childNodes)
				.map(serializeBlock)
				.filter(Boolean)
				.join('\n\n');
	}
}

export function htmlToCleanMarkdown(html: string): string {
	const doc = new DOMParser().parseFromString(html, 'text/html');
	const root = doc.getElementById('comma-doc') ?? doc.body;
	const blocks = Array.from(root.childNodes)
		.map(serializeBlock)
		.map((b) => b.trim())
		.filter(Boolean);
	return blocks.join('\n\n');
}

export function budgetText(text: string, maxChars: number): string {
	if (text.length <= maxChars) return text;
	return `${text.slice(0, maxChars)}\n\n[...truncated to fit context window...]`;
}

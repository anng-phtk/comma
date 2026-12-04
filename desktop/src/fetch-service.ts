const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_PAGE_BYTES = 2 * 1024 * 1024;
const MAX_EXTRACTED_CHARS = 15_000;

export function parseHttpUrl(raw: unknown): URL | null {
	if (typeof raw !== 'string' || !raw.trim()) return null;
	try {
		const url = new URL(raw.trim());
		if (url.protocol !== 'http:' && url.protocol !== 'https:') {
			return null;
		}
		return url;
	} catch {
		return null;
	}
}

function decodeHtmlEntities(text: string): string {
	return text
		.replace(/&nbsp;/gi, ' ')
		.replace(/&amp;/gi, '&')
		.replace(/&lt;/gi, '<')
		.replace(/&gt;/gi, '>')
		.replace(/&quot;/gi, '"')
		.replace(/&#39;/gi, "'")
		.replace(/&#(\d+);/g, (_m, code) => String.fromCharCode(Number(code)));
}

function extractReadablePage(
	html: string,
	fallbackTitle: string
): { title: string; text: string; truncated: boolean } {
	const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
	const rawTitle = titleMatch
		? decodeHtmlEntities(titleMatch[1].replace(/<[^>]+>/g, '')).trim()
		: '';
	const title = rawTitle || fallbackTitle;

	const stripped = html
		.replace(/<!--[\s\S]*?-->/g, ' ')
		.replace(/<script[\s\S]*?<\/script>/gi, ' ')
		.replace(/<style[\s\S]*?<\/style>/gi, ' ')
		.replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
		.replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
		.replace(/<\/(p|div|li|h[1-6]|tr|blockquote|section|article|br)\s*>/gi, '\n')
		.replace(/<(br|hr)\s*\/?>/gi, '\n')
		.replace(/<[^>]+>/g, ' ');

	const normalized = decodeHtmlEntities(stripped)
		.replace(/[ \t\r]+/g, ' ')
		.replace(/\n[ \t]+/g, '\n')
		.replace(/\n{3,}/g, '\n\n')
		.trim();

	const truncated = normalized.length > MAX_EXTRACTED_CHARS;
	const text = truncated ? normalized.slice(0, MAX_EXTRACTED_CHARS) : normalized;
	return { title, text, truncated };
}

export async function fetchImageAsDataUrl(
	rawUrl: unknown
): Promise<{ ok: true; dataUrl: string; mimeType: string } | { ok: false; status: number; error: string }> {
	const parsed = parseHttpUrl(rawUrl);
	if (!parsed) {
		return { ok: false, status: 400, error: 'A valid http(s) image URL is required' };
	}

	try {
		const upstream = await fetch(parsed.toString(), {
			headers: { 'User-Agent': 'Comma/1.0' },
			signal: AbortSignal.timeout(15_000),
		});

		if (!upstream.ok) {
			return {
				ok: false,
				status: 502,
				error: `Upstream returned HTTP ${upstream.status} ${upstream.statusText}`,
			};
		}

		const contentType = upstream.headers.get('content-type') ?? '';
		const mimeType = contentType.split(';')[0].trim().toLowerCase();
		if (!mimeType.startsWith('image/')) {
			return {
				ok: false,
				status: 400,
				error: `URL did not return an image (content-type: ${mimeType || 'unknown'})`,
			};
		}

		const buffer = Buffer.from(await upstream.arrayBuffer());
		if (buffer.byteLength > MAX_IMAGE_BYTES) {
			return { ok: false, status: 413, error: 'Image exceeds 10 MB limit' };
		}

		return {
			ok: true,
			dataUrl: `data:${mimeType};base64,${buffer.toString('base64')}`,
			mimeType,
		};
	} catch (error) {
		return {
			ok: false,
			status: 502,
			error: error instanceof Error ? error.message : 'Failed to fetch image',
		};
	}
}

export async function fetchReadableUrl(
	rawUrl: unknown
): Promise<{ ok: true; title: string; text: string; truncated: boolean } | { ok: false; status: number; reason: string }> {
	const parsed = parseHttpUrl(rawUrl);
	if (!parsed) {
		return { ok: false, status: 400, reason: 'A valid http(s) URL is required' };
	}

	try {
		const upstream = await fetch(parsed.toString(), {
			headers: {
				'User-Agent': 'Mozilla/5.0 (compatible; Comma/1.0)',
				Accept: 'text/html, text/plain, application/xhtml+xml',
			},
			signal: AbortSignal.timeout(12_000),
		});

		if (!upstream.ok) {
			return {
				ok: false,
				status: 200,
				reason: `HTTP ${upstream.status} (${upstream.statusText || 'blocked or unavailable'})`,
			};
		}

		const contentType = (upstream.headers.get('content-type') ?? '').toLowerCase();
		if (
			contentType &&
			!contentType.includes('text/') &&
			!contentType.includes('html') &&
			!contentType.includes('xml') &&
			!contentType.includes('json')
		) {
			return {
				ok: false,
				status: 200,
				reason: `Unsupported content type (${contentType.split(';')[0]})`,
			};
		}

		const buffer = Buffer.from(await upstream.arrayBuffer());
		const rawBody = buffer.subarray(0, MAX_PAGE_BYTES).toString('utf8');

		if (contentType.includes('text/plain') || contentType.includes('application/json')) {
			const trimmed = rawBody.trim();
			const truncated = trimmed.length > MAX_EXTRACTED_CHARS;
			return {
				ok: true,
				title: parsed.hostname + parsed.pathname,
				text: truncated ? trimmed.slice(0, MAX_EXTRACTED_CHARS) : trimmed,
				truncated,
			};
		}

		const extracted = extractReadablePage(rawBody, parsed.hostname);
		if (extracted.text.length < 40) {
			return {
				ok: false,
				status: 200,
				reason: 'Page appears to require JavaScript, login, or CAPTCHA (no readable text extracted)',
			};
		}

		return {
			ok: true,
			title: extracted.title,
			text: extracted.text,
			truncated: extracted.truncated,
		};
	} catch (error) {
		return {
			ok: false,
			status: 200,
			reason: error instanceof Error ? error.message : 'Request failed or timed out',
		};
	}
}

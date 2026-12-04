import type {
	AISettings,
	NoteReviewResult,
	ToneRewriteResult,
} from '../contracts/ai-contracts';
import type { ContextReference } from '../contracts/metadata-contracts';

function toWireConfig(settings: AISettings) {
	return {
		baseUrl: settings.baseUrl,
		apiKey: settings.apiKey,
		model: settings.model,
		mode: settings.mode,
		maxContextTokens: settings.maxContextTokens,
		disableThinking: settings.disableThinking,
		fimPrefix: settings.fimPrefix,
		fimSuffix: settings.fimSuffix,
		fimMiddle: settings.fimMiddle,
	};
}

export async function testAIConnection(
	settings: AISettings
): Promise<{ ok: boolean; latencyMs: number; reply?: string; error?: string }> {
	try {
		const res = await fetch('/api/ai/test', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ config: toWireConfig(settings) }),
		});
		return (await res.json()) as {
			ok: boolean;
			latencyMs: number;
			reply?: string;
			error?: string;
		};
	} catch (err) {
		return {
			ok: false,
			latencyMs: 0,
			error: err instanceof Error ? err.message : 'Network error',
		};
	}
}

export async function fetchGhostCompletion(
	settings: AISettings,
	input: { prefix: string; suffix: string; inCodeBlock: boolean },
	signal?: AbortSignal
): Promise<string> {
	const res = await fetch('/api/ai/ghost', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({
			config: toWireConfig(settings),
			prefix: input.prefix,
			suffix: input.suffix,
			inCodeBlock: input.inCodeBlock,
		}),
		signal,
	});
	const data = (await res.json()) as { suggestion?: string; error?: string };
	if (!res.ok) {
		throw new Error(data.error || `HTTP ${res.status}`);
	}
	return data.suggestion ?? '';
}

export async function fetchNoteReview(
	settings: AISettings,
	input: { markdown: string; contextRefs: ContextReference[] }
): Promise<NoteReviewResult> {
	const res = await fetch('/api/ai/review-note', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({
			config: toWireConfig(settings),
			markdown: input.markdown,
			contextRefs: input.contextRefs.map((r) => ({
				kind: r.kind,
				title: r.title,
				contentOrUrl: r.contentOrUrl,
			})),
		}),
	});
	const data = (await res.json()) as NoteReviewResult & { error?: string };
	if (!res.ok) {
		throw new Error(data.error || `HTTP ${res.status}`);
	}
	return data;
}

export async function fetchToneRewrite(
	settings: AISettings,
	input: {
		selectedText: string;
		toneLabel: string;
		tonePrompt: string;
		noteExcerpt: string;
		contextRefs: ContextReference[];
	}
): Promise<ToneRewriteResult> {
	const res = await fetch('/api/ai/rewrite', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({
			config: toWireConfig(settings),
			selectedText: input.selectedText,
			toneLabel: input.toneLabel,
			tonePrompt: input.tonePrompt,
			noteExcerpt: input.noteExcerpt,
			contextRefs: input.contextRefs.map((r) => ({
				kind: r.kind,
				title: r.title,
				contentOrUrl: r.contentOrUrl,
			})),
		}),
	});
	const data = (await res.json()) as ToneRewriteResult & { error?: string };
	if (!res.ok) {
		throw new Error(data.error || `HTTP ${res.status}`);
	}
	return data;
}

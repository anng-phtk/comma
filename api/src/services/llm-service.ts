export interface AIConfig {
	baseUrl: string;
	apiKey?: string;
	model: string;
	mode: 'chat' | 'fim';
	maxContextTokens?: number;
	disableThinking?: boolean;
	fimPrefix?: string;
	fimSuffix?: string;
	fimMiddle?: string;
}

export interface ContextRefInput {
	kind: string;
	title: string;
	contentOrUrl: string;
}

export interface NoteReviewResult {
	summary: string;
	strengths: string[];
	gaps: string[];
	suggestedComments: Array<{
		quote: string;
		comment: string;
		isTodo: boolean;
	}>;
}

export interface ToneRewriteResult {
	grammarNotes: string;
	suggestions: string[];
}

interface ChatCompletionResponse {
	choices?: Array<{
		message?: { content?: string };
		text?: string;
	}>;
	error?: { message?: string };
}

function normalizeBaseUrl(baseUrl: string): string {
	return baseUrl.trim().replace(/\/+$/, '');
}

function buildHeaders(apiKey?: string): Record<string, string> {
	const headers: Record<string, string> = {
		'Content-Type': 'application/json',
	};
	const cleanKey = apiKey?.trim();
	if (cleanKey) {
		headers['Authorization'] = `Bearer ${cleanKey}`;
	}
	return headers;
}

export function stripThinkingTags(text: string): string {
	return text
		.replace(/<think>[\s\S]*?<\/think>/gi, '')
		.replace(/<think>[\s\S]*$/gi, '')
		.trim();
}

export function extractJsonObject<T>(rawText: string): T | null {
	const cleaned = stripThinkingTags(rawText);
	const fenceMatch = /```(?:json)?\s*([\s\S]*?)```/i.exec(cleaned);
	const candidate = fenceMatch ? fenceMatch[1].trim() : cleaned;

	const firstBrace = candidate.indexOf('{');
	const lastBrace = candidate.lastIndexOf('}');
	if (firstBrace === -1 || lastBrace <= firstBrace) return null;

	try {
		return JSON.parse(candidate.slice(firstBrace, lastBrace + 1)) as T;
	} catch {
		return null;
	}
}

async function postOpenAI(
	url: string,
	apiKey: string | undefined,
	payload: Record<string, unknown>
): Promise<ChatCompletionResponse> {
	const response = await fetch(url, {
		method: 'POST',
		headers: buildHeaders(apiKey),
		body: JSON.stringify(payload),
		signal: AbortSignal.timeout(45_000),
	});

	const rawText = await response.text();
	let parsed: ChatCompletionResponse = {};
	try {
		parsed = JSON.parse(rawText) as ChatCompletionResponse;
	} catch {
		if (!response.ok) {
			throw new Error(`HTTP ${response.status}: ${rawText.slice(0, 240)}`);
		}
		throw new Error('Invalid JSON response from LLM endpoint');
	}

	if (!response.ok) {
		const msg = parsed.error?.message || rawText.slice(0, 240);
		throw new Error(`LLM HTTP ${response.status}: ${msg}`);
	}

	return parsed;
}

function formatContextRefs(contextRefs: ContextRefInput[] = []): string {
	if (contextRefs.length === 0) return '';
	const items = contextRefs.slice(0, 8).map((ref, idx) => {
		const clipped = ref.contentOrUrl.slice(0, 2500);
		return `[Ref ${idx + 1} | ${ref.kind} | ${ref.title}]\n${clipped}`;
	});
	return `\n\nAdditional Reference Context:\n${items.join('\n\n')}`;
}

export async function testConnection(
	config: AIConfig
): Promise<{ ok: boolean; latencyMs: number; reply?: string; error?: string }> {
	const start = Date.now();
	const base = normalizeBaseUrl(config.baseUrl);
	if (!base || !config.model.trim()) {
		return { ok: false, latencyMs: 0, error: 'Base URL and model are required' };
	}

	try {
		if (config.mode === 'fim') {
			const data = await postOpenAI(`${base}/completions`, config.apiKey, {
				model: config.model.trim(),
				prompt: `${config.fimPrefix ?? '<|fim_prefix|>'}function add(a: number, b: number) { return ${config.fimSuffix ?? '<|fim_suffix|>'} }${config.fimMiddle ?? '<|fim_middle|>'}`,
				max_tokens: 16,
				temperature: 0.1,
			});
			const text = stripThinkingTags(data.choices?.[0]?.text ?? '');
			return {
				ok: true,
				latencyMs: Date.now() - start,
				reply: text || '(empty completion)',
			};
		}

		const payload: Record<string, unknown> = {
			model: config.model.trim(),
			messages: [{ role: 'user', content: 'Reply with: OK' }],
			max_tokens: 16,
			temperature: 0,
		};
		if (config.disableThinking) {
			payload.chat_template_kwargs = { enable_thinking: false };
		}
		const data = await postOpenAI(`${base}/chat/completions`, config.apiKey, payload);
		const reply = stripThinkingTags(data.choices?.[0]?.message?.content ?? '');
		return {
			ok: true,
			latencyMs: Date.now() - start,
			reply: reply || 'OK',
		};
	} catch (err) {
		return {
			ok: false,
			latencyMs: Date.now() - start,
			error: err instanceof Error ? err.message : String(err),
		};
	}
}

function cleanGhostOverlap(prefix: string, rawSuggestion: string): string {
	let suggestion = stripThinkingTags(rawSuggestion);
	if (!suggestion) return '';

	// Strip surrounding markdown code fences if a chat model added them
	if (suggestion.startsWith('```')) {
		suggestion = suggestion.replace(/^```[^\n]*\n?/, '').replace(/```$/, '');
	}

	// Remove accidental repetition of the end of prefix
	const tailWindow = prefix.slice(-60);
	for (let len = Math.min(tailWindow.length, suggestion.length); len >= 4; len--) {
		const suffixPart = tailWindow.slice(-len);
		if (suggestion.startsWith(suffixPart)) {
			suggestion = suggestion.slice(len);
			break;
		}
	}

	return suggestion;
}

export async function requestGhostCompletion(
	config: AIConfig,
	input: { prefix: string; suffix: string; inCodeBlock: boolean }
): Promise<{ suggestion: string }> {
	const base = normalizeBaseUrl(config.baseUrl);
	const prefix = input.prefix.slice(-3200);
	const suffix = input.suffix.slice(0, 800);

	if (config.mode === 'fim') {
		const fimPrefix = config.fimPrefix ?? '<|fim_prefix|>';
		const fimSuffix = config.fimSuffix ?? '<|fim_suffix|>';
		const fimMiddle = config.fimMiddle ?? '<|fim_middle|>';
		const prompt = `${fimPrefix}${prefix}${fimSuffix}${suffix}${fimMiddle}`;

		const data = await postOpenAI(`${base}/completions`, config.apiKey, {
			model: config.model.trim(),
			prompt,
			max_tokens: 64,
			temperature: 0.2,
			stop: input.inCodeBlock ? ['\n\n'] : ['\n\n', '\n'],
		});
		const raw = data.choices?.[0]?.text ?? '';
		return { suggestion: cleanGhostOverlap(prefix, raw) };
	}

	const systemInstruction = input.inCodeBlock
		? 'You are an inline code autocomplete engine. Output ONLY the exact code continuation that belongs at <CURSOR>. Do not repeat the text before <CURSOR>, do not add explanations, and do not wrap in markdown fences.'
		: 'You are an inline writing autocomplete engine. Output ONLY a concise, natural continuation (5-20 words) that belongs immediately at <CURSOR>. Match spacing carefully, do not repeat text before <CURSOR>, and do not add quotes or explanations.';

	const userContent = `${prefix}<CURSOR>${suffix}`;
	const payload: Record<string, unknown> = {
		model: config.model.trim(),
		messages: [
			{ role: 'system', content: systemInstruction },
			{ role: 'user', content: userContent },
		],
		max_tokens: 64,
		temperature: 0.25,
		stop: input.inCodeBlock ? ['\n\n'] : ['\n\n', '\n'],
	};
	if (config.disableThinking) {
		payload.chat_template_kwargs = { enable_thinking: false };
	}

	const data = await postOpenAI(`${base}/chat/completions`, config.apiKey, payload);
	const raw = data.choices?.[0]?.message?.content ?? '';
	return { suggestion: cleanGhostOverlap(prefix, raw) };
}

export async function requestNoteReview(
	config: AIConfig,
	input: { markdown: string; contextRefs?: ContextRefInput[] }
): Promise<NoteReviewResult> {
	const base = normalizeBaseUrl(config.baseUrl);
	const budgetChars = Math.max(3000, Math.min(24000, (config.maxContextTokens ?? 8192) * 2.5));
	const docText = input.markdown.slice(0, Math.floor(budgetChars));
	const refBlock = formatContextRefs(input.contextRefs);

	const systemPrompt = `You are a thoughtful reader and editor reviewing a document.
Return STRICT JSON matching this exact schema (no extra commentary):
{
  "summary": "2-4 sentence reader's-POV summary of what you understood from the note",
  "strengths": ["short bullet 1", "short bullet 2"],
  "gaps": ["missing clarity, open question, or risk 1", "gap 2"],
  "suggestedComments": [
    { "quote": "exact short phrase copied verbatim from the document", "comment": "specific feedback or action", "isTodo": false }
  ]
}`;

	const payload: Record<string, unknown> = {
		model: config.model.trim(),
		messages: [
			{ role: 'system', content: systemPrompt },
			{ role: 'user', content: `Document:\n${docText}${refBlock}` },
		],
		max_tokens: 1024,
		temperature: 0.3,
	};
	if (config.disableThinking) {
		payload.chat_template_kwargs = { enable_thinking: false };
	}

	const data = await postOpenAI(`${base}/chat/completions`, config.apiKey, payload);
	const raw = data.choices?.[0]?.message?.content ?? '';
	const parsed = extractJsonObject<Partial<NoteReviewResult>>(raw);

	if (parsed && typeof parsed.summary === 'string') {
		return {
			summary: parsed.summary,
			strengths: Array.isArray(parsed.strengths) ? parsed.strengths.map(String) : [],
			gaps: Array.isArray(parsed.gaps) ? parsed.gaps.map(String) : [],
			suggestedComments: Array.isArray(parsed.suggestedComments)
				? parsed.suggestedComments
						.filter((c) => c && typeof c.quote === 'string' && typeof c.comment === 'string')
						.map((c) => ({
							quote: c.quote.trim(),
							comment: c.comment.trim(),
							isTodo: Boolean(c.isTodo),
						}))
				: [],
		};
	}

	return {
		summary: stripThinkingTags(raw) || 'No summary returned by the model.',
		strengths: [],
		gaps: [],
		suggestedComments: [],
	};
}

export async function requestToneRewrite(
	config: AIConfig,
	input: {
		selectedText: string;
		toneLabel: string;
		tonePrompt: string;
		noteExcerpt?: string;
		contextRefs?: ContextRefInput[];
	}
): Promise<ToneRewriteResult> {
	const base = normalizeBaseUrl(config.baseUrl);
	const refBlock = formatContextRefs(input.contextRefs);
	const excerpt = input.noteExcerpt ? `\n\nSurrounding Note Context:\n${input.noteExcerpt.slice(0, 2000)}` : '';

	const systemPrompt = `You are a writing editor performing grammar/spelling checks and sentence reconstruction.
Target tone: ${input.toneLabel}
Tone instructions: ${input.tonePrompt}
Return STRICT JSON matching this exact schema (no extra commentary):
{
  "grammarNotes": "brief note on grammar, spelling, or clarity issues (or 'No grammar/spelling issues found.')",
  "suggestions": ["alternate rewrite 1", "alternate rewrite 2", "alternate rewrite 3"]
}`;

	const payload: Record<string, unknown> = {
		model: config.model.trim(),
		messages: [
			{ role: 'system', content: systemPrompt },
			{
				role: 'user',
				content: `Selected text to improve:\n"${input.selectedText}"${excerpt}${refBlock}`,
			},
		],
		max_tokens: 512,
		temperature: 0.4,
	};
	if (config.disableThinking) {
		payload.chat_template_kwargs = { enable_thinking: false };
	}

	const data = await postOpenAI(`${base}/chat/completions`, config.apiKey, payload);
	const raw = data.choices?.[0]?.message?.content ?? '';
	const parsed = extractJsonObject<Partial<ToneRewriteResult>>(raw);

	if (parsed && Array.isArray(parsed.suggestions)) {
		return {
			grammarNotes:
				typeof parsed.grammarNotes === 'string'
					? parsed.grammarNotes
					: 'Reviewed grammar and tone.',
			suggestions: parsed.suggestions.map(String).filter((s) => s.trim().length > 0),
		};
	}

	const fallback = stripThinkingTags(raw);
	return {
		grammarNotes: 'Model returned plain text instead of structured JSON.',
		suggestions: fallback ? [fallback] : [],
	};
}

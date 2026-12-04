export type AIProviderPresetId = 'cloud' | 'llama-cpp' | 'ollama';

export interface AISettings {
	preset: AIProviderPresetId;
	baseUrl: string;
	apiKey: string;
	rememberApiKey: boolean;
	model: string;
	mode: 'chat' | 'fim';
	maxContextTokens: number;
	disableThinking: boolean;
	ghostEnabled: boolean;
	ghostDebounceMs: number;
	fimPrefix: string;
	fimSuffix: string;
	fimMiddle: string;
}

export interface SuggestedAIComment {
	quote: string;
	comment: string;
	isTodo: boolean;
}

export interface NoteReviewResult {
	summary: string;
	strengths: string[];
	gaps: string[];
	suggestedComments: SuggestedAIComment[];
}

export interface ToneRewriteResult {
	grammarNotes: string;
	suggestions: string[];
}

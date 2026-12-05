import type { CommaMetadata } from './metadata-contracts';
import type {
	AISettings,
	NoteReviewResult,
	ToneRewriteResult,
} from './ai-contracts';

export interface EditorCommandPayload {
	command: string;
	payload?: Record<string, unknown>;
}

export interface EditorSelectionState {
	activeMarks: string[];
	activeNodes: string[];
	inTable: boolean;
	inCodeBlock: boolean;
	selectedText: string;
}

export interface EditorContentState {
	html: string;
	wordCount: number;
}

export interface ToastMessage {
	message: string;
	type?: 'info' | 'success' | 'error';
}

export interface FileStatePayload {
	fileName: string;
	dirty: boolean;
	folderName?: string | null;
}

export interface AppEvents {
	'editor:ready': { wordCount: number };
	'editor:command': EditorCommandPayload;
	'editor:selection-change': EditorSelectionState;
	'editor:content-change': EditorContentState;
	'file:new': Record<string, never>;
	'file:open': Record<string, never>;
	'file:save': Record<string, never>;
	'file:save-as': Record<string, never>;
	'file:bind-folder': Record<string, never>;
	'file:export-code': Record<string, never>;
	'sheet:import': Record<string, never>;
	'sheet:export': { format?: 'json' | 'csv' };
	'file:state-change': FileStatePayload;
	'review:create-from-selection': Record<string, never>;
	'review:toggle': { id: string };
	'review:delete': { id: string };
	'review:focus-highlight': { id: string };
	'metadata:loaded': { metadata: CommaMetadata };
	'metadata:changed': { metadata: CommaMetadata };
	'metadata:save-sidecar': Record<string, never>;
	'metadata:load-sidecar': Record<string, never>;
	'ai:open-settings': Record<string, never>;
	'ai:settings-changed': { settings: AISettings };
	'ai:ghost-trigger': Record<string, never>;
	'copilot:review-note': Record<string, never>;
	'copilot:review-result': { result: NoteReviewResult | null; error?: string };
	'copilot:rewrite-selection': {
		toneId: string;
		selectedText: string;
		toneLabel?: string;
		tonePrompt?: string;
	};
	'copilot:rewrite-result': { result: ToneRewriteResult | null; error?: string };
	'copilot:apply-rewrite': { text: string };
	'copilot:add-ai-comment': { quote: string; comment: string; isTodo: boolean };
	'toast:show': ToastMessage;
	'activity:started': { id: string; label: string };
	'activity:completed': { id: string; label: string };
	'activity:failed': { id: string; label: string; error: string };
}

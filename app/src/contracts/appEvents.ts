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

export interface LiveReviewInviteInfo {
	pinId: string;
	pin: string;
	identity: string;
	expiresAt: number | null;
	revoked: boolean;
	createdAt: string;
}

export interface LiveReviewerInfo {
	reviewerId: string;
	name: string;
	identity: string;
	status: 'pending' | 'approved' | 'kicked';
	joinedAt: string;
}

export interface LiveChatMessageInfo {
	id: string;
	sender: string;
	role: 'author' | 'reviewer';
	body: string;
	createdAt: string;
}

export interface LiveReviewClientState {
	active: boolean;
	sessionId: string | null;
	requireApproval: boolean;
	lanIp: string | null;
	invites: LiveReviewInviteInfo[];
	reviewers: LiveReviewerInfo[];
	chat: LiveChatMessageInfo[];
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
	'find:open': { showReplace?: boolean };
	'help:open': Record<string, never>;
	'live-review:open-dialog': Record<string, never>;
	'live-review:state': LiveReviewClientState;
	'live-review:chat-message': LiveChatMessageInfo;
	'live-review:incoming-comment': {
		author: string;
		quote: string;
		body: string;
		suggestedText?: string;
	};
	'live-review:incoming-reply': {
		author: string;
		threadId: string;
		body: string;
	};
	'live-review:save-transcript': {
		sessionId: string;
		messages: LiveChatMessageInfo[];
	};
	'review:accept-suggestion': {
		id: string;
		quote: string;
		suggestedText: string;
	};
	'activity:started': { id: string; label: string };
	'activity:completed': { id: string; label: string };
	'activity:failed': { id: string; label: string; error: string };
}

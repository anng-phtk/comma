export interface ReviewReply {
	id: string;
	author: string;
	body: string;
	createdAt: string;
}

export interface ReviewThread {
	id: string;
	quote: string;
	author: string;
	body: string;
	isAi: boolean;
	isResolved: boolean;
	isTodo: boolean;
	todoDone: boolean;
	todoOwner: string;
	todoEta: string;
	suggestedText?: string;
	suggestionStatus?: 'pending' | 'accepted' | 'rejected';
	createdAt: string;
	updatedAt: string;
	replies: ReviewReply[];
}

export interface LiveChatTranscriptEntry {
	id: string;
	sessionId: string;
	savedAt: string;
	messages: Array<{
		id: string;
		sender: string;
		role: 'author' | 'reviewer';
		body: string;
		createdAt: string;
	}>;
}

export type ContextReferenceKind = 'comma-file' | 'url' | 'snippet';

export interface ContextReference {
	id: string;
	kind: ContextReferenceKind;
	title: string;
	contentOrUrl: string;
	addedAt: string;
}

export interface TonePreset {
	id: string;
	label: string;
	description: string;
	systemPrompt: string;
}

export interface SpreadsheetColumnMeta {
	title: string;
	width?: number;
	type?: string;
}

export interface SpreadsheetWidgetData {
	id: string;
	title: string;
	columns: SpreadsheetColumnMeta[];
	data: Array<Array<string | number | boolean>>;
}

export interface CalendarEventItem {
	id: string;
	date: string;
	title: string;
	notes?: string;
}

export interface CalendarWidgetData {
	id: string;
	title: string;
	selectedDate: string;
	events: CalendarEventItem[];
}

export interface CommaWidgetsMetadata {
	spreadsheets: Record<string, SpreadsheetWidgetData>;
	calendars: Record<string, CalendarWidgetData>;
}

export interface CommaMetadata {
	version: 1;
	docId: string;
	linkedFile: string;
	updatedAt: string;
	reviews: ReviewThread[];
	ai: {
		summary: string;
		summaryUpdatedAt: string | null;
	};
	contextRefs: ContextReference[];
	widgets?: CommaWidgetsMetadata;
	chatTranscripts?: LiveChatTranscriptEntry[];
}

export function createEmptyMetadata(linkedFile: string): CommaMetadata {
	const id =
		typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
			? crypto.randomUUID()
			: `doc-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

	return {
		version: 1,
		docId: id,
		linkedFile,
		updatedAt: new Date().toISOString(),
		reviews: [],
		ai: {
			summary: '',
			summaryUpdatedAt: null,
		},
		contextRefs: [],
		widgets: {
			spreadsheets: {},
			calendars: {},
		},
	};
}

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
	createdAt: string;
	updatedAt: string;
	replies: ReviewReply[];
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
	};
}

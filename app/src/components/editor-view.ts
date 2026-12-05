import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import Underline from '@tiptap/extension-underline';
import Table from '@tiptap/extension-table';
import TableRow from '@tiptap/extension-table-row';
import TableHeader from '@tiptap/extension-table-header';
import TableCell from '@tiptap/extension-table-cell';
import Image from '@tiptap/extension-image';
import Placeholder from '@tiptap/extension-placeholder';

import { Component } from '../core/component';
import { eventBus } from '../core/eventBus';
import type { EditorCommandPayload } from '../contracts/appEvents';
import {
	createEmptyMetadata,
	type CalendarWidgetData,
	type CommaMetadata,
	type ReviewThread,
	type SpreadsheetWidgetData,
} from '../contracts/metadata-contracts';
import { CalendarNode } from '../editor/calendar-node';
import { CommentMark, removeCommentHighlight } from '../editor/comment-mark';
import {
	clearGhostText,
	GhostTextExtension,
	setGhostText,
} from '../editor/ghost-text';
import { IndentExtension } from '../editor/indent-extension';
import { SpreadsheetNode } from '../editor/spreadsheet-node';
import {
	exportSpreadsheetAsCsv,
	exportSpreadsheetAsJson,
	importSpreadsheetFile,
} from '../services/spreadsheet-io';
import {
	fetchGhostCompletion,
	fetchNoteReview,
	fetchToneRewrite,
} from '../services/ai-client';
import { getAISettings } from '../services/ai-settings-service';
import {
	bindWorkspaceFolder,
	exportCodeFile,
	openFileFromDisk,
	openMetadataSidecar,
	parseOpenedFile,
	saveCommaFile,
	saveMetadataSidecar,
	toCommaFileName,
	tryLoadSidecarFromFolder,
	type FileSystemDirectoryHandle,
	type FileSystemFileHandle,
} from '../services/comma-file-service';
import { budgetText, htmlToCleanMarkdown } from '../services/markdown-extractor';
import { showUnsavedChangesDialog } from '../services/unsaved-dialog';

const BLANK_DOCUMENT_HTML = '<p></p>';

interface CommaWindow extends Window {
	__commaIsDirty?: () => boolean;
	__commaTriggerSave?: () => Promise<boolean>;
}

function createCommentId(): string {
	if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
		return `c-${crypto.randomUUID().slice(0, 8)}`;
	}
	return `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export class EditorView extends Component {
	private editor: Editor | null = null;
	private currentFileName = 'untitled.comma';
	private currentFileHandle: FileSystemFileHandle | null = null;
	private workspaceDirHandle: FileSystemDirectoryHandle | null = null;
	private isDirty = false;
	private metadata: CommaMetadata = createEmptyMetadata('untitled.comma');

	private ghostTimer: number | undefined;
	private ghostAbort: AbortController | null = null;
	private lastRewriteRange: { from: number; to: number } | null = null;
	private beforeUnloadHandler: ((e: BeforeUnloadEvent) => void) | null = null;

	protected bindEvents(): void {
		const mountEl = this.getElementById('tiptap-editor-mount');

		this.editor = new Editor({
			element: mountEl,
			extensions: [
				StarterKit.configure({
					heading: { levels: [1, 2, 3] },
				}),
				Underline,
				Table.configure({
					resizable: true,
				}),
				TableRow,
				TableHeader,
				TableCell,
				Image.configure({
					inline: false,
					allowBase64: true,
				}),
				Placeholder.configure({
					placeholder: 'Start writing your note...',
				}),
				CommentMark,
				GhostTextExtension,
				IndentExtension,
				SpreadsheetNode,
				CalendarNode,
			],
			content: BLANK_DOCUMENT_HTML,
			onSelectionUpdate: () => {
				this.emitSelectionState();
			},
			onUpdate: ({ transaction }) => {
				if (!this.isDirty) {
					this.isDirty = true;
					this.emitFileState();
				}
				this.emitSelectionState();
				this.emitContentState();
				if (transaction.docChanged) {
					this.scheduleGhostCompletion();
				}
			},
		});

		mountEl.addEventListener('click', (event) => {
			const target = event.target as HTMLElement | null;
			const markEl = target?.closest<HTMLElement>('mark[data-comment-id]');
			if (!markEl) return;
			const commentId = markEl.getAttribute('data-comment-id');
			if (commentId) {
				eventBus.emit('review:toggle', { id: commentId });
			}
		});

		eventBus.addListener('editor:command', (data) => {
			this.handleCommand(data);
		});

		eventBus.addListener('file:new', () => {
			void this.handleNewFile();
		});

		eventBus.addListener('file:open', () => {
			void this.handleOpenFile();
		});

		eventBus.addListener('file:save', () => {
			void this.handleSaveFile(false);
		});

		eventBus.addListener('file:save-as', () => {
			void this.handleSaveFile(true);
		});

		eventBus.addListener('file:bind-folder', () => {
			void this.handleBindFolder();
		});

		eventBus.addListener('file:export-code', () => {
			void this.handleExportCode();
		});

		eventBus.addListener('sheet:import', () => {
			void this.handleImportSpreadsheet();
		});

		eventBus.addListener('sheet:export', ({ format }) => {
			void this.handleExportSpreadsheet(format ?? 'json');
		});

		eventBus.addListener('review:create-from-selection', () => {
			this.handleCreateReviewFromSelection();
		});

		eventBus.addListener('review:delete', ({ id }) => {
			if (!this.editor) return;
			removeCommentHighlight(this.editor, id);
			this.isDirty = true;
			this.emitFileState();
		});

		eventBus.addListener('review:focus-highlight', ({ id }) => {
			const markEl = mountEl.querySelector<HTMLElement>(
				`mark[data-comment-id="${CSS.escape(id)}"]`
			);
			if (markEl) {
				markEl.scrollIntoView({ block: 'center', behavior: 'smooth' });
				markEl.classList.add('pulse');
				window.setTimeout(() => markEl.classList.remove('pulse'), 900);
			}
		});

		eventBus.addListener('metadata:changed', ({ metadata }) => {
			this.metadata = metadata;
			if (!this.isDirty) {
				this.isDirty = true;
				this.emitFileState();
			}
		});

		eventBus.addListener('metadata:save-sidecar', () => {
			void this.handleSaveSidecar();
		});

		eventBus.addListener('metadata:load-sidecar', () => {
			void this.handleLoadSidecar();
		});

		eventBus.addListener('ai:ghost-trigger', () => {
			void this.triggerGhostNow();
		});

		eventBus.addListener('ai:settings-changed', ({ settings }) => {
			if (!settings.ghostEnabled) {
				this.cancelPendingGhost();
			}
		});

		eventBus.addListener('copilot:review-note', () => {
			void this.handleCopilotReviewNote();
		});

		eventBus.addListener('copilot:rewrite-selection', (data) => {
			void this.handleCopilotRewrite(data);
		});

		eventBus.addListener('copilot:apply-rewrite', ({ text }) => {
			this.handleApplyRewrite(text);
		});

		eventBus.addListener('copilot:add-ai-comment', (data) => {
			this.handleAddAIComment(data);
		});

		const wordCount = this.countWords();
		eventBus.emit('editor:ready', { wordCount });
		this.emitSelectionState();
		this.emitFileState();
		this.emitMetadataLoaded();

		const commaWin = window as CommaWindow;
		commaWin.__commaIsDirty = () => this.isDirty;
		commaWin.__commaTriggerSave = () => this.handleSaveFile(false);

		this.beforeUnloadHandler = (e: BeforeUnloadEvent) => {
			if (!this.isDirty) return;
			e.preventDefault();
			e.returnValue = '';
		};
		window.addEventListener('beforeunload', this.beforeUnloadHandler);
	}

	private cancelPendingGhost(): void {
		if (this.ghostTimer !== undefined) {
			window.clearTimeout(this.ghostTimer);
			this.ghostTimer = undefined;
		}
		if (this.ghostAbort) {
			this.ghostAbort.abort();
			this.ghostAbort = null;
		}
		if (this.editor) {
			clearGhostText(this.editor);
		}
	}

	private scheduleGhostCompletion(): void {
		const settings = getAISettings();
		if (!settings.ghostEnabled || !settings.baseUrl || !settings.model) return;

		this.cancelPendingGhost();
		this.ghostTimer = window.setTimeout(() => {
			this.ghostTimer = undefined;
			void this.triggerGhostNow();
		}, settings.ghostDebounceMs);
	}

	private async triggerGhostNow(): Promise<void> {
		if (!this.editor) return;
		const settings = getAISettings();
		if (!settings.baseUrl || !settings.model) {
			eventBus.emit('toast:show', {
				message: 'Configure an AI provider in ⚙ AI settings first',
				type: 'info',
			});
			return;
		}

		const { from, empty } = this.editor.state.selection;
		if (!empty) return;

		const inCodeBlock = this.editor.isActive('codeBlock');
		let prefix = '';
		let suffix = '';

		if (inCodeBlock) {
			const $from = this.editor.state.selection.$from;
			const blockText = $from.parent.textContent;
			prefix = blockText.slice(0, $from.parentOffset);
			suffix = blockText.slice($from.parentOffset);
		} else {
			const docSize = this.editor.state.doc.content.size;
			prefix = this.editor.state.doc.textBetween(
				Math.max(1, from - 3200),
				from,
				'\n'
			);
			suffix = this.editor.state.doc.textBetween(
				from,
				Math.min(docSize, from + 800),
				'\n'
			);
		}

		if (prefix.trim().length < 6) return;

		if (this.ghostAbort) {
			this.ghostAbort.abort();
		}
		const controller = new AbortController();
		this.ghostAbort = controller;

		try {
			const suggestion = await fetchGhostCompletion(
				settings,
				{ prefix, suffix, inCodeBlock },
				controller.signal
			);
			if (controller.signal.aborted || !this.editor) return;
			if (this.editor.state.selection.from !== from) return;
			if (suggestion) {
				setGhostText(this.editor, suggestion, from);
			}
		} catch (error) {
			if (error instanceof DOMException && error.name === 'AbortError') {
				return;
			}
			console.warn('Ghost completion error:', error);
		} finally {
			if (this.ghostAbort === controller) {
				this.ghostAbort = null;
			}
		}
	}

	private async handleCopilotReviewNote(): Promise<void> {
		if (!this.editor) return;
		const settings = getAISettings();
		if (!settings.baseUrl || !settings.model) {
			eventBus.emit('copilot:review-result', {
				result: null,
				error: 'Configure an AI provider in ⚙ AI Settings first.',
			});
			return;
		}

		const maxChars = Math.max(3000, Math.floor(settings.maxContextTokens * 2.5));
		const markdown = budgetText(htmlToCleanMarkdown(this.editor.getHTML()), maxChars);
		if (!markdown.trim()) {
			eventBus.emit('copilot:review-result', {
				result: null,
				error: 'Write some note content before running an AI review.',
			});
			return;
		}

		const actId = eventBus.startActivity('Co-Pilot note review');
		try {
			const result = await fetchNoteReview(settings, {
				markdown,
				contextRefs: this.metadata.contextRefs,
			});
			this.metadata = {
				...this.metadata,
				updatedAt: new Date().toISOString(),
				ai: {
					summary: result.summary,
					summaryUpdatedAt: new Date().toISOString(),
				},
			};
			this.isDirty = true;
			this.emitFileState();
			this.emitMetadataLoaded();
			eventBus.emit('copilot:review-result', { result });
			eventBus.endActivity(actId);
			eventBus.emit('toast:show', {
				message: 'AI note review complete',
				type: 'success',
			});
		} catch (error) {
			const msg = error instanceof Error ? error.message : 'Note review failed';
			eventBus.failActivity(actId, msg);
			eventBus.emit('copilot:review-result', { result: null, error: msg });
			eventBus.emit('toast:show', { message: msg, type: 'error' });
		}
	}

	private async handleCopilotRewrite(data: {
		toneId: string;
		selectedText: string;
		toneLabel?: string;
		tonePrompt?: string;
	}): Promise<void> {
		if (!this.editor) return;
		const settings = getAISettings();
		if (!settings.baseUrl || !settings.model) {
			eventBus.emit('copilot:rewrite-result', {
				result: null,
				error: 'Configure an AI provider in ⚙ AI Settings first.',
			});
			return;
		}

		const { from, to, empty } = this.editor.state.selection;
		this.lastRewriteRange = !empty ? { from, to } : null;

		const excerpt = budgetText(htmlToCleanMarkdown(this.editor.getHTML()), 2000);
		const actId = eventBus.startActivity('Co-Pilot tone rewrite');
		try {
			const result = await fetchToneRewrite(settings, {
				selectedText: data.selectedText,
				toneLabel: data.toneLabel ?? data.toneId,
				tonePrompt: data.tonePrompt ?? 'Improve grammar, spelling, and clarity.',
				noteExcerpt: excerpt,
				contextRefs: this.metadata.contextRefs,
			});
			eventBus.emit('copilot:rewrite-result', { result });
			eventBus.endActivity(actId);
		} catch (error) {
			const msg = error instanceof Error ? error.message : 'Tone rewrite failed';
			eventBus.failActivity(actId, msg);
			eventBus.emit('copilot:rewrite-result', { result: null, error: msg });
			eventBus.emit('toast:show', { message: msg, type: 'error' });
		}
	}

	private handleApplyRewrite(text: string): void {
		if (!this.editor || !this.lastRewriteRange) {
			eventBus.emit('toast:show', {
				message: 'Select text in the editor to replace',
				type: 'info',
			});
			return;
		}
		const { from, to } = this.lastRewriteRange;
		const docSize = this.editor.state.doc.content.size;
		if (from < 0 || to > docSize || from >= to) return;

		this.editor
			.chain()
			.focus()
			.insertContentAt({ from, to }, text)
			.run();
		this.lastRewriteRange = { from, to: from + text.length };
		eventBus.emit('toast:show', {
			message: 'Replaced selection with AI suggestion',
			type: 'success',
		});
	}

	private findQuoteRange(quote: string): { from: number; to: number } | null {
		if (!this.editor || !quote.trim()) return null;
		const needle = quote.trim().toLowerCase();
		let found: { from: number; to: number } | null = null;

		this.editor.state.doc.descendants((node, pos) => {
			if (found || !node.isText || !node.text) return;
			const idx = node.text.toLowerCase().indexOf(needle);
			if (idx !== -1) {
				found = { from: pos + idx, to: pos + idx + needle.length };
			}
		});

		return found;
	}

	private handleAddAIComment(data: {
		quote: string;
		comment: string;
		isTodo: boolean;
	}): void {
		if (!this.editor) return;
		const id = createCommentId();
		const range = this.findQuoteRange(data.quote);
		if (range) {
			this.editor
				.chain()
				.setTextSelection(range)
				.setCommentMark(id)
				.run();
		}

		const now = new Date().toISOString();
		const thread: ReviewThread = {
			id,
			quote: data.quote,
			author: 'AI Co-Pilot',
			body: data.comment,
			isAi: true,
			isResolved: false,
			isTodo: data.isTodo,
			todoDone: false,
			todoOwner: data.isTodo ? 'Owner' : '',
			todoEta: '',
			createdAt: now,
			updatedAt: now,
			replies: [],
		};

		this.metadata = {
			...this.metadata,
			updatedAt: now,
			reviews: [...this.metadata.reviews, thread],
		};
		this.isDirty = true;
		this.emitFileState();
		this.emitMetadataLoaded();
		eventBus.emit('review:toggle', { id });
		eventBus.emit('toast:show', {
			message: range
				? 'Added AI comment & highlighted quote'
				: 'Added AI comment to Review margin',
			type: 'success',
		});
	}

	private handleCreateReviewFromSelection(): void {
		if (!this.editor) return;
		const { from, to, empty } = this.editor.state.selection;
		if (empty) {
			eventBus.emit('toast:show', {
				message: 'Highlight text in the editor to add a comment',
				type: 'info',
			});
			return;
		}

		const quote = this.editor.state.doc.textBetween(from, to, ' ').trim();
		if (!quote) {
			eventBus.emit('toast:show', {
				message: 'Select non-empty text to comment on',
				type: 'info',
			});
			return;
		}

		const id = createCommentId();
		this.editor.chain().focus().setCommentMark(id).run();

		const now = new Date().toISOString();
		const thread: ReviewThread = {
			id,
			quote,
			author: 'Reviewer',
			body: '',
			isAi: false,
			isResolved: false,
			isTodo: false,
			todoDone: false,
			todoOwner: '',
			todoEta: '',
			createdAt: now,
			updatedAt: now,
			replies: [],
		};

		this.metadata = {
			...this.metadata,
			updatedAt: now,
			reviews: [...this.metadata.reviews, thread],
		};

		this.isDirty = true;
		this.emitFileState();
		this.emitMetadataLoaded();
		eventBus.emit('review:toggle', { id });
	}

	private async handleBindFolder(): Promise<void> {
		try {
			const dir = await bindWorkspaceFolder();
			if (!dir) {
				eventBus.emit('toast:show', {
					message: 'Folder picker not available or cancelled',
					type: 'info',
				});
				return;
			}
			this.workspaceDirHandle = dir;
			this.emitFileState();
			eventBus.emit('toast:show', {
				message: `Bound folder "${dir.name}" for automatic .metadata.json sidecar saves`,
				type: 'success',
			});
		} catch (error) {
			console.error('Failed to bind folder:', error);
			eventBus.emit('toast:show', {
				message: 'Could not bind workspace folder',
				type: 'error',
			});
		}
	}

	private syncWidgetsToMetadata(): void {
		if (!this.editor) return;
		const spreadsheets: Record<string, SpreadsheetWidgetData> = {};
		const calendars: Record<string, CalendarWidgetData> = {};

		this.editor.state.doc.descendants((node) => {
			if (node.type.name === 'spreadsheetBlock') {
				const id = String(node.attrs.widgetId || '');
				const title = String(node.attrs.title || 'Spreadsheet');
				try {
					const parsed = JSON.parse(String(node.attrs.sheetData || '{}')) as {
						columns?: SpreadsheetWidgetData['columns'];
						data?: SpreadsheetWidgetData['data'];
					};
					if (id) {
						spreadsheets[id] = {
							id,
							title,
							columns: Array.isArray(parsed.columns) ? parsed.columns : [],
							data: Array.isArray(parsed.data) ? parsed.data : [],
						};
					}
				} catch {
					// ignore malformed widget json
				}
			} else if (node.type.name === 'calendarBlock') {
				const id = String(node.attrs.widgetId || '');
				const title = String(node.attrs.title || 'Schedule & Milestones');
				try {
					const parsed = JSON.parse(String(node.attrs.calendarData || '{}')) as {
						selectedDate?: string;
						events?: CalendarWidgetData['events'];
					};
					if (id) {
						calendars[id] = {
							id,
							title,
							selectedDate: parsed.selectedDate ?? '',
							events: Array.isArray(parsed.events) ? parsed.events : [],
						};
					}
				} catch {
					// ignore malformed widget json
				}
			}
		});

		this.metadata = {
			...this.metadata,
			widgets: { spreadsheets, calendars },
		};
	}

	private async handleSaveSidecar(): Promise<void> {
		try {
			this.syncWidgetsToMetadata();
			const res = await saveMetadataSidecar(this.metadata, {
				dirHandle: this.workspaceDirHandle,
			});
			if (!res) return;
			eventBus.emit('toast:show', {
				message: `Saved sidecar ${res.name}`,
				type: 'success',
			});
		} catch (error) {
			console.error('Failed to save sidecar:', error);
			eventBus.emit('toast:show', {
				message: 'Could not save .metadata.json sidecar',
				type: 'error',
			});
		}
	}

	private async handleLoadSidecar(): Promise<void> {
		try {
			const loaded = await openMetadataSidecar();
			if (!loaded) return;
			this.metadata = {
				...loaded,
				linkedFile: this.currentFileName,
			};
			this.emitMetadataLoaded();
			eventBus.emit('toast:show', {
				message: `Loaded ${loaded.reviews.length} review thread(s) from sidecar`,
				type: 'success',
			});
		} catch (error) {
			console.error('Failed to load sidecar:', error);
			eventBus.emit('toast:show', {
				message: 'Could not load .metadata.json sidecar',
				type: 'error',
			});
		}
	}

	private async handleNewFile(): Promise<void> {
		if (!this.editor) return;

		if (this.isDirty) {
			const choice = await showUnsavedChangesDialog(this.currentFileName);
			if (choice === 'cancel') return;
			if (choice === 'save') {
				const saved = await this.handleSaveFile(false);
				if (!saved) return;
			} else if (choice === 'save-as') {
				const saved = await this.handleSaveFile(true);
				if (!saved) return;
			}
		}

		this.cancelPendingGhost();
		this.editor.commands.setContent(BLANK_DOCUMENT_HTML, false);
		this.editor.commands.focus();
		this.currentFileName = 'untitled.comma';
		this.currentFileHandle = null;
		this.isDirty = false;
		this.metadata = createEmptyMetadata('untitled.comma');

		this.emitFileState();
		this.emitSelectionState();
		this.emitContentState();
		this.emitMetadataLoaded();
		eventBus.emit('toast:show', {
			message: 'Started new file',
			type: 'info',
		});
	}

	private async handleOpenFile(): Promise<void> {
		if (!this.editor) return;
		try {
			const opened = await openFileFromDisk();
			if (!opened) return;

			this.cancelPendingGhost();
			const parsed = parseOpenedFile(opened.name, opened.content);
			this.editor.commands.setContent(parsed.html, false);

			if (parsed.isCommaFile) {
				this.currentFileName = opened.name;
				this.currentFileHandle = opened.handle;
				this.isDirty = false;

				let sidecarMeta: CommaMetadata | null = null;
				if (this.workspaceDirHandle) {
					sidecarMeta = await tryLoadSidecarFromFolder(
						this.workspaceDirHandle,
						opened.name
					);
				}
				this.metadata =
					sidecarMeta ?? parsed.metadata ?? createEmptyMetadata(opened.name);
			} else {
				this.currentFileName = toCommaFileName(opened.name);
				this.currentFileHandle = null;
				this.isDirty = true;
				this.metadata = createEmptyMetadata(this.currentFileName);
			}

			this.emitFileState();
			this.emitSelectionState();
			this.emitContentState();
			this.emitMetadataLoaded();
			eventBus.emit('toast:show', {
				message: `Opened ${opened.name} (${parsed.detectedType})`,
				type: 'success',
			});
		} catch (error) {
			console.error('Failed to open file:', error);
			eventBus.emit('toast:show', {
				message: 'Could not open file',
				type: 'error',
			});
		}
	}

	private async handleSaveFile(forceSaveAs: boolean): Promise<boolean> {
		if (!this.editor) return false;
		try {
			this.syncWidgetsToMetadata();
			const result = await saveCommaFile(this.editor.getHTML(), {
				handle: this.currentFileHandle,
				dirHandle: this.workspaceDirHandle,
				suggestedName: this.currentFileName,
				forceSaveAs,
				metadata: this.metadata,
			});
			if (!result) return false;

			this.currentFileName = result.name;
			this.currentFileHandle = result.handle;
			this.metadata.linkedFile = result.name;
			this.isDirty = false;
			this.emitFileState();

			eventBus.emit('toast:show', {
				message: result.sidecarSaved
					? `Saved ${result.name} + sidecar .metadata.json`
					: `Saved ${result.name}`,
				type: 'success',
			});
			return true;
		} catch (error) {
			console.error('Failed to save .comma file:', error);
			eventBus.emit('toast:show', {
				message: 'Could not save file',
				type: 'error',
			});
			return false;
		}
	}

	private async handleImportSpreadsheet(): Promise<void> {
		if (!this.editor) return;
		try {
			const imported = await importSpreadsheetFile();
			if (!imported) return;

			this.editor.chain().focus().insertSpreadsheetBlock(imported).run();
			eventBus.emit('toast:show', {
				message: `Imported "${imported.title}" (${imported.data.length} rows)`,
				type: 'success',
			});
		} catch (error) {
			console.error('Failed to import spreadsheet:', error);
			eventBus.emit('toast:show', {
				message: 'Could not parse spreadsheet file',
				type: 'error',
			});
		}
	}

	private async handleExportSpreadsheet(format: 'json' | 'csv'): Promise<void> {
		if (!this.editor) return;
		this.syncWidgetsToMetadata();
		const sheets = Object.values(this.metadata.widgets?.spreadsheets ?? {});
		if (sheets.length === 0) {
			eventBus.emit('toast:show', {
				message: 'No inline spreadsheet found in this document',
				type: 'info',
			});
			return;
		}

		try {
			const target = sheets[0];
			const savedName =
				format === 'csv'
					? await exportSpreadsheetAsCsv(target)
					: await exportSpreadsheetAsJson(target);
			if (savedName) {
				eventBus.emit('toast:show', {
					message: `Exported spreadsheet to ${savedName}`,
					type: 'success',
				});
			}
		} catch (error) {
			console.error('Failed to export spreadsheet:', error);
			eventBus.emit('toast:show', {
				message: 'Could not export spreadsheet',
				type: 'error',
			});
		}
	}

	private async handleExportCode(): Promise<void> {
		if (!this.editor) return;
		const codeText = this.extractCodeForExport();
		if (!codeText) {
			eventBus.emit('toast:show', {
				message: 'No code block found to export',
				type: 'info',
			});
			return;
		}

		try {
			const baseName = this.currentFileName.replace(/\.comma$/i, '');
			const result = await exportCodeFile(codeText, `${baseName || 'snippet'}.ts`);
			if (!result) return;

			eventBus.emit('toast:show', {
				message: `Exported code to ${result.name}`,
				type: 'success',
			});
		} catch (error) {
			console.error('Failed to export code:', error);
			eventBus.emit('toast:show', {
				message: 'Could not export code file',
				type: 'error',
			});
		}
	}

	private extractCodeForExport(): string | null {
		if (!this.editor) return null;

		if (this.editor.isActive('codeBlock')) {
			const activeText = this.editor.state.selection.$from.parent.textContent;
			if (activeText.trim().length > 0) {
				return activeText;
			}
		}

		const blocks: string[] = [];
		this.editor.state.doc.descendants((node) => {
			if (node.type.name === 'codeBlock' && node.textContent.trim().length > 0) {
				blocks.push(node.textContent);
			}
		});

		return blocks.length > 0 ? blocks.join('\n\n') : null;
	}

	private handleCommand({ command, payload }: EditorCommandPayload): void {
		if (!this.editor) return;
		const chain = this.editor.chain().focus();

		switch (command) {
			case 'bold':
				chain.toggleBold().run();
				break;
			case 'italic':
				chain.toggleItalic().run();
				break;
			case 'underline':
				chain.toggleUnderline().run();
				break;
			case 'heading': {
				const level = Number(payload?.level ?? 1) as 1 | 2 | 3;
				chain.toggleHeading({ level }).run();
				break;
			}
			case 'bulletList':
				chain.toggleBulletList().run();
				break;
			case 'orderedList':
				chain.toggleOrderedList().run();
				break;
			case 'indent':
				chain.indentBlock().run();
				break;
			case 'outdent':
				chain.outdentBlock().run();
				break;
			case 'codeBlock':
				chain.toggleCodeBlock().run();
				break;
			case 'insertTable':
				chain.insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run();
				eventBus.emit('toast:show', {
					message: 'Inserted 3×3 table',
					type: 'info',
				});
				break;
			case 'insertSpreadsheet':
				chain.insertSpreadsheetBlock().run();
				eventBus.emit('toast:show', {
					message: 'Inserted inline spreadsheet',
					type: 'info',
				});
				break;
			case 'insertCalendar':
				chain.insertCalendarBlock().run();
				eventBus.emit('toast:show', {
					message: 'Inserted inline calendar',
					type: 'info',
				});
				break;
			case 'addRowAfter':
				chain.addRowAfter().run();
				break;
			case 'addColumnAfter':
				chain.addColumnAfter().run();
				break;
			case 'deleteTable':
				chain.deleteTable().run();
				eventBus.emit('toast:show', {
					message: 'Deleted table',
					type: 'info',
				});
				break;
			case 'insertImage': {
				const src = typeof payload?.src === 'string' ? payload.src : '';
				const alt = typeof payload?.alt === 'string' ? payload.alt : 'image';
				if (src) {
					chain.setImage({ src, alt }).run();
					eventBus.emit('toast:show', {
						message: 'Inserted image',
						type: 'success',
					});
				}
				break;
			}
			default:
				break;
		}
	}

	private emitSelectionState(): void {
		if (!this.editor) return;
		const activeMarks: string[] = [];
		const activeNodes: string[] = [];

		if (this.editor.isActive('bold')) activeMarks.push('bold');
		if (this.editor.isActive('italic')) activeMarks.push('italic');
		if (this.editor.isActive('underline')) activeMarks.push('underline');

		for (const level of [1, 2, 3] as const) {
			if (this.editor.isActive('heading', { level })) {
				activeNodes.push(`heading:${level}`);
			}
		}
		if (this.editor.isActive('bulletList')) activeNodes.push('bulletList');
		if (this.editor.isActive('orderedList')) activeNodes.push('orderedList');
		if (this.editor.isActive('codeBlock')) activeNodes.push('codeBlock');

		const inTable = this.editor.isActive('table');
		const inCodeBlock = this.editor.isActive('codeBlock');
		const { from, to, empty } = this.editor.state.selection;
		const selectedText = empty
			? ''
			: this.editor.state.doc.textBetween(from, to, ' ');

		eventBus.emit('editor:selection-change', {
			activeMarks,
			activeNodes,
			inTable,
			inCodeBlock,
			selectedText,
		});
	}

	private emitContentState(): void {
		if (!this.editor) return;
		eventBus.emit('editor:content-change', {
			html: this.editor.getHTML(),
			wordCount: this.countWords(),
		});
	}

	private emitFileState(): void {
		eventBus.emit('file:state-change', {
			fileName: this.currentFileName,
			dirty: this.isDirty,
			folderName: this.workspaceDirHandle?.name ?? null,
		});
	}

	private emitMetadataLoaded(): void {
		eventBus.emit('metadata:loaded', { metadata: this.metadata });
	}

	private countWords(): number {
		if (!this.editor) return 0;
		const text = this.editor.getText().trim();
		if (!text) return 0;
		return text.split(/\s+/).length;
	}

	protected onUnmount(): void {
		if (this.beforeUnloadHandler) {
			window.removeEventListener('beforeunload', this.beforeUnloadHandler);
			this.beforeUnloadHandler = null;
		}
		const commaWin = window as CommaWindow;
		delete commaWin.__commaIsDirty;
		delete commaWin.__commaTriggerSave;
		this.cancelPendingGhost();
		this.editor?.destroy();
		this.editor = null;
	}
}

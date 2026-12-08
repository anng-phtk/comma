import { Component } from '../core/component';
import { eventBus } from '../core/eventBus';
import type {
	NoteReviewResult,
	ToneRewriteResult,
} from '../contracts/ai-contracts';
import {
	createEmptyMetadata,
	type CommaMetadata,
	type ContextReference,
	type ReviewReply,
	type ReviewThread,
	type TonePreset,
} from '../contracts/metadata-contracts';
import {
	getAISettings,
	showAISettingsDialog,
} from '../services/ai-settings-service';
import {
	extractPlainTextForContext,
	openFileFromDisk,
} from '../services/comma-file-service';
import { showTextInputDialog } from '../services/input-dialog';
import { liveReviewClient } from '../services/live-review-client';
import type { LiveReviewClientState } from '../contracts/appEvents';

type RailMode = 'wide' | 'wider' | 'collapsed';
type RailTab = 'review' | 'copilot' | 'live';
type ReviewFilter = 'all' | 'open' | 'todos' | 'resolved';

const FALLBACK_TONES: TonePreset[] = [
	{
		id: 'assertive',
		label: 'Assertive / Commanding',
		description: 'Direct, decisive, and action-oriented phrasing with minimal hedging.',
		systemPrompt:
			'Rewrite the selected sentence to be clear, direct, decisive, and commanding while preserving the exact core meaning.',
	},
	{
		id: 'request',
		label: 'Request / Consider Suggestion',
		description: 'Polite, collaborative framing inviting consideration or discussion.',
		systemPrompt:
			'Rewrite the selected sentence as a polite, constructive request or suggestion to consider.',
	},
	{
		id: 'casual',
		label: 'Casual & Friendly',
		description: 'Warm, conversational, and approachable phrasing.',
		systemPrompt:
			'Rewrite the selected sentence in a natural, casual, and friendly tone.',
	},
	{
		id: 'as-is',
		label: 'As-Is (Grammar & Clarity)',
		description: 'Keeps your original voice; fixes grammar, spelling, and flow only.',
		systemPrompt:
			'Fix grammar, spelling, and awkward phrasing while preserving the author voice.',
	},
];

function makeId(prefix: string): string {
	if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
		return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
	}
	return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export class RightRail extends Component {
	private metadata: CommaMetadata = createEmptyMetadata('untitled.comma');
	private railMode: RailMode = 'wide';
	private filter: ReviewFilter = 'all';
	private expandedThreadIds = new Set<string>();
	private tones: TonePreset[] = [...FALLBACK_TONES];
	private selectedEditorText = '';
	private lastReviewResult: NoteReviewResult | null = null;

	private tabReviewBtn: HTMLButtonElement | null = null;
	private tabCopilotBtn: HTMLButtonElement | null = null;
	private tabLiveBtn: HTMLButtonElement | null = null;
	private paneReviewEl: HTMLElement | null = null;
	private paneCopilotEl: HTMLElement | null = null;
	private paneLiveEl: HTMLElement | null = null;
	private liveCountEl: HTMLElement | null = null;
	private liveStatusEl: HTMLElement | null = null;
	private livePendingEl: HTMLElement | null = null;
	private liveChatListEl: HTMLElement | null = null;
	private liveChatInputEl: HTMLInputElement | null = null;
	private liveState: LiveReviewClientState = liveReviewClient.getState();
	private activeTab: RailTab = 'review';
	private toggleRailBtn: HTMLButtonElement | null = null;
	private openCountEl: HTMLElement | null = null;
	private threadListEl: HTMLElement | null = null;
	private filterButtons: HTMLButtonElement[] = [];

	private providerLabelEl: HTMLElement | null = null;
	private reviewBtnEl: HTMLButtonElement | null = null;
	private rewriteBtnEl: HTMLButtonElement | null = null;
	private summaryBoxEl: HTMLElement | null = null;
	private selectionPreviewEl: HTMLElement | null = null;
	private toneSelectEl: HTMLSelectElement | null = null;
	private toneDescEl: HTMLElement | null = null;
	private rewriteOutputEl: HTMLElement | null = null;
	private snippetFormEl: HTMLElement | null = null;
	private snippetTitleEl: HTMLInputElement | null = null;
	private snippetBodyEl: HTMLTextAreaElement | null = null;
	private contextListEl: HTMLElement | null = null;

	protected bindEvents(): void {
		this.tabReviewBtn = this.getElementById('tab-btn-review') as HTMLButtonElement;
		this.tabCopilotBtn = this.getElementById('tab-btn-copilot') as HTMLButtonElement;
		this.tabLiveBtn = this.getElementById('tab-btn-live') as HTMLButtonElement;
		this.paneReviewEl = this.getElementById('rail-pane-review');
		this.paneCopilotEl = this.getElementById('rail-pane-copilot');
		this.paneLiveEl = this.getElementById('rail-pane-live');
		this.liveCountEl = this.getElementById('live-chat-count');
		this.liveStatusEl = this.getElementById('live-session-status');
		this.livePendingEl = this.getElementById('live-pending-list');
		this.liveChatListEl = this.getElementById('live-chat-messages');
		this.liveChatInputEl = this.getElementById('live-chat-input') as HTMLInputElement;
		this.toggleRailBtn = this.getElementById('toggle-rail-btn') as HTMLButtonElement;
		this.openCountEl = this.getElementById('review-open-count');
		this.threadListEl = this.getElementById('review-thread-list');
		this.filterButtons = Array.from(
			this.container.querySelectorAll<HTMLButtonElement>('.comma-filter-btn')
		);

		this.providerLabelEl = this.getElementById('copilot-provider-label');
		this.reviewBtnEl = this.getElementById('btn-copilot-review') as HTMLButtonElement;
		this.rewriteBtnEl = this.getElementById('btn-copilot-rewrite') as HTMLButtonElement;
		this.summaryBoxEl = this.getElementById('copilot-summary-box');
		this.selectionPreviewEl = this.getElementById('copilot-selection-preview');
		this.toneSelectEl = this.getElementById('copilot-tone-select') as HTMLSelectElement;
		this.toneDescEl = this.getElementById('copilot-tone-desc');
		this.rewriteOutputEl = this.getElementById('copilot-rewrite-output');
		this.snippetFormEl = this.getElementById('ctx-snippet-form');
		this.snippetTitleEl = this.getElementById('ctx-snippet-title') as HTMLInputElement;
		this.snippetBodyEl = this.getElementById('ctx-snippet-body') as HTMLTextAreaElement;
		this.contextListEl = this.getElementById('copilot-context-list');

		this.tabReviewBtn?.addEventListener('click', () => this.switchTab('review'));
		this.tabCopilotBtn?.addEventListener('click', () => this.switchTab('copilot'));
		this.tabLiveBtn?.addEventListener('click', () => this.switchTab('live'));
		this.bindLiveEvents();

		this.applyRailMode('wide');
		this.toggleRailBtn?.addEventListener('click', () => {
			const next: RailMode =
				this.railMode === 'wide'
					? 'wider'
					: this.railMode === 'wider'
						? 'collapsed'
						: 'wide';
			this.applyRailMode(next);
		});

		this.getElementById('btn-rail-add-comment')?.addEventListener('click', () => {
			eventBus.emit('review:create-from-selection', {});
		});

		this.getElementById('btn-save-sidecar')?.addEventListener('click', () => {
			eventBus.emit('metadata:save-sidecar', {});
		});

		this.getElementById('btn-load-sidecar')?.addEventListener('click', () => {
			eventBus.emit('metadata:load-sidecar', {});
		});

		for (const btn of this.filterButtons) {
			btn.addEventListener('click', () => {
				const f = btn.dataset.filter as ReviewFilter | undefined;
				if (!f) return;
				this.filter = f;
				for (const other of this.filterButtons) {
					other.classList.toggle('active', other.dataset.filter === f);
				}
				this.renderThreads();
			});
		}

		this.bindCopilotEvents();

		eventBus.addListener('metadata:loaded', ({ metadata }) => {
			this.metadata = metadata;
			this.expandedThreadIds.clear();
			this.renderAll();
		});

		eventBus.addListener('review:toggle', ({ id }) => {
			this.switchTab('review');
			if (this.railMode === 'collapsed') {
				this.applyRailMode('wide');
			}
			if (this.expandedThreadIds.has(id)) {
				this.expandedThreadIds.delete(id);
			} else {
				this.expandedThreadIds.add(id);
			}
			this.renderThreads();

			if (this.expandedThreadIds.has(id)) {
				const card = this.threadListEl?.querySelector(
					`[data-thread-id="${CSS.escape(id)}"]`
				);
				card?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
			}
		});

		eventBus.addListener('editor:selection-change', ({ selectedText }) => {
			this.selectedEditorText = selectedText;
			this.renderSelectionPreview();
		});

		eventBus.addListener('ai:settings-changed', () => {
			this.renderProviderBadge();
		});

		eventBus.addListener('copilot:review-result', ({ result, error }) => {
			if (this.reviewBtnEl) {
				this.reviewBtnEl.disabled = false;
				this.reviewBtnEl.textContent = 'Summarize & Review';
			}
			if (error) {
				this.renderSummaryError(error);
				return;
			}
			this.lastReviewResult = result;
			this.renderSummary();
		});

		eventBus.addListener('copilot:rewrite-result', ({ result, error }) => {
			if (this.rewriteBtnEl) {
				this.rewriteBtnEl.disabled = false;
				this.rewriteBtnEl.textContent = 'Generate Alternate Suggestions';
			}
			if (error) {
				this.renderRewriteError(error);
				return;
			}
			if (result) {
				this.renderRewriteResult(result);
			}
		});

		eventBus.addListener('live-review:state', (state) => {
			const wasActive = this.liveState.active;
			this.liveState = state;
			this.renderLivePane();
			if (!state.active && this.activeTab === 'live') {
				this.switchTab('review');
			} else if (!wasActive && state.active && this.railMode === 'collapsed') {
				this.applyRailMode('wide');
			}
		});

		eventBus.addListener('live-review:incoming-reply', ({ author, threadId, body }) => {
			const thread = this.metadata.reviews.find((r) => r.id === threadId);
			if (!thread) return;
			thread.replies.push({
				id: makeId('r'),
				author,
				body,
				createdAt: new Date().toISOString(),
			});
			thread.updatedAt = new Date().toISOString();
			this.expandedThreadIds.add(thread.id);
			this.emitMetadataChanged();
			this.renderThreads();
			eventBus.emit('toast:show', {
				message: `${author} replied on "${thread.quote.slice(0, 32)}"`,
				type: 'info',
			});
		});

		eventBus.addListener('live-review:save-transcript', ({ sessionId, messages }) => {
			if (messages.length === 0) return;
			const existing = this.metadata.chatTranscripts ?? [];
			this.metadata = {
				...this.metadata,
				chatTranscripts: [
					...existing,
					{
						id: makeId('chatlog'),
						sessionId,
						savedAt: new Date().toISOString(),
						messages: [...messages],
					},
				],
			};
			this.emitMetadataChanged();
			eventBus.emit('toast:show', {
				message: `Saved ${messages.length} chat message(s) to .metadata.json`,
				type: 'success',
			});
		});

		void this.loadTones();
		this.renderAll();
		this.renderLivePane();
	}

	private bindLiveEvents(): void {
		this.getElementById('btn-live-open-invites')?.addEventListener('click', () => {
			eventBus.emit('live-review:open-dialog', {});
		});

		this.getElementById('btn-live-end-session')?.addEventListener('click', () => {
			void liveReviewClient.endSession().then(() => {
				eventBus.emit('toast:show', {
					message: 'Live Review session ended',
					type: 'info',
				});
			});
		});

		const submitChat = () => {
			const text = this.liveChatInputEl?.value.trim() ?? '';
			if (!text) return;
			liveReviewClient.sendChat(text, 'Author');
			if (this.liveChatInputEl) this.liveChatInputEl.value = '';
		};

		this.getElementById('btn-live-chat-send')?.addEventListener('click', submitChat);
		this.liveChatInputEl?.addEventListener('keydown', (e) => {
			if (e.key === 'Enter') {
				e.preventDefault();
				submitChat();
			}
		});

		this.getElementById('btn-live-save-chat')?.addEventListener('click', () => {
			const st = liveReviewClient.getState();
			if (!st.sessionId || st.chat.length === 0) {
				eventBus.emit('toast:show', {
					message: 'No chat messages to save yet',
					type: 'info',
				});
				return;
			}
			eventBus.emit('live-review:save-transcript', {
				sessionId: st.sessionId,
				messages: st.chat,
			});
		});
	}

	private bindCopilotEvents(): void {
		this.getElementById('btn-copilot-settings')?.addEventListener('click', () => {
			void showAISettingsDialog();
		});

		this.reviewBtnEl?.addEventListener('click', () => {
			if (this.reviewBtnEl) {
				this.reviewBtnEl.disabled = true;
				this.reviewBtnEl.textContent = 'Reviewing...';
			}
			if (this.summaryBoxEl) {
				this.summaryBoxEl.innerHTML = '<p class="rail-hint">Analyzing note with AI...</p>';
			}
			eventBus.emit('copilot:review-note', {});
		});

		this.toneSelectEl?.addEventListener('change', () => {
			this.renderToneDescription();
		});

		this.rewriteBtnEl?.addEventListener('click', () => {
			const toneId = this.toneSelectEl?.value ?? 'as-is';
			const text = this.selectedEditorText.trim();
			if (!text) {
				eventBus.emit('toast:show', {
					message: 'Highlight a sentence in the editor first',
					type: 'info',
				});
				return;
			}
			const preset = this.tones.find((t) => t.id === toneId);
			if (this.rewriteBtnEl) {
				this.rewriteBtnEl.disabled = true;
				this.rewriteBtnEl.textContent = 'Generating...';
			}
			if (this.rewriteOutputEl) {
				this.rewriteOutputEl.classList.remove('hidden');
				this.rewriteOutputEl.innerHTML =
					'<p class="rail-hint">Generating grammar &amp; tone suggestions...</p>';
			}
			eventBus.emit('copilot:rewrite-selection', {
				toneId,
				selectedText: text,
				toneLabel: preset?.label,
				tonePrompt: preset?.systemPrompt,
			});
		});

		this.getElementById('btn-ctx-add-file')?.addEventListener('click', () => {
			void this.handleAttachFileContext();
		});

		this.getElementById('btn-ctx-add-url')?.addEventListener('click', () => {
			void this.handleAttachUrlContext();
		});

		this.getElementById('btn-ctx-toggle-snippet')?.addEventListener('click', () => {
			this.snippetFormEl?.classList.toggle('hidden');
			this.snippetTitleEl?.focus();
		});

		this.getElementById('btn-ctx-cancel-snippet')?.addEventListener('click', () => {
			this.snippetFormEl?.classList.add('hidden');
			if (this.snippetTitleEl) this.snippetTitleEl.value = '';
			if (this.snippetBodyEl) this.snippetBodyEl.value = '';
		});

		this.getElementById('btn-ctx-save-snippet')?.addEventListener('click', () => {
			const body = this.snippetBodyEl?.value.trim() ?? '';
			if (!body) return;
			const title = this.snippetTitleEl?.value.trim() || 'Pasted Snippet';
			this.addContextRef({
				id: makeId('ctx'),
				kind: 'snippet',
				title,
				contentOrUrl: body,
				addedAt: new Date().toISOString(),
			});
			if (this.snippetTitleEl) this.snippetTitleEl.value = '';
			if (this.snippetBodyEl) this.snippetBodyEl.value = '';
			this.snippetFormEl?.classList.add('hidden');
		});
	}

	private async handleAttachUrlContext(): Promise<void> {
		const url = await showTextInputDialog({
			title: 'Attach Web / Blog URL Context',
			message: 'Comma will attempt a best-effort text fetch for AI context:',
			placeholder: 'https://example.com/blog-post',
			confirmLabel: 'Fetch & Attach',
		});
		if (!url) return;

		eventBus.emit('toast:show', {
			message: 'Fetching URL content...',
			type: 'info',
		});

		try {
			const res = await fetch('/api/fetch-url', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ url }),
			});
			const data = (await res.json()) as {
				ok?: boolean;
				title?: string;
				text?: string;
				truncated?: boolean;
				reason?: string;
			};

			if (data.ok && data.text) {
				const title = (data.title || url).slice(0, 64);
				this.addContextRef({
					id: makeId('ctx'),
					kind: 'url',
					title,
					contentOrUrl: `URL: ${url}\n\n${data.text}`,
					addedAt: new Date().toISOString(),
				});
				eventBus.emit('toast:show', {
					message: `Fetched "${title}"${data.truncated ? ' (trimmed to 15k chars)' : ''}`,
					type: 'success',
				});
				return;
			}

			const reason = data.reason || 'Blocked by remote site (JS/CAPTCHA/auth)';
			this.addContextRef({
				id: makeId('ctx'),
				kind: 'url',
				title: url.replace(/^https?:\/\//i, '').slice(0, 48),
				contentOrUrl: `URL: ${url}\n[Fetch note: ${reason}. Paste relevant text as a snippet if needed.]`,
				addedAt: new Date().toISOString(),
			});
			eventBus.emit('toast:show', {
				message: `Saved URL only (${reason})`,
				type: 'info',
			});
		} catch {
			this.addContextRef({
				id: makeId('ctx'),
				kind: 'url',
				title: url.replace(/^https?:\/\//i, '').slice(0, 48),
				contentOrUrl: `URL: ${url}`,
				addedAt: new Date().toISOString(),
			});
			eventBus.emit('toast:show', {
				message: 'Saved URL reference (offline/fetch failed)',
				type: 'info',
			});
		}
	}

	private async handleAttachFileContext(): Promise<void> {
		try {
			const opened = await openFileFromDisk();
			if (!opened) return;
			const text = extractPlainTextForContext(opened.name, opened.content);
			this.addContextRef({
				id: makeId('ctx'),
				kind: 'comma-file',
				title: opened.name,
				contentOrUrl: text,
				addedAt: new Date().toISOString(),
			});
			eventBus.emit('toast:show', {
				message: `Attached ${opened.name} as AI context`,
				type: 'success',
			});
		} catch (error) {
			console.error('Failed to attach context file:', error);
			eventBus.emit('toast:show', {
				message: 'Could not read context file',
				type: 'error',
			});
		}
	}

	private addContextRef(ref: ContextReference): void {
		this.metadata = {
			...this.metadata,
			updatedAt: new Date().toISOString(),
			contextRefs: [...this.metadata.contextRefs, ref],
		};
		this.emitMetadataChanged();
		this.renderContextRefs();
	}

	private async loadTones(): Promise<void> {
		try {
			const res = await fetch('/api/tones');
			if (res.ok) {
				const data = (await res.json()) as { tones?: TonePreset[] };
				if (Array.isArray(data.tones) && data.tones.length > 0) {
					this.tones = data.tones;
				}
			}
		} catch {
			// Offline or standalone browser fallback uses FALLBACK_TONES
		}
		this.renderToneSelect();
	}

	private switchTab(tab: RailTab): void {
		this.activeTab = tab;
		const isReview = tab === 'review';
		const isCopilot = tab === 'copilot';
		const isLive = tab === 'live';
		this.tabReviewBtn?.classList.toggle('active', isReview);
		this.tabCopilotBtn?.classList.toggle('active', isCopilot);
		this.tabLiveBtn?.classList.toggle('active', isLive);
		this.tabReviewBtn?.setAttribute('aria-selected', String(isReview));
		this.tabCopilotBtn?.setAttribute('aria-selected', String(isCopilot));
		this.tabLiveBtn?.setAttribute('aria-selected', String(isLive));
		this.paneReviewEl?.classList.toggle('hidden', !isReview);
		this.paneCopilotEl?.classList.toggle('hidden', !isCopilot);
		this.paneLiveEl?.classList.toggle('hidden', !isLive);
	}

	private renderLivePane(): void {
		const active = this.liveState.active;
		this.tabLiveBtn?.classList.toggle('hidden', !active);
		if (!active) return;

		if (this.liveCountEl) {
			this.liveCountEl.textContent = String(this.liveState.chat.length);
		}
		const approvedCount = this.liveState.reviewers.filter(
			(r) => r.status === 'approved'
		).length;
		if (this.liveStatusEl) {
			this.liveStatusEl.textContent = `Live · ${approvedCount} ${approvedCount === 1 ? 'reviewer' : 'reviewers'}`;
		}

		if (this.livePendingEl) {
			const pending = this.liveState.reviewers.filter(
				(r) => r.status === 'pending'
			);
			this.livePendingEl.innerHTML = '';
			this.livePendingEl.classList.toggle('hidden', pending.length === 0);
			for (const rev of pending) {
				const row = document.createElement('div');
				row.className = 'comma-live-pending-item';
				const label = document.createElement('span');
				label.textContent = `${rev.name} wants to join`;
				const btns = document.createElement('div');
				btns.className = 'comma-live-item-btns';

				const allowBtn = document.createElement('button');
				allowBtn.type = 'button';
				allowBtn.className = 'primary';
				allowBtn.textContent = 'Allow';
				allowBtn.addEventListener('click', () => {
					void liveReviewClient.decideReviewer(rev.reviewerId, 'approve');
				});

				const denyBtn = document.createElement('button');
				denyBtn.type = 'button';
				denyBtn.className = 'danger';
				denyBtn.textContent = 'Deny';
				denyBtn.addEventListener('click', () => {
					void liveReviewClient.decideReviewer(rev.reviewerId, 'kick');
				});

				btns.append(allowBtn, denyBtn);
				row.append(label, btns);
				this.livePendingEl.appendChild(row);
			}
		}

		if (this.liveChatListEl) {
			this.liveChatListEl.innerHTML = '';
			if (this.liveState.chat.length === 0) {
				const hint = document.createElement('p');
				hint.className = 'rail-hint';
				hint.textContent =
					'Live session chat is active. Messages stay ephemeral unless you click "Save Chat to Metadata".';
				this.liveChatListEl.appendChild(hint);
			} else {
				for (const msg of this.liveState.chat) {
					const item = document.createElement('div');
					item.className = `comma-live-chat-msg ${msg.role}`;

					const head = document.createElement('div');
					head.className = 'comma-live-chat-head';
					const sender = document.createElement('strong');
					sender.textContent = msg.sender;
					const time = document.createElement('span');
					time.textContent = new Date(msg.createdAt).toLocaleTimeString([], {
						hour: '2-digit',
						minute: '2-digit',
					});
					head.append(sender, time);

					const body = document.createElement('div');
					body.className = 'comma-live-chat-body';
					body.textContent = msg.body;

					item.append(head, body);
					this.liveChatListEl.appendChild(item);
				}
				this.liveChatListEl.scrollTop = this.liveChatListEl.scrollHeight;
			}
		}
	}

	private applyRailMode(next: RailMode): void {
		this.railMode = next;
		this.container.classList.toggle('wider', next === 'wider');
		this.container.classList.toggle('collapsed', next === 'collapsed');

		if (!this.toggleRailBtn) return;
		if (next === 'wide') {
			this.toggleRailBtn.textContent = '‹';
			this.toggleRailBtn.title = 'Widen Review Margin (33%)';
		} else if (next === 'wider') {
			this.toggleRailBtn.textContent = '»';
			this.toggleRailBtn.title = 'Collapse Review Margin';
		} else {
			this.toggleRailBtn.textContent = '«';
			this.toggleRailBtn.title = 'Restore Review Margin (Wide)';
		}
	}

	private emitMetadataChanged(): void {
		this.metadata.updatedAt = new Date().toISOString();
		eventBus.emit('metadata:changed', { metadata: this.metadata });
	}

	private renderAll(): void {
		this.renderProviderBadge();
		this.renderThreads();
		this.renderSummary();
		this.renderSelectionPreview();
		this.renderToneSelect();
		this.renderContextRefs();
	}

	private renderProviderBadge(): void {
		if (!this.providerLabelEl) return;
		const s = getAISettings();
		if (!s.baseUrl || !s.model) {
			this.providerLabelEl.textContent = 'AI: Not configured';
			this.providerLabelEl.classList.remove('configured');
			return;
		}
		this.providerLabelEl.textContent = `${s.model} (${s.mode.toUpperCase()})`;
		this.providerLabelEl.classList.add('configured');
	}

	private renderThreads(): void {
		const openCount = this.metadata.reviews.filter((r) => !r.isResolved).length;
		if (this.openCountEl) {
			this.openCountEl.textContent = String(openCount);
		}

		if (!this.threadListEl) return;
		this.threadListEl.innerHTML = '';

		const filtered = this.metadata.reviews.filter((thread) => {
			if (this.filter === 'open') return !thread.isResolved;
			if (this.filter === 'todos') return thread.isTodo;
			if (this.filter === 'resolved') return thread.isResolved;
			return true;
		});

		if (filtered.length === 0) {
			const empty = document.createElement('div');
			empty.className = 'comma-rail-empty';
			const title = document.createElement('p');
			title.className = 'rail-title';
			title.textContent =
				this.metadata.reviews.length === 0
					? 'No review comments yet'
					: 'No threads match this filter';
			const hint = document.createElement('p');
			hint.className = 'rail-hint';
			hint.textContent =
				'Highlight text in the editor and click "+ Comment" to start a review thread or convert an action into a To-Do.';
			empty.append(title, hint);
			this.threadListEl.appendChild(empty);
			return;
		}

		for (const thread of filtered) {
			this.threadListEl.appendChild(this.buildThreadCard(thread));
		}
	}

	private buildThreadCard(thread: ReviewThread): HTMLElement {
		const isExpanded = this.expandedThreadIds.has(thread.id);
		const card = document.createElement('article');
		card.className = `comma-thread-card${thread.isResolved ? ' resolved' : ''}${isExpanded ? ' expanded' : ' compact'}`;
		card.dataset.threadId = thread.id;

		const header = document.createElement('div');
		header.className = 'comma-thread-header';

		const quoteBtn = document.createElement('button');
		quoteBtn.type = 'button';
		quoteBtn.className = 'comma-thread-quote';
		const badge = thread.isTodo
			? thread.todoDone
				? '☑ To-Do'
				: '☐ To-Do'
			: thread.isAi
				? '🤖'
				: '💬';
		quoteBtn.textContent = `${badge} "${thread.quote.slice(0, 46)}${thread.quote.length > 46 ? '…' : ''}"`;
		quoteBtn.title = 'Toggle thread / Jump to highlight';
		quoteBtn.addEventListener('click', () => {
			if (this.expandedThreadIds.has(thread.id)) {
				this.expandedThreadIds.delete(thread.id);
			} else {
				this.expandedThreadIds.add(thread.id);
				eventBus.emit('review:focus-highlight', { id: thread.id });
			}
			this.renderThreads();
		});

		const metaBadges = document.createElement('span');
		metaBadges.className = 'comma-thread-badges';
		metaBadges.textContent = thread.isResolved
			? 'Resolved'
			: `${thread.replies.length} ${thread.replies.length === 1 ? 'reply' : 'replies'}`;

		header.append(quoteBtn, metaBadges);
		card.appendChild(header);

		if (!isExpanded) {
			return card;
		}

		const bodyWrap = document.createElement('div');
		bodyWrap.className = 'comma-thread-body';

		if (thread.isTodo) {
			bodyWrap.appendChild(this.buildTodoRow(thread));
		} else {
			const commentInput = document.createElement('textarea');
			commentInput.className = 'comma-comment-input';
			commentInput.rows = 2;
			commentInput.placeholder = 'Write your review comment...';
			commentInput.value = thread.body;
			commentInput.addEventListener('change', () => {
				thread.body = commentInput.value;
				this.emitMetadataChanged();
			});
			bodyWrap.appendChild(commentInput);
		}

		if (thread.suggestedText) {
			const sugBox = document.createElement('div');
			sugBox.className = 'comma-suggestion-box';

			const sugLabel = document.createElement('div');
			sugLabel.className = 'comma-suggestion-label';
			const statusLabel = thread.suggestionStatus || 'pending';
			sugLabel.textContent = `Suggested replacement (${statusLabel}) by ${thread.author}:`;

			const sugText = document.createElement('div');
			sugText.className = 'comma-suggestion-text';
			sugText.textContent = thread.suggestedText;

			sugBox.append(sugLabel, sugText);

			if (!thread.suggestionStatus || thread.suggestionStatus === 'pending') {
				const sugBtns = document.createElement('div');
				sugBtns.className = 'comma-suggestion-btns';

				const acceptBtn = document.createElement('button');
				acceptBtn.type = 'button';
				acceptBtn.className = 'primary';
				acceptBtn.textContent = 'Accept Suggestion';
				acceptBtn.addEventListener('click', () => {
					thread.suggestionStatus = 'accepted';
					thread.isResolved = true;
					eventBus.emit('review:accept-suggestion', {
						id: thread.id,
						quote: thread.quote,
						suggestedText: thread.suggestedText ?? '',
					});
					this.emitMetadataChanged();
					this.renderThreads();
				});

				const rejectBtn = document.createElement('button');
				rejectBtn.type = 'button';
				rejectBtn.textContent = 'Reject';
				rejectBtn.addEventListener('click', () => {
					thread.suggestionStatus = 'rejected';
					this.emitMetadataChanged();
					this.renderThreads();
				});

				sugBtns.append(acceptBtn, rejectBtn);
				sugBox.appendChild(sugBtns);
			}

			bodyWrap.appendChild(sugBox);
		}

		const actionRow = document.createElement('div');
		actionRow.className = 'comma-thread-actions';

		const todoToggleBtn = document.createElement('button');
		todoToggleBtn.type = 'button';
		todoToggleBtn.textContent = thread.isTodo ? 'Convert to Comment' : 'Convert to To-Do';
		todoToggleBtn.addEventListener('click', () => {
			thread.isTodo = !thread.isTodo;
			if (thread.isTodo && !thread.todoOwner) {
				thread.todoOwner = 'Owner';
			}
			this.emitMetadataChanged();
			this.renderThreads();
		});

		const resolveBtn = document.createElement('button');
		resolveBtn.type = 'button';
		resolveBtn.textContent = thread.isResolved ? 'Reopen' : 'Resolve';
		resolveBtn.addEventListener('click', () => {
			thread.isResolved = !thread.isResolved;
			this.emitMetadataChanged();
			this.renderThreads();
		});

		const deleteBtn = document.createElement('button');
		deleteBtn.type = 'button';
		deleteBtn.className = 'danger';
		deleteBtn.textContent = 'Delete';
		deleteBtn.addEventListener('click', () => {
			this.metadata = {
				...this.metadata,
				reviews: this.metadata.reviews.filter((r) => r.id !== thread.id),
			};
			this.expandedThreadIds.delete(thread.id);
			this.emitMetadataChanged();
			eventBus.emit('review:delete', { id: thread.id });
			this.renderThreads();
		});

		actionRow.append(todoToggleBtn, resolveBtn, deleteBtn);
		bodyWrap.appendChild(actionRow);
		bodyWrap.appendChild(this.buildRepliesSection(thread));

		card.appendChild(bodyWrap);
		return card;
	}

	private buildTodoRow(thread: ReviewThread): HTMLElement {
		const todoBox = document.createElement('div');
		todoBox.className = `comma-todo-box${thread.todoDone ? ' done' : ''}`;

		const topLine = document.createElement('div');
		topLine.className = 'comma-todo-line';

		const checkbox = document.createElement('input');
		checkbox.type = 'checkbox';
		checkbox.checked = thread.todoDone;
		checkbox.title = 'Mark action done';
		checkbox.addEventListener('change', () => {
			thread.todoDone = checkbox.checked;
			this.emitMetadataChanged();
			this.renderThreads();
		});

		const sep1 = document.createElement('span');
		sep1.className = 'comma-todo-sep';
		sep1.textContent = '-';

		const ownerInput = document.createElement('input');
		ownerInput.type = 'text';
		ownerInput.className = 'comma-todo-owner';
		ownerInput.placeholder = 'Owner';
		ownerInput.value = thread.todoOwner;
		ownerInput.addEventListener('change', () => {
			thread.todoOwner = ownerInput.value.trim();
			this.emitMetadataChanged();
		});

		const sep2 = document.createElement('span');
		sep2.className = 'comma-todo-sep';
		sep2.textContent = '- ETA:';

		const etaInput = document.createElement('input');
		etaInput.type = 'text';
		etaInput.className = 'comma-todo-eta';
		etaInput.placeholder = 'mm/dd/yyyy';
		etaInput.value = thread.todoEta;
		etaInput.addEventListener('change', () => {
			thread.todoEta = etaInput.value.trim();
			this.emitMetadataChanged();
		});

		topLine.append(checkbox, sep1, ownerInput, sep2, etaInput);

		const actionInput = document.createElement('textarea');
		actionInput.className = 'comma-todo-action';
		actionInput.rows = 2;
		actionInput.placeholder = 'Action written by reviewer...';
		actionInput.value = thread.body;
		actionInput.addEventListener('change', () => {
			thread.body = actionInput.value;
			this.emitMetadataChanged();
		});

		todoBox.append(topLine, actionInput);
		return todoBox;
	}

	private buildRepliesSection(thread: ReviewThread): HTMLElement {
		const wrap = document.createElement('div');
		wrap.className = 'comma-replies-wrap';

		if (thread.replies.length > 0) {
			const list = document.createElement('div');
			list.className = 'comma-replies-list';
			for (const reply of thread.replies) {
				const item = document.createElement('div');
				item.className = 'comma-reply-item';

				const head = document.createElement('div');
				head.className = 'comma-reply-head';

				const author = document.createElement('span');
				author.className = 'comma-reply-author';
				author.textContent = reply.author;

				const delReply = document.createElement('button');
				delReply.type = 'button';
				delReply.className = 'comma-icon-del';
				delReply.textContent = '×';
				delReply.title = 'Delete reply';
				delReply.addEventListener('click', () => {
					thread.replies = thread.replies.filter((r) => r.id !== reply.id);
					this.emitMetadataChanged();
					this.renderThreads();
				});

				head.append(author, delReply);

				const text = document.createElement('div');
				text.className = 'comma-reply-text';
				text.textContent = reply.body;

				item.append(head, text);
				list.appendChild(item);
			}
			wrap.appendChild(list);
		}

		const replyRow = document.createElement('div');
		replyRow.className = 'comma-reply-form input-group';

		const input = document.createElement('input');
		input.type = 'text';
		input.placeholder = 'Reply...';

		const sendBtn = document.createElement('button');
		sendBtn.type = 'button';
		sendBtn.textContent = 'Reply';

		const submitReply = () => {
			const text = input.value.trim();
			if (!text) return;
			const newReply: ReviewReply = {
				id: makeId('r'),
				author: 'You',
				body: text,
				createdAt: new Date().toISOString(),
			};
			thread.replies.push(newReply);
			this.emitMetadataChanged();
			this.renderThreads();
		};

		sendBtn.addEventListener('click', submitReply);
		input.addEventListener('keydown', (e) => {
			if (e.key === 'Enter') {
				e.preventDefault();
				submitReply();
			}
		});

		replyRow.append(input, sendBtn);
		wrap.appendChild(replyRow);
		return wrap;
	}

	private renderSummaryError(error: string): void {
		if (!this.summaryBoxEl) return;
		this.summaryBoxEl.innerHTML = '';
		const p = document.createElement('p');
		p.className = 'comma-error-text';
		p.textContent = error;
		this.summaryBoxEl.appendChild(p);
	}

	private renderSummary(): void {
		if (!this.summaryBoxEl) return;
		this.summaryBoxEl.innerHTML = '';

		const summaryText = this.lastReviewResult?.summary || this.metadata.ai.summary;
		if (!summaryText) {
			const p = document.createElement('p');
			p.className = 'rail-hint';
			p.textContent =
				"Run a full-document AI pass to see a reader's-POV summary, strengths, gaps, and suggested margin comments.";
			this.summaryBoxEl.appendChild(p);
			return;
		}

		const p = document.createElement('p');
		p.className = 'comma-summary-text';
		p.textContent = summaryText;
		this.summaryBoxEl.appendChild(p);

		if (this.lastReviewResult && this.lastReviewResult.strengths.length > 0) {
			this.summaryBoxEl.appendChild(
				this.buildBulletList('Strengths', this.lastReviewResult.strengths)
			);
		}
		if (this.lastReviewResult && this.lastReviewResult.gaps.length > 0) {
			this.summaryBoxEl.appendChild(
				this.buildBulletList('Gaps / Open Questions', this.lastReviewResult.gaps)
			);
		}

		if (
			this.lastReviewResult &&
			this.lastReviewResult.suggestedComments.length > 0
		) {
			const sugWrap = document.createElement('div');
			sugWrap.className = 'comma-ai-suggestions-block';
			const title = document.createElement('div');
			title.className = 'comma-subhead';
			title.textContent = 'Suggested Review Comments';
			sugWrap.appendChild(title);

			for (const item of this.lastReviewResult.suggestedComments) {
				const card = document.createElement('div');
				card.className = 'comma-ai-comment-card';

				const q = document.createElement('div');
				q.className = 'comma-ai-quote';
				q.textContent = `"${item.quote}"`;

				const c = document.createElement('div');
				c.className = 'comma-ai-comment-body';
				c.textContent = item.comment;

				const addBtn = document.createElement('button');
				addBtn.type = 'button';
				addBtn.textContent = item.isTodo
					? '+ Add as To-Do in Margin'
					: '+ Add to Review Margin';
				addBtn.addEventListener('click', () => {
					eventBus.emit('copilot:add-ai-comment', {
						quote: item.quote,
						comment: item.comment,
						isTodo: item.isTodo,
					});
				});

				card.append(q, c, addBtn);
				sugWrap.appendChild(card);
			}
			this.summaryBoxEl.appendChild(sugWrap);
		}
	}

	private buildBulletList(heading: string, items: string[]): HTMLElement {
		const box = document.createElement('div');
		box.className = 'comma-ai-bullets';
		const head = document.createElement('div');
		head.className = 'comma-subhead';
		head.textContent = heading;
		const ul = document.createElement('ul');
		for (const item of items) {
			const li = document.createElement('li');
			li.textContent = item;
			ul.appendChild(li);
		}
		box.append(head, ul);
		return box;
	}

	private renderRewriteError(error: string): void {
		if (!this.rewriteOutputEl) return;
		this.rewriteOutputEl.classList.remove('hidden');
		this.rewriteOutputEl.innerHTML = '';
		const p = document.createElement('p');
		p.className = 'comma-error-text';
		p.textContent = error;
		this.rewriteOutputEl.appendChild(p);
	}

	private renderRewriteResult(result: ToneRewriteResult): void {
		if (!this.rewriteOutputEl) return;
		this.rewriteOutputEl.classList.remove('hidden');
		this.rewriteOutputEl.innerHTML = '';

		const notes = document.createElement('div');
		notes.className = 'comma-grammar-notes';
		notes.textContent = result.grammarNotes;
		this.rewriteOutputEl.appendChild(notes);

		for (const suggestion of result.suggestions) {
			const card = document.createElement('div');
			card.className = 'comma-rewrite-card';

			const textEl = document.createElement('div');
			textEl.className = 'comma-rewrite-text';
			textEl.textContent = suggestion;

			const btns = document.createElement('div');
			btns.className = 'comma-rewrite-btns';

			const replaceBtn = document.createElement('button');
			replaceBtn.type = 'button';
			replaceBtn.className = 'primary';
			replaceBtn.textContent = 'Replace';
			replaceBtn.addEventListener('click', () => {
				eventBus.emit('copilot:apply-rewrite', { text: suggestion });
			});

			const copyBtn = document.createElement('button');
			copyBtn.type = 'button';
			copyBtn.textContent = 'Copy';
			copyBtn.addEventListener('click', () => {
				void navigator.clipboard.writeText(suggestion);
				eventBus.emit('toast:show', {
					message: 'Copied suggestion to clipboard',
					type: 'info',
				});
			});

			btns.append(replaceBtn, copyBtn);
			card.append(textEl, btns);
			this.rewriteOutputEl.appendChild(card);
		}
	}

	private renderSelectionPreview(): void {
		if (!this.selectionPreviewEl) return;
		const text = this.selectedEditorText.trim();
		if (!text) {
			this.selectionPreviewEl.classList.add('empty');
			this.selectionPreviewEl.textContent =
				'Highlight a sentence in the editor to generate alternate suggestions.';
			return;
		}
		this.selectionPreviewEl.classList.remove('empty');
		this.selectionPreviewEl.textContent = `"${text.slice(0, 140)}${text.length > 140 ? '…' : ''}"`;
	}

	private renderToneSelect(): void {
		if (!this.toneSelectEl) return;
		const previous = this.toneSelectEl.value;
		this.toneSelectEl.innerHTML = '';
		for (const tone of this.tones) {
			const opt = document.createElement('option');
			opt.value = tone.id;
			opt.textContent = tone.label;
			this.toneSelectEl.appendChild(opt);
		}
		if (previous && this.tones.some((t) => t.id === previous)) {
			this.toneSelectEl.value = previous;
		}
		this.renderToneDescription();
	}

	private renderToneDescription(): void {
		if (!this.toneDescEl || !this.toneSelectEl) return;
		const selected = this.tones.find((t) => t.id === this.toneSelectEl?.value);
		this.toneDescEl.textContent = selected?.description ?? '';
	}

	private renderContextRefs(): void {
		if (!this.contextListEl) return;
		this.contextListEl.innerHTML = '';

		if (this.metadata.contextRefs.length === 0) {
			const empty = document.createElement('p');
			empty.className = 'rail-hint';
			empty.textContent =
				'Attach a .comma file, blog URL, or pasted email snippet to give Co-Pilot extra background.';
			this.contextListEl.appendChild(empty);
			return;
		}

		for (const ref of this.metadata.contextRefs) {
			const item = document.createElement('div');
			item.className = 'comma-context-item';

			const top = document.createElement('div');
			top.className = 'comma-context-top';

			const kindBadge = document.createElement('span');
			kindBadge.className = 'comma-context-kind';
			kindBadge.textContent =
				ref.kind === 'comma-file' ? 'FILE' : ref.kind === 'url' ? 'URL' : 'TEXT';

			const title = document.createElement('span');
			title.className = 'comma-context-title';
			title.textContent = ref.title;

			const removeBtn = document.createElement('button');
			removeBtn.type = 'button';
			removeBtn.className = 'comma-icon-del';
			removeBtn.textContent = '×';
			removeBtn.title = 'Remove reference';
			removeBtn.addEventListener('click', () => {
				this.metadata = {
					...this.metadata,
					contextRefs: this.metadata.contextRefs.filter((c) => c.id !== ref.id),
				};
				this.emitMetadataChanged();
				this.renderContextRefs();
			});

			top.append(kindBadge, title, removeBtn);

			const preview = document.createElement('div');
			preview.className = 'comma-context-preview';
			preview.textContent = `${ref.contentOrUrl.slice(0, 100)}${ref.contentOrUrl.length > 100 ? '…' : ''}`;

			item.append(top, preview);
			this.contextListEl.appendChild(item);
		}
	}
}

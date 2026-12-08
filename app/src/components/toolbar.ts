import { Component } from '../core/component';
import { eventBus } from '../core/eventBus';
import type { EditorSelectionState, FileStatePayload } from '../contracts/appEvents';
import {
	getAISettings,
	saveAISettings,
	showAISettingsDialog,
} from '../services/ai-settings-service';
import { showHelpDialog } from '../services/help-dialog';
import { showTextInputDialog } from '../services/input-dialog';

const THEME_STORAGE_KEY = 'comma.theme.v1';

export class Toolbar extends Component {
	private commandButtons: HTMLButtonElement[] = [];
	private tableToolsEl: HTMLElement | null = null;
	private wordCountEl: HTMLElement | null = null;
	private fileNameBadgeEl: HTMLElement | null = null;
	private exportCodeBtnEl: HTMLButtonElement | null = null;
	private ghostToggleBtnEl: HTMLButtonElement | null = null;
	private liveReviewBtnEl: HTMLButtonElement | null = null;
	private fileInputEl: HTMLInputElement | null = null;
	private keydownHandler: ((e: KeyboardEvent) => void) | null = null;

	protected bindEvents(): void {
		this.commandButtons = Array.from(
			this.container.querySelectorAll<HTMLButtonElement>('button[data-cmd]')
		);
		this.tableToolsEl = this.getElementById('table-context-tools');
		this.wordCountEl = this.getElementById('word-count-badge');
		this.fileNameBadgeEl = this.getElementById('file-name-badge');
		this.exportCodeBtnEl = this.getElementById('btn-export-code') as HTMLButtonElement;
		this.ghostToggleBtnEl = this.getElementById('btn-ai-ghost-toggle') as HTMLButtonElement;
		this.liveReviewBtnEl = this.getElementById('btn-live-review') as HTMLButtonElement;
		this.fileInputEl = this.getElementById('image-file-input') as HTMLInputElement;

		this.syncGhostButton();
		this.ghostToggleBtnEl?.addEventListener('click', () => {
			const current = getAISettings();
			const updated = saveAISettings({
				...current,
				ghostEnabled: !current.ghostEnabled,
			});
			this.syncGhostButton();
			eventBus.emit('toast:show', {
				message: updated.ghostEnabled
					? 'Auto AI Ghost Completion ON (Tab to accept, Alt+\\ to trigger)'
					: 'Auto AI Ghost Completion OFF',
				type: 'info',
			});
		});

		this.getElementById('btn-ai-settings')?.addEventListener('click', () => {
			void showAISettingsDialog();
		});

		const themeBtn = this.getElementById('btn-toggle-theme') as HTMLButtonElement | null;
		this.applySavedTheme(themeBtn);
		themeBtn?.addEventListener('click', () => {
			const isDark = document.body.classList.toggle('theme-dark');
			try {
				localStorage.setItem(THEME_STORAGE_KEY, isDark ? 'dark' : 'light');
			} catch {
				// ignore storage errors
			}
			this.syncThemeButton(themeBtn, isDark);
		});

		eventBus.addListener('ai:settings-changed', () => {
			this.syncGhostButton();
		});

		this.getElementById('btn-file-new')?.addEventListener('click', () => {
			eventBus.emit('file:new', {});
		});
		this.getElementById('btn-file-open')?.addEventListener('click', () => {
			eventBus.emit('file:open', {});
		});
		this.getElementById('btn-file-save')?.addEventListener('click', () => {
			eventBus.emit('file:save', {});
		});
		this.getElementById('btn-file-save-as')?.addEventListener('click', () => {
			eventBus.emit('file:save-as', {});
		});
		this.getElementById('btn-bind-folder')?.addEventListener('click', () => {
			eventBus.emit('file:bind-folder', {});
		});
		this.getElementById('btn-add-comment')?.addEventListener('click', () => {
			eventBus.emit('review:create-from-selection', {});
		});
		this.exportCodeBtnEl?.addEventListener('click', () => {
			eventBus.emit('file:export-code', {});
		});
		this.getElementById('btn-sheet-import')?.addEventListener('click', () => {
			eventBus.emit('sheet:import', {});
		});
		this.getElementById('btn-sheet-export')?.addEventListener('click', () => {
			eventBus.emit('sheet:export', { format: 'json' });
		});
		this.getElementById('btn-find-replace')?.addEventListener('click', () => {
			eventBus.emit('find:open', { showReplace: false });
		});
		this.liveReviewBtnEl?.addEventListener('click', () => {
			eventBus.emit('live-review:open-dialog', {});
		});
		this.getElementById('btn-help')?.addEventListener('click', () => {
			showHelpDialog();
		});
		eventBus.addListener('help:open', () => {
			showHelpDialog();
		});
		eventBus.addListener('live-review:state', (state) => {
			if (!this.liveReviewBtnEl) return;
			const count = state.reviewers.filter((r) => r.status === 'approved').length;
			this.liveReviewBtnEl.classList.toggle('live-active', state.active);
			this.liveReviewBtnEl.textContent = state.active
				? `● Live (${count})`
				: '📡 Live';
		});

		for (const btn of this.commandButtons) {
			btn.addEventListener('click', () => {
				const command = btn.dataset.cmd;
				if (!command) return;
				const level = btn.dataset.level ? Number(btn.dataset.level) : undefined;
				eventBus.emit('editor:command', {
					command,
					payload: level !== undefined ? { level } : undefined,
				});
			});
		}

		const imageFileBtn = this.getElementById('btn-insert-image-file');
		imageFileBtn?.addEventListener('click', () => {
			this.fileInputEl?.click();
		});

		this.fileInputEl?.addEventListener('change', () => {
			const file = this.fileInputEl?.files?.[0];
			if (!file) return;
			const reader = new FileReader();
			reader.onload = () => {
				if (typeof reader.result === 'string') {
					eventBus.emit('editor:command', {
						command: 'insertImage',
						payload: { src: reader.result, alt: file.name },
					});
				}
			};
			reader.readAsDataURL(file);
			this.fileInputEl!.value = '';
		});

		const imageUrlBtn = this.getElementById('btn-insert-image-url');
		imageUrlBtn?.addEventListener('click', () => {
			void this.handleInsertImageFromUrl();
		});

		this.keydownHandler = (e: KeyboardEvent) => {
			if (e.key === 'F1') {
				e.preventDefault();
				showHelpDialog();
				return;
			}
			const isMod = e.ctrlKey || e.metaKey;
			if (!isMod) return;
			const key = e.key.toLowerCase();
			if (key === 's') {
				e.preventDefault();
				eventBus.emit(e.shiftKey ? 'file:save-as' : 'file:save', {});
			} else if (key === 'o') {
				e.preventDefault();
				eventBus.emit('file:open', {});
			} else if (key === 'n') {
				e.preventDefault();
				eventBus.emit('file:new', {});
			} else if (key === 'f') {
				e.preventDefault();
				eventBus.emit('find:open', { showReplace: false });
			} else if (key === 'h') {
				e.preventDefault();
				eventBus.emit('find:open', { showReplace: true });
			}
		};
		window.addEventListener('keydown', this.keydownHandler);

		eventBus.addListener('editor:selection-change', (state) => {
			this.syncActiveState(state);
		});

		eventBus.addListener('editor:ready', ({ wordCount }) => {
			this.updateWordCount(wordCount);
		});

		eventBus.addListener('editor:content-change', ({ wordCount }) => {
			this.updateWordCount(wordCount);
		});

		eventBus.addListener('file:state-change', (state) => {
			this.updateFileBadge(state);
		});
	}

	private syncActiveState(state: EditorSelectionState): void {
		for (const btn of this.commandButtons) {
			const cmd = btn.dataset.cmd;
			if (!cmd) continue;

			let isActive = false;
			if (cmd === 'heading') {
				const level = btn.dataset.level;
				isActive = state.activeNodes.includes(`heading:${level}`);
			} else {
				isActive =
					state.activeMarks.includes(cmd) || state.activeNodes.includes(cmd);
			}
			btn.classList.toggle('active', isActive);
		}

		if (this.tableToolsEl) {
			this.tableToolsEl.classList.toggle('hidden', !state.inTable);
		}
		if (this.exportCodeBtnEl) {
			this.exportCodeBtnEl.classList.toggle('in-code', state.inCodeBlock);
		}
	}

	private async handleInsertImageFromUrl(): Promise<void> {
		const url = await showTextInputDialog({
			title: 'Insert Image from URL',
			message: 'Paste a direct image URL (https://...):',
			placeholder: 'https://example.com/image.png',
			confirmLabel: 'Fetch & Insert',
		});
		if (!url) return;

		eventBus.emit('toast:show', {
			message: 'Fetching image from URL...',
			type: 'info',
		});

		try {
			const res = await fetch('/api/fetch-image', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ url }),
			});
			const data = (await res.json()) as { dataUrl?: string; error?: string };
			if (res.ok && data.dataUrl) {
				eventBus.emit('editor:command', {
					command: 'insertImage',
					payload: { src: data.dataUrl, alt: url },
				});
				return;
			}
			eventBus.emit('editor:command', {
				command: 'insertImage',
				payload: { src: url, alt: url },
			});
			eventBus.emit('toast:show', {
				message: `Could not inline image (${data.error ?? 'blocked'}); linked URL directly`,
				type: 'info',
			});
		} catch {
			eventBus.emit('editor:command', {
				command: 'insertImage',
				payload: { src: url, alt: url },
			});
		}
	}

	private applySavedTheme(btn: HTMLButtonElement | null): void {
		let isDark = false;
		try {
			isDark = localStorage.getItem(THEME_STORAGE_KEY) === 'dark';
		} catch {
			isDark = false;
		}
		document.body.classList.toggle('theme-dark', isDark);
		this.syncThemeButton(btn, isDark);
	}

	private syncThemeButton(btn: HTMLButtonElement | null, isDark: boolean): void {
		if (!btn) return;
		btn.classList.toggle('active', isDark);
		btn.textContent = isDark ? '☀' : '◑';
		btn.title = isDark ? 'Switch to Light theme' : 'Invert colors (Light / Dark)';
	}

	private syncGhostButton(): void {
		if (!this.ghostToggleBtnEl) return;
		const { ghostEnabled } = getAISettings();
		this.ghostToggleBtnEl.textContent = ghostEnabled ? '✦ Ghost On' : '✦ Ghost';
		this.ghostToggleBtnEl.classList.toggle('active', ghostEnabled);
	}

	private updateWordCount(count: number): void {
		if (this.wordCountEl) {
			this.wordCountEl.textContent = `${count} ${count === 1 ? 'word' : 'words'}`;
		}
	}

	private updateFileBadge({ fileName, dirty, folderName }: FileStatePayload): void {
		const display = dirty ? `• ${fileName}` : fileName;
		if (this.fileNameBadgeEl) {
			this.fileNameBadgeEl.textContent = folderName
				? `${folderName}/${display}`
				: display;
			this.fileNameBadgeEl.classList.toggle('dirty', dirty);
		}
		document.title = `${display} — Comma`;
	}

	protected onUnmount(): void {
		if (this.keydownHandler) {
			window.removeEventListener('keydown', this.keydownHandler);
			this.keydownHandler = null;
		}
	}
}

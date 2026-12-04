import { Component } from '../core/component';
import { eventBus } from '../core/eventBus';
import type { ToastMessage } from '../contracts/appEvents';

export class Toast extends Component {
	private messageEl: HTMLElement | null = null;
	private clearTimer: number | undefined;

	protected bindEvents(): void {
		this.messageEl = this.getElementById('toast-message');

		eventBus.addListener('toast:show', (payload) => {
			this.show(payload);
		});
	}

	private show({ message, type = 'info' }: ToastMessage): void {
		if (!this.messageEl) return;
		this.messageEl.textContent = message;
		this.messageEl.className = `comma-toast-msg ${type}`;

		if (this.clearTimer !== undefined) {
			window.clearTimeout(this.clearTimer);
		}
		this.clearTimer = window.setTimeout(() => {
			if (this.messageEl) {
				this.messageEl.textContent = 'Comma ready';
				this.messageEl.className = 'comma-toast-msg info';
			}
		}, 3000);
	}
}

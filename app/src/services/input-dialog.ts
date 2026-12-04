export interface TextInputDialogOptions {
	title: string;
	message?: string;
	placeholder?: string;
	initialValue?: string;
	confirmLabel?: string;
}

export function showTextInputDialog(
	options: TextInputDialogOptions
): Promise<string | null> {
	return new Promise((resolve) => {
		const backdrop = document.createElement('div');
		backdrop.className = 'comma-modal-backdrop';
		backdrop.setAttribute('role', 'dialog');
		backdrop.setAttribute('aria-modal', 'true');

		const dialog = document.createElement('div');
		dialog.className = 'comma-modal-dialog panel';

		const header = document.createElement('div');
		header.className = 'panel-header comma-modal-header';
		const titleEl = document.createElement('span');
		titleEl.className = 'panel-title-text';
		titleEl.textContent = options.title;
		header.appendChild(titleEl);

		const body = document.createElement('div');
		body.className = 'panel-content comma-modal-body comma-input-modal-body';

		if (options.message) {
			const msgEl = document.createElement('p');
			msgEl.textContent = options.message;
			body.appendChild(msgEl);
		}

		const input = document.createElement('input');
		input.type = 'text';
		input.className = 'comma-modal-input';
		input.placeholder = options.placeholder ?? '';
		input.value = options.initialValue ?? '';
		body.appendChild(input);

		const footer = document.createElement('div');
		footer.className = 'comma-modal-actions';

		const cancelBtn = document.createElement('button');
		cancelBtn.type = 'button';
		cancelBtn.textContent = 'Cancel';

		const okBtn = document.createElement('button');
		okBtn.type = 'button';
		okBtn.className = 'primary';
		okBtn.textContent = options.confirmLabel ?? 'OK';

		footer.append(cancelBtn, okBtn);
		dialog.append(header, body, footer);
		backdrop.appendChild(dialog);
		document.body.appendChild(backdrop);

		const finish = (value: string | null) => {
			window.removeEventListener('keydown', onKeyDown);
			backdrop.remove();
			resolve(value);
		};

		const submit = () => {
			const trimmed = input.value.trim();
			finish(trimmed || null);
		};

		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key === 'Escape') {
				e.preventDefault();
				finish(null);
			}
		};

		cancelBtn.addEventListener('click', () => finish(null));
		okBtn.addEventListener('click', submit);
		input.addEventListener('keydown', (e) => {
			if (e.key === 'Enter') {
				e.preventDefault();
				submit();
			}
		});
		backdrop.addEventListener('click', (e) => {
			if (e.target === backdrop) finish(null);
		});
		window.addEventListener('keydown', onKeyDown);

		input.focus();
		input.select();
	});
}

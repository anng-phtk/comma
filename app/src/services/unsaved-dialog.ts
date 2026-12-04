export type UnsavedDialogChoice = 'save' | 'save-as' | 'discard' | 'cancel';

export function showUnsavedChangesDialog(
	fileName: string
): Promise<UnsavedDialogChoice> {
	return new Promise((resolve) => {
		const backdrop = document.createElement('div');
		backdrop.className = 'comma-modal-backdrop';
		backdrop.setAttribute('role', 'dialog');
		backdrop.setAttribute('aria-modal', 'true');

		const dialog = document.createElement('div');
		dialog.className = 'comma-modal-dialog panel';

		const header = document.createElement('div');
		header.className = 'panel-header comma-modal-header';
		const title = document.createElement('span');
		title.className = 'panel-title-text';
		title.textContent = 'Unsaved Changes';
		header.appendChild(title);

		const body = document.createElement('div');
		body.className = 'panel-content comma-modal-body';
		const msg = document.createElement('p');
		msg.textContent = `"${fileName}" has unsaved changes. Save before starting a new file?`;
		body.appendChild(msg);

		const footer = document.createElement('div');
		footer.className = 'comma-modal-actions';

		const makeButton = (
			label: string,
			choice: UnsavedDialogChoice,
			cls?: string
		): HTMLButtonElement => {
			const btn = document.createElement('button');
			btn.type = 'button';
			btn.textContent = label;
			if (cls) btn.className = cls;
			btn.addEventListener('click', () => finish(choice));
			return btn;
		};

		const saveBtn = makeButton('Save', 'save', 'primary');
		const saveAsBtn = makeButton('Save As', 'save-as');
		const discardBtn = makeButton('Discard without saving', 'discard', 'danger');
		const cancelBtn = makeButton('Cancel', 'cancel');

		footer.append(saveBtn, saveAsBtn, discardBtn, cancelBtn);
		dialog.append(header, body, footer);
		backdrop.appendChild(dialog);
		document.body.appendChild(backdrop);

		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key === 'Escape') {
				e.preventDefault();
				finish('cancel');
			}
		};

		const finish = (choice: UnsavedDialogChoice) => {
			window.removeEventListener('keydown', onKeyDown);
			backdrop.remove();
			resolve(choice);
		};

		backdrop.addEventListener('click', (e) => {
			if (e.target === backdrop) {
				finish('cancel');
			}
		});
		window.addEventListener('keydown', onKeyDown);
		saveBtn.focus();
	});
}

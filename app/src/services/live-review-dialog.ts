import { eventBus } from '../core/eventBus';
import type { ReviewThread } from '../contracts/metadata-contracts';
import { liveReviewClient } from './live-review-client';

function formatExpiry(expiresAt: number | null): string {
	if (expiresAt === null) return 'Until session ends';
	const diffMs = expiresAt - Date.now();
	if (diffMs <= 0) return 'Expired';
	const mins = Math.ceil(diffMs / 60_000);
	if (mins < 60) return `Expires in ${mins}m`;
	const hrs = Math.floor(mins / 60);
	const rem = mins % 60;
	return rem > 0 ? `Expires in ${hrs}h ${rem}m` : `Expires in ${hrs}h`;
}

export interface LiveReviewDialogContext {
	docTitle: string;
	docHtml: string;
	reviews: ReviewThread[];
}

export function showLiveReviewDialog(context: LiveReviewDialogContext): void {
	const backdrop = document.createElement('div');
	backdrop.className = 'comma-modal-backdrop';
	backdrop.setAttribute('role', 'dialog');
	backdrop.setAttribute('aria-modal', 'true');

	const dialog = document.createElement('div');
	dialog.className = 'comma-modal-dialog comma-live-modal panel';

	const header = document.createElement('div');
	header.className = 'panel-header comma-modal-header';
	const titleEl = document.createElement('span');
	titleEl.className = 'panel-title-text';
	titleEl.textContent = 'Live Review & Expiring PIN Invites';
	header.appendChild(titleEl);

	const body = document.createElement('div');
	body.className = 'panel-content comma-modal-body comma-live-modal-body';

	const footer = document.createElement('div');
	footer.className = 'comma-modal-actions';

	dialog.append(header, body, footer);
	backdrop.appendChild(dialog);
	document.body.appendChild(backdrop);

	let unsubscribe: (() => void) | null = null;
	const close = () => {
		window.removeEventListener('keydown', onKeyDown);
		unsubscribe?.();
		backdrop.remove();
	};

	const onKeyDown = (e: KeyboardEvent) => {
		if (e.key === 'Escape') {
			e.preventDefault();
			close();
		}
	};
	window.addEventListener('keydown', onKeyDown);
	backdrop.addEventListener('click', (e) => {
		if (e.target === backdrop) close();
	});

	const render = () => {
		const state = liveReviewClient.getState();
		body.innerHTML = '';
		footer.innerHTML = '';

		if (!state.active) {
			const intro = document.createElement('p');
			intro.className = 'comma-live-intro';
			intro.textContent =
				'Share a read-only live view of this document. Invitees join with an expiring 6-digit PIN—you remain the sole author and accept or reject any suggested changes.';

			const checkRow = document.createElement('label');
			checkRow.className = 'comma-check-row';
			const approvalCheckbox = document.createElement('input');
			approvalCheckbox.type = 'checkbox';
			approvalCheckbox.checked = false;
			const checkText = document.createElement('span');
			checkText.textContent =
				'Require my manual approval after a reviewer enters a valid PIN';
			checkRow.append(approvalCheckbox, checkText);

			const errorEl = document.createElement('p');
			errorEl.className = 'comma-error-text';

			body.append(intro, checkRow, errorEl);

			const cancelBtn = document.createElement('button');
			cancelBtn.type = 'button';
			cancelBtn.textContent = 'Close';
			cancelBtn.addEventListener('click', close);

			const startBtn = document.createElement('button');
			startBtn.type = 'button';
			startBtn.className = 'primary';
			startBtn.textContent = 'Start Live Review Session';
			startBtn.addEventListener('click', () => {
				startBtn.disabled = true;
				startBtn.textContent = 'Starting...';
				errorEl.textContent = '';
				void liveReviewClient
					.startSession({
						docTitle: context.docTitle,
						docHtml: context.docHtml,
						reviews: context.reviews,
						requireApproval: approvalCheckbox.checked,
					})
					.then(() => {
						eventBus.emit('toast:show', {
							message: 'Live Review session started — generate a PIN to invite reviewers',
							type: 'success',
						});
						render();
					})
					.catch((err) => {
						startBtn.disabled = false;
						startBtn.textContent = 'Start Live Review Session';
						errorEl.textContent =
							err instanceof Error ? err.message : 'Failed to start session';
					});
			});

			footer.append(cancelBtn, startBtn);
			return;
		}

		// Active session view
		const shareUrl = liveReviewClient.getShareUrl();
		const localUrl = liveReviewClient.getLocalUrl();

		const urlCard = document.createElement('div');
		urlCard.className = 'comma-live-section';
		const urlLabel = document.createElement('div');
		urlLabel.className = 'comma-subhead';
		urlLabel.textContent = 'Reviewer Link (Zero-Install Browser View)';

		const urlRow = document.createElement('div');
		urlRow.className = 'comma-live-url-row';
		const urlInput = document.createElement('input');
		urlInput.type = 'text';
		urlInput.readOnly = true;
		urlInput.value = shareUrl;

		const copyUrlBtn = document.createElement('button');
		copyUrlBtn.type = 'button';
		copyUrlBtn.textContent = 'Copy URL';
		copyUrlBtn.addEventListener('click', () => {
			void navigator.clipboard.writeText(urlInput.value);
			eventBus.emit('toast:show', {
				message: 'Copied Live Review URL',
				type: 'info',
			});
		});
		urlRow.append(urlInput, copyUrlBtn);
		urlCard.append(urlLabel, urlRow);

		if (localUrl !== shareUrl) {
			const localHint = document.createElement('div');
			localHint.className = 'comma-live-hint';
			localHint.textContent = `Same-machine URL: ${localUrl}`;
			urlCard.appendChild(localHint);
		}

		// Generate PIN Invite form
		const inviteCard = document.createElement('div');
		inviteCard.className = 'comma-live-section';
		const invLabel = document.createElement('div');
		invLabel.className = 'comma-subhead';
		invLabel.textContent = 'Issue Expiring PIN for an Identity';

		const invRow = document.createElement('div');
		invRow.className = 'comma-live-invite-form';

		const identityInput = document.createElement('input');
		identityInput.type = 'text';
		identityInput.placeholder = 'Invitee name or email (e.g. Sarah)';

		const ttlSelect = document.createElement('select');
		for (const opt of [
			{ label: '15 min', value: '15' },
			{ label: '1 hour', value: '60' },
			{ label: '4 hours', value: '240' },
			{ label: 'Until ended', value: '0' },
		]) {
			const el = document.createElement('option');
			el.value = opt.value;
			el.textContent = opt.label;
			if (opt.value === '60') el.selected = true;
			ttlSelect.appendChild(el);
		}

		const genBtn = document.createElement('button');
		genBtn.type = 'button';
		genBtn.className = 'primary';
		genBtn.textContent = 'Generate PIN';
		genBtn.addEventListener('click', () => {
			genBtn.disabled = true;
			void liveReviewClient
				.createInvite(identityInput.value.trim(), Number(ttlSelect.value))
				.then((invite) => {
					identityInput.value = '';
					eventBus.emit('toast:show', {
						message: `Issued PIN ${invite.pin} for ${invite.identity}`,
						type: 'success',
					});
				})
				.finally(() => {
					genBtn.disabled = false;
				});
		});

		invRow.append(identityInput, ttlSelect, genBtn);
		inviteCard.append(invLabel, invRow);

		// Invites list
		const activeInvites = state.invites.filter((i) => !i.revoked);
		if (activeInvites.length > 0) {
			const invList = document.createElement('div');
			invList.className = 'comma-live-list';
			for (const inv of activeInvites) {
				const row = document.createElement('div');
				row.className = 'comma-live-item';

				const info = document.createElement('div');
				info.className = 'comma-live-item-info';
				const who = document.createElement('strong');
				who.textContent = inv.identity;
				const pinBadge = document.createElement('span');
				pinBadge.className = 'comma-pin-badge';
				pinBadge.textContent = inv.pin;
				const exp = document.createElement('span');
				exp.className = 'comma-live-hint';
				exp.textContent = formatExpiry(inv.expiresAt);
				info.append(who, pinBadge, exp);

				const btns = document.createElement('div');
				btns.className = 'comma-live-item-btns';

				const copyInviteBtn = document.createElement('button');
				copyInviteBtn.type = 'button';
				copyInviteBtn.textContent = 'Copy Invite';
				copyInviteBtn.addEventListener('click', () => {
					const text =
						`Comma Live Review: ${context.docTitle}\n` +
						`Link: ${shareUrl}\n` +
						`PIN (${inv.identity}): ${inv.pin} (${formatExpiry(inv.expiresAt)})`;
					void navigator.clipboard.writeText(text);
					eventBus.emit('toast:show', {
						message: `Copied invite + PIN for ${inv.identity}`,
						type: 'success',
					});
				});

				const revokeBtn = document.createElement('button');
				revokeBtn.type = 'button';
				revokeBtn.className = 'danger';
				revokeBtn.textContent = 'Revoke';
				revokeBtn.addEventListener('click', () => {
					void liveReviewClient.revokeInvite(inv.pinId);
				});

				btns.append(copyInviteBtn, revokeBtn);
				row.append(info, btns);
				invList.appendChild(row);
			}
			inviteCard.appendChild(invList);
		}

		// Connected & Pending Reviewers
		const revCard = document.createElement('div');
		revCard.className = 'comma-live-section';
		const revLabel = document.createElement('div');
		revLabel.className = 'comma-subhead';
		revLabel.textContent = `Reviewers (${state.reviewers.length})`;
		revCard.appendChild(revLabel);

		if (state.reviewers.length === 0) {
			const empty = document.createElement('div');
			empty.className = 'comma-live-hint';
			empty.textContent = 'No reviewers connected yet.';
			revCard.appendChild(empty);
		} else {
			const revList = document.createElement('div');
			revList.className = 'comma-live-list';
			for (const rev of state.reviewers) {
				const row = document.createElement('div');
				row.className = 'comma-live-item';

				const info = document.createElement('div');
				info.className = 'comma-live-item-info';
				const nameEl = document.createElement('strong');
				nameEl.textContent = rev.name;
				const statusEl = document.createElement('span');
				statusEl.className = 'comma-live-hint';
				statusEl.textContent =
					rev.status === 'pending' ? 'Waiting approval' : 'Connected (Read-Only)';
				info.append(nameEl, statusEl);

				const btns = document.createElement('div');
				btns.className = 'comma-live-item-btns';

				if (rev.status === 'pending') {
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
				} else {
					const kickBtn = document.createElement('button');
					kickBtn.type = 'button';
					kickBtn.className = 'danger';
					kickBtn.textContent = 'Kick';
					kickBtn.addEventListener('click', () => {
						void liveReviewClient.decideReviewer(rev.reviewerId, 'kick');
					});
					btns.appendChild(kickBtn);
				}

				row.append(info, btns);
				revList.appendChild(row);
			}
			revCard.appendChild(revList);
		}

		body.append(urlCard, inviteCard, revCard);

		if (state.chat.length > 0 && state.sessionId) {
			const saveChatBtn = document.createElement('button');
			saveChatBtn.type = 'button';
			saveChatBtn.textContent = `Save Chat (${state.chat.length}) to Metadata`;
			saveChatBtn.addEventListener('click', () => {
				if (!state.sessionId) return;
				eventBus.emit('live-review:save-transcript', {
					sessionId: state.sessionId,
					messages: state.chat,
				});
			});
			footer.appendChild(saveChatBtn);
		}

		const endBtn = document.createElement('button');
		endBtn.type = 'button';
		endBtn.className = 'danger';
		endBtn.textContent = 'End Session';
		endBtn.addEventListener('click', () => {
			void liveReviewClient.endSession().then(() => {
				eventBus.emit('toast:show', {
					message: 'Live Review session ended',
					type: 'info',
				});
				close();
			});
		});

		const doneBtn = document.createElement('button');
		doneBtn.type = 'button';
		doneBtn.textContent = 'Close';
		doneBtn.addEventListener('click', close);

		footer.append(endBtn, doneBtn);
	};

	unsubscribe = eventBus.addListener('live-review:state', render);
	render();
}

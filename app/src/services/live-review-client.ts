import { eventBus } from '../core/eventBus';
import type {
	LiveChatMessageInfo,
	LiveReviewerInfo,
	LiveReviewClientState,
	LiveReviewInviteInfo,
} from '../contracts/appEvents';
import type { ReviewThread } from '../contracts/metadata-contracts';

class LiveReviewClient {
	private state: LiveReviewClientState = {
		active: false,
		sessionId: null,
		requireApproval: false,
		lanIp: null,
		invites: [],
		reviewers: [],
		chat: [],
	};
	private authorToken: string | null = null;
	private serverPort: number | null = null;
	private ws: WebSocket | null = null;
	private syncTimer: number | undefined;

	getState(): LiveReviewClientState {
		return {
			...this.state,
			invites: [...this.state.invites],
			reviewers: [...this.state.reviewers],
			chat: [...this.state.chat],
		};
	}

	getShareUrl(): string {
		if (!this.state.sessionId) return '';
		const origin = window.location.origin;
		if (
			(window.location.hostname === '127.0.0.1' ||
				window.location.hostname === 'localhost') &&
			this.state.lanIp
		) {
			const port = window.location.port || (this.serverPort ? String(this.serverPort) : '3001');
			return `${window.location.protocol}//${this.state.lanIp}:${port}/review/${this.state.sessionId}`;
		}
		return `${origin}/review/${this.state.sessionId}`;
	}

	getLocalUrl(): string {
		if (!this.state.sessionId) return '';
		return `${window.location.origin}/review/${this.state.sessionId}`;
	}

	private emitState(): void {
		eventBus.emit('live-review:state', this.getState());
	}

	async startSession(input: {
		docTitle: string;
		docHtml: string;
		reviews: ReviewThread[];
		requireApproval: boolean;
	}): Promise<LiveReviewClientState> {
		if (this.state.active && this.state.sessionId) {
			return this.getState();
		}

		const res = await fetch('/api/live-review/sessions', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(input),
		});
		if (!res.ok) {
			throw new Error(`Failed to start live review (${res.status})`);
		}

		const data = (await res.json()) as {
			sessionId: string;
			authorToken: string;
			requireApproval: boolean;
			lanIp: string | null;
			port: number | null;
		};

		this.authorToken = data.authorToken;
		this.serverPort = data.port;
		this.state = {
			active: true,
			sessionId: data.sessionId,
			requireApproval: data.requireApproval,
			lanIp: data.lanIp,
			invites: [],
			reviewers: [],
			chat: [],
		};
		this.connectSocket();
		this.emitState();
		return this.getState();
	}

	private connectSocket(): void {
		if (!this.state.sessionId || !this.authorToken) return;
		if (this.ws) {
			try {
				this.ws.close();
			} catch {
				// ignore
			}
		}

		const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
		const wsUrl =
			`${proto}//${window.location.host}/ws/live-review` +
			`?sessionId=${encodeURIComponent(this.state.sessionId)}` +
			`&role=author&token=${encodeURIComponent(this.authorToken)}`;

		const ws = new WebSocket(wsUrl);
		this.ws = ws;

		ws.onmessage = (event) => {
			let msg: {
				type?: string;
				state?: {
					sessionId: string;
					requireApproval: boolean;
					lanIp: string | null;
					invites: LiveReviewInviteInfo[];
					reviewers: LiveReviewerInfo[];
					chat: LiveChatMessageInfo[];
				};
				message?: LiveChatMessageInfo;
				reviewer?: LiveReviewerInfo;
				author?: string;
				quote?: string;
				body?: string;
				suggestedText?: string;
				threadId?: string;
			};
			try {
				msg = JSON.parse(String(event.data));
			} catch {
				return;
			}

			if (msg.type === 'session:state' && msg.state) {
				this.state = {
					active: true,
					sessionId: msg.state.sessionId,
					requireApproval: msg.state.requireApproval,
					lanIp: msg.state.lanIp,
					invites: msg.state.invites,
					reviewers: msg.state.reviewers,
					chat: msg.state.chat,
				};
				this.emitState();
			} else if (msg.type === 'chat:message' && msg.message) {
				this.state = {
					...this.state,
					chat: [...this.state.chat, msg.message],
				};
				eventBus.emit('live-review:chat-message', msg.message);
				this.emitState();
			} else if (msg.type === 'reviewer:knock' && msg.reviewer) {
				eventBus.emit('toast:show', {
					message: `${msg.reviewer.name} is waiting to join Live Review`,
					type: 'info',
				});
			} else if (msg.type === 'review:incoming-comment' && msg.quote) {
				eventBus.emit('live-review:incoming-comment', {
					author: msg.author || 'Reviewer',
					quote: msg.quote,
					body: msg.body || '',
					suggestedText: msg.suggestedText,
				});
			} else if (msg.type === 'review:incoming-reply' && msg.threadId && msg.body) {
				eventBus.emit('live-review:incoming-reply', {
					author: msg.author || 'Reviewer',
					threadId: msg.threadId,
					body: msg.body,
				});
			} else if (msg.type === 'session:ended') {
				this.resetLocalState();
			}
		};

		ws.onclose = () => {
			if (this.ws === ws) {
				this.ws = null;
			}
		};
	}

	async createInvite(
		identity: string,
		ttlMinutes: number
	): Promise<LiveReviewInviteInfo> {
		if (!this.state.sessionId || !this.authorToken) {
			throw new Error('Start a Live Review session first');
		}
		const res = await fetch(
			`/api/live-review/sessions/${encodeURIComponent(this.state.sessionId)}/invites`,
			{
				method: 'POST',
				headers: {
					'Content-Type': 'application/json',
					'x-author-token': this.authorToken,
				},
				body: JSON.stringify({ identity, ttlMinutes }),
			}
		);
		if (!res.ok) {
			throw new Error(`Could not create PIN invite (${res.status})`);
		}
		const data = (await res.json()) as { invite: LiveReviewInviteInfo };
		return data.invite;
	}

	async revokeInvite(pinId: string): Promise<void> {
		if (!this.state.sessionId || !this.authorToken) return;
		await fetch(
			`/api/live-review/sessions/${encodeURIComponent(this.state.sessionId)}/invites/${encodeURIComponent(pinId)}`,
			{
				method: 'DELETE',
				headers: { 'x-author-token': this.authorToken },
			}
		);
	}

	async decideReviewer(
		reviewerId: string,
		decision: 'approve' | 'kick'
	): Promise<void> {
		if (!this.state.sessionId || !this.authorToken) return;
		await fetch(
			`/api/live-review/sessions/${encodeURIComponent(this.state.sessionId)}/reviewers/${encodeURIComponent(reviewerId)}/decision`,
			{
				method: 'POST',
				headers: {
					'Content-Type': 'application/json',
					'x-author-token': this.authorToken,
				},
				body: JSON.stringify({ decision }),
			}
		);
	}

	syncDocument(docTitle: string, docHtml: string, reviews: ReviewThread[]): void {
		if (!this.state.active || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
			return;
		}
		if (this.syncTimer !== undefined) {
			window.clearTimeout(this.syncTimer);
		}
		this.syncTimer = window.setTimeout(() => {
			this.syncTimer = undefined;
			if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
			this.ws.send(
				JSON.stringify({
					type: 'doc:sync',
					docTitle,
					docHtml,
					reviews,
				})
			);
		}, 200);
	}

	sendChat(body: string, sender = 'Author'): void {
		if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
		const clean = body.trim();
		if (!clean) return;
		this.ws.send(
			JSON.stringify({
				type: 'chat:send',
				body: clean,
				sender,
			})
		);
	}

	async endSession(): Promise<void> {
		const sessionId = this.state.sessionId;
		const token = this.authorToken;
		this.resetLocalState();
		if (sessionId && token) {
			try {
				await fetch(`/api/live-review/sessions/${encodeURIComponent(sessionId)}`, {
					method: 'DELETE',
					headers: { 'x-author-token': token },
				});
			} catch {
				// ignore network failures during teardown
			}
		}
	}

	private resetLocalState(): void {
		if (this.syncTimer !== undefined) {
			window.clearTimeout(this.syncTimer);
			this.syncTimer = undefined;
		}
		if (this.ws) {
			try {
				this.ws.close();
			} catch {
				// ignore
			}
			this.ws = null;
		}
		this.authorToken = null;
		this.serverPort = null;
		this.state = {
			active: false,
			sessionId: null,
			requireApproval: false,
			lanIp: null,
			invites: [],
			reviewers: [],
			chat: [],
		};
		this.emitState();
	}
}

export const liveReviewClient = new LiveReviewClient();

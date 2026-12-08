import crypto from 'node:crypto';
import type http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import type { Express, Request, Response } from 'express';
import { WebSocket, WebSocketServer, type RawData } from 'ws';

export interface LiveReviewThreadReplySummary {
	id: string;
	author: string;
	body: string;
	createdAt: string;
}

export interface LiveReviewThreadSummary {
	id: string;
	quote: string;
	author: string;
	body: string;
	suggestedText?: string;
	suggestionStatus?: 'pending' | 'accepted' | 'rejected';
	isAi?: boolean;
	isResolved?: boolean;
	isTodo?: boolean;
	todoDone?: boolean;
	todoOwner?: string;
	todoEta?: string;
	replies?: LiveReviewThreadReplySummary[];
}

export interface LiveChatMessage {
	id: string;
	sender: string;
	role: 'author' | 'reviewer';
	body: string;
	createdAt: string;
}

interface InviteRecord {
	pinId: string;
	pinDigits: string;
	pinDisplay: string;
	identity: string;
	expiresAt: number | null;
	revoked: boolean;
	createdAt: string;
}

interface ReviewerRecord {
	reviewerId: string;
	name: string;
	identity: string;
	pinId: string;
	status: 'pending' | 'approved' | 'kicked';
	joinedAt: string;
	ws: WebSocket | null;
}

interface LiveReviewSession {
	sessionId: string;
	authorToken: string;
	docTitle: string;
	docHtml: string;
	reviews: LiveReviewThreadSummary[];
	requireApproval: boolean;
	invites: Map<string, InviteRecord>;
	reviewers: Map<string, ReviewerRecord>;
	chat: LiveChatMessage[];
	authorSockets: Set<WebSocket>;
	failedAttempts: number;
	failedWindowStart: number;
	createdAt: string;
}

const sessions = new Map<string, LiveReviewSession>();

function getLanIpv4(): string | null {
	const nets = os.networkInterfaces();
	for (const ifaceList of Object.values(nets)) {
		if (!ifaceList) continue;
		for (const net of ifaceList) {
			const family = net.family;
			if ((family === 'IPv4' || (family as unknown) === 4) && !net.internal) {
				return net.address;
			}
		}
	}
	return null;
}

function makeId(prefix: string): string {
	return `${prefix}-${crypto.randomBytes(4).toString('hex')}`;
}

function sendJson(ws: WebSocket | null, payload: unknown): void {
	if (!ws || ws.readyState !== WebSocket.OPEN) return;
	ws.send(JSON.stringify(payload));
}

function serializeSessionState(session: LiveReviewSession) {
	return {
		sessionId: session.sessionId,
		docTitle: session.docTitle,
		requireApproval: session.requireApproval,
		lanIp: getLanIpv4(),
		invites: Array.from(session.invites.values()).map((inv) => ({
			pinId: inv.pinId,
			pin: inv.pinDisplay,
			identity: inv.identity,
			expiresAt: inv.expiresAt,
			revoked: inv.revoked,
			createdAt: inv.createdAt,
		})),
		reviewers: Array.from(session.reviewers.values())
			.filter((r) => r.status !== 'kicked')
			.map((r) => ({
				reviewerId: r.reviewerId,
				name: r.name,
				identity: r.identity,
				status: r.status,
				joinedAt: r.joinedAt,
			})),
		chat: session.chat,
	};
}

function broadcastToAuthors(session: LiveReviewSession, payload: unknown): void {
	for (const ws of session.authorSockets) {
		sendJson(ws, payload);
	}
}

function broadcastStateToAuthors(session: LiveReviewSession): void {
	broadcastToAuthors(session, {
		type: 'session:state',
		state: serializeSessionState(session),
	});
}

function broadcastToApprovedReviewers(
	session: LiveReviewSession,
	payload: unknown
): void {
	for (const rev of session.reviewers.values()) {
		if (rev.status === 'approved' && rev.ws) {
			sendJson(rev.ws, payload);
		}
	}
}

function readAuthorToken(req: Request): string {
	const headerToken = req.header('x-author-token');
	if (headerToken) return headerToken;
	const queryToken = req.query.token;
	if (typeof queryToken === 'string') return queryToken;
	const bodyToken = (req.body as { authorToken?: unknown } | undefined)?.authorToken;
	return typeof bodyToken === 'string' ? bodyToken : '';
}

function escapeHtml(text: string): string {
	return text
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;');
}

function renderReviewerPage(session: LiveReviewSession | null): string {
	if (!session) {
		return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>Comma Live Review — Session Not Found</title>
<style>
  body { font-family: 'Segoe UI', system-ui, sans-serif; background: #f8fafc; color: #1a1a1a; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; }
  .card { background: #fff; border: 1px solid #d0d7de; border-radius: 6px; padding: 28px 32px; max-width: 420px; text-align: center; box-shadow: 0 4px 18px rgba(0,0,0,0.06); }
  h1 { font-size: 18px; margin: 0 0 8px; }
  p { color: #57606a; font-size: 14px; margin: 0; }
</style>
</head>
<body>
  <div class="card">
    <h1>Live Review Session Ended</h1>
    <p>This Comma review link is invalid or has already been closed by the author.</p>
  </div>
</body>
</html>`;
	}

	const safeTitle = escapeHtml(session.docTitle || 'Comma Document');
	const safeSessionId = escapeHtml(session.sessionId);

	return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>Comma Live Review — ${safeTitle}</title>
<style>
  :root {
    --bg: #ffffff;
    --panel: #f6f8fa;
    --card: #ffffff;
    --border: #d0d7de;
    --text: #1a1a1a;
    --muted: #57606a;
    --accent: #0969da;
    --warn: #b58900;
    --highlight-bg: rgba(255, 224, 102, 0.45);
    --highlight-border: #d9a300;
    --code-bg: #f4f6f8;
    --danger: #cf222e;
    --success: #1a7f37;
  }
  body.theme-dark {
    --bg: #00212b;
    --panel: #002b36;
    --card: #073642;
    --border: #3c545b;
    --text: #eee8d5;
    --muted: #93a1a1;
    --accent: #2aa198;
    --warn: #b58900;
    --highlight-bg: rgba(181, 137, 0, 0.28);
    --highlight-border: #b58900;
    --code-bg: #001a21;
    --danger: #dc322f;
    --success: #859900;
  }
  * { box-sizing: border-box; }
  html, body { height: 100%; margin: 0; font-family: 'Segoe UI', system-ui, sans-serif; background: var(--bg); color: var(--text); }
  .hidden { display: none !important; }
  button { font: inherit; padding: 5px 10px; border: 1px solid var(--border); background: var(--card); color: var(--text); border-radius: 3px; cursor: pointer; font-size: 12px; }
  button.primary { background: var(--accent); border-color: var(--accent); color: #fff; font-weight: 600; }
  button:disabled { opacity: 0.6; cursor: not-allowed; }
  input, textarea { font: inherit; padding: 6px 8px; border: 1px solid var(--border); background: var(--bg); color: var(--text); border-radius: 3px; font-size: 13px; }
  .gate-wrap { min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 16px; background: var(--panel); }
  .gate-card { width: 100%; max-width: 400px; background: var(--card); border: 1px solid var(--border); border-radius: 6px; padding: 24px; box-shadow: 0 8px 28px rgba(0,0,0,0.08); display: flex; flex-direction: column; gap: 12px; }
  .gate-title { margin: 0; font-size: 17px; display: flex; align-items: center; gap: 8px; }
  .gate-sub { margin: 0; font-size: 13px; color: var(--muted); }
  .gate-field { display: flex; flex-direction: column; gap: 4px; font-size: 12px; font-weight: 600; }
  .gate-pin { font-family: Consolas, monospace; font-size: 18px; letter-spacing: 3px; text-align: center; }
  .gate-error { font-size: 12px; color: var(--danger); min-height: 16px; }
  .gate-pending { padding: 10px 12px; border: 1px solid var(--accent); border-radius: 4px; font-size: 13px; background: var(--panel); }

  .app-shell { display: flex; flex-direction: column; height: 100vh; }
  .topbar { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 8px 14px; background: var(--panel); border-bottom: 1px solid var(--border); }
  .brand { display: flex; align-items: center; gap: 8px; font-weight: 700; font-size: 13px; }
  .live-dot { width: 8px; height: 8px; border-radius: 50%; background: var(--success); display: inline-block; }
  .doc-chip { font-family: Consolas, monospace; font-size: 12px; padding: 2px 8px; border: 1px solid var(--border); border-radius: 3px; background: var(--card); }
  .topbar-right { display: flex; align-items: center; gap: 8px; font-size: 12px; color: var(--muted); }
  .workspace { flex: 1; display: grid; grid-template-columns: 1fr 340px; min-height: 0; }
  @media (max-width: 900px) {
    .workspace { grid-template-columns: 1fr; grid-template-rows: 1fr 320px; }
  }
  .doc-pane { overflow-y: auto; padding: 24px 36px 80px; background: var(--bg); border-right: 1px solid var(--border); }
  .doc-toolbar-hint { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 14px; padding: 6px 10px; background: var(--panel); border: 1px solid var(--border); border-radius: 4px; font-size: 12px; color: var(--muted); }
  .doc-content { max-width: 860px; line-height: 1.65; font-size: 14.5px; }
  .doc-content h1 { font-size: 1.65em; border-bottom: 1px solid var(--border); padding-bottom: 4px; }
  .doc-content h2 { font-size: 1.32em; }
  .doc-content h3 { font-size: 1.1em; color: var(--accent); }
  .doc-content pre { background: var(--code-bg); border: 1px solid var(--border); padding: 10px 12px; border-radius: 3px; overflow-x: auto; font-family: Consolas, monospace; font-size: 12.5px; }
  .doc-content code { background: var(--code-bg); padding: 1px 4px; border-radius: 2px; font-family: Consolas, monospace; font-size: 0.9em; }
  .doc-content pre code { background: none; padding: 0; }
  .doc-content blockquote { border-left: 3px solid var(--accent); margin: 8px 0; padding: 4px 12px; color: var(--muted); background: var(--panel); }
  .doc-content a { color: var(--accent); text-decoration: underline; }
  .doc-content table { border-collapse: collapse; width: 100%; margin: 12px 0; font-size: 13px; }
  .doc-content th, .doc-content td { border: 1px solid var(--border); padding: 5px 8px; text-align: left; }
  .doc-content th { background: var(--panel); font-weight: 600; }
  .doc-content img { max-width: 100%; height: auto; }
  .doc-content mark[data-comment-id] { background: var(--highlight-bg); border-bottom: 2px solid var(--highlight-border); padding: 0 2px; border-radius: 2px; color: inherit; }
  .readonly-widget { border: 1px solid var(--border); border-radius: 4px; margin: 12px 0; background: var(--card); overflow: hidden; }
  .readonly-widget-head { padding: 6px 10px; background: var(--panel); border-bottom: 1px solid var(--border); font-weight: 600; font-size: 12px; display: flex; justify-content: space-between; }
  .readonly-widget-body { padding: 8px 10px; overflow-x: auto; }
  .readonly-widget-body table { margin: 0; }

  .rail { display: flex; flex-direction: column; min-height: 0; background: var(--panel); }
  .rail-tabs { display: flex; border-bottom: 1px solid var(--border); background: var(--card); }
  .rail-tab { flex: 1; border: none; border-bottom: 2px solid transparent; border-radius: 0; padding: 8px 10px; font-weight: 600; background: transparent; color: var(--muted); }
  .rail-tab.active { color: var(--text); border-bottom-color: var(--accent); }
  .rail-pane { flex: 1; display: flex; flex-direction: column; min-height: 0; padding: 10px; gap: 10px; overflow-y: auto; }

  .suggest-box { background: var(--card); border: 1px solid var(--border); border-radius: 4px; padding: 10px; display: flex; flex-direction: column; gap: 6px; }
  .suggest-quote { font-size: 12px; font-style: italic; color: var(--muted); background: var(--panel); padding: 4px 6px; border-left: 2px solid var(--accent); }
  .thread-list { display: flex; flex-direction: column; gap: 8px; }
  .thread-card { background: var(--card); border: 1px solid var(--border); border-radius: 4px; padding: 8px 10px; display: flex; flex-direction: column; gap: 6px; font-size: 12.5px; }
  .thread-card.resolved { opacity: 0.7; }
  .thread-meta { display: flex; justify-content: space-between; font-size: 11px; color: var(--muted); }
  .thread-quote { font-style: italic; color: var(--muted); border-left: 2px solid var(--highlight-border); padding-left: 6px; font-size: 12px; }
  .thread-suggest { background: var(--panel); border: 1px dashed var(--accent); padding: 5px 7px; border-radius: 3px; font-size: 12px; }
  .reply-item { font-size: 12px; padding: 4px 6px; background: var(--panel); border-radius: 3px; }
  .reply-row { display: flex; gap: 4px; }
  .reply-row input { flex: 1; font-size: 12px; padding: 4px 6px; }

  .chat-messages { flex: 1; overflow-y: auto; display: flex; flex-direction: column; gap: 6px; padding-right: 2px; }
  .chat-msg { background: var(--card); border: 1px solid var(--border); border-radius: 4px; padding: 6px 8px; font-size: 12.5px; }
  .chat-msg.author { border-left: 3px solid var(--accent); }
  .chat-msg-head { display: flex; justify-content: space-between; font-size: 11px; color: var(--muted); margin-bottom: 2px; }
  .chat-msg-body { white-space: pre-wrap; word-break: break-word; }
  .chat-form { display: flex; gap: 6px; padding-top: 6px; border-top: 1px solid var(--border); }
  .chat-form input { flex: 1; }
  .status-banner { padding: 8px 12px; background: #fff3cd; color: #664d03; border-bottom: 1px solid #ffecb5; font-size: 12.5px; text-align: center; }
</style>
</head>
<body>
  <div id="gate-view" class="gate-wrap">
    <form id="pin-form" class="gate-card">
      <h1 class="gate-title"><span class="live-dot"></span> Comma Live Review</h1>
      <p class="gate-sub">Document: <strong>${safeTitle}</strong></p>
      <label class="gate-field">
        Your Name
        <input type="text" id="gate-name" placeholder="e.g. Sarah" maxlength="48" />
      </label>
      <label class="gate-field">
        6-Digit Expiring PIN
        <input type="text" id="gate-pin" class="gate-pin" placeholder="000-000" maxlength="12" autocomplete="off" required />
      </label>
      <div id="gate-error" class="gate-error"></div>
      <div id="gate-pending" class="gate-pending hidden">Waiting for the author to approve your join request...</div>
      <button type="submit" id="gate-submit" class="primary">Join Read-Only Review</button>
    </form>
  </div>

  <div id="review-view" class="app-shell hidden">
    <div id="status-banner" class="status-banner hidden"></div>
    <header class="topbar">
      <div class="brand">
        <span class="live-dot"></span>
        <span>COMMA LIVE REVIEW</span>
        <span id="doc-title-chip" class="doc-chip">${safeTitle}</span>
      </div>
      <div class="topbar-right">
        <span id="reviewer-name-label">Read-Only Reviewer</span>
        <button type="button" id="btn-invert-theme" title="Invert colors">◑ Invert</button>
      </div>
    </header>

    <div class="workspace">
      <main class="doc-pane">
        <div class="doc-toolbar-hint">
          <span>Read-only live view. Highlight any text to add a comment or suggested replacement.</span>
          <button type="button" id="btn-capture-selection">+ Comment / Suggest</button>
        </div>
        <article id="doc-content" class="doc-content"></article>
      </main>

      <aside class="rail">
        <div class="rail-tabs">
          <button type="button" id="tab-review" class="rail-tab active">Review (<span id="review-count">0</span>)</button>
          <button type="button" id="tab-chat" class="rail-tab">Live Chat (<span id="chat-count">0</span>)</button>
        </div>

        <section id="pane-review" class="rail-pane">
          <div id="suggest-composer" class="suggest-box hidden">
            <div style="display:flex;justify-content:space-between;align-items:center;">
              <strong style="font-size:12px;">New Comment / Suggestion</strong>
              <button type="button" id="btn-cancel-suggest">×</button>
            </div>
            <div id="suggest-quote" class="suggest-quote"></div>
            <textarea id="suggest-comment" rows="2" placeholder="Review note or question..."></textarea>
            <input type="text" id="suggest-replacement" placeholder="Optional suggested replacement text..." />
            <button type="button" id="btn-submit-suggest" class="primary">Send to Author</button>
          </div>
          <div id="thread-list" class="thread-list"></div>
        </section>

        <section id="pane-chat" class="rail-pane hidden">
          <div id="chat-messages" class="chat-messages"></div>
          <form id="chat-form" class="chat-form">
            <input type="text" id="chat-input" placeholder="Message author..." autocomplete="off" />
            <button type="submit" class="primary">Send</button>
          </form>
        </section>
      </aside>
    </div>
  </div>

<script>
(function() {
  const sessionId = ${JSON.stringify(safeSessionId)};
  const gateView = document.getElementById('gate-view');
  const reviewView = document.getElementById('review-view');
  const pinForm = document.getElementById('pin-form');
  const gateName = document.getElementById('gate-name');
  const gatePin = document.getElementById('gate-pin');
  const gateError = document.getElementById('gate-error');
  const gatePending = document.getElementById('gate-pending');
  const gateSubmit = document.getElementById('gate-submit');
  const docContent = document.getElementById('doc-content');
  const docTitleChip = document.getElementById('doc-title-chip');
  const reviewerNameLabel = document.getElementById('reviewer-name-label');
  const statusBanner = document.getElementById('status-banner');
  const tabReview = document.getElementById('tab-review');
  const tabChat = document.getElementById('tab-chat');
  const paneReview = document.getElementById('pane-review');
  const paneChat = document.getElementById('pane-chat');
  const reviewCountEl = document.getElementById('review-count');
  const chatCountEl = document.getElementById('chat-count');
  const threadListEl = document.getElementById('thread-list');
  const suggestComposer = document.getElementById('suggest-composer');
  const suggestQuoteEl = document.getElementById('suggest-quote');
  const suggestCommentInput = document.getElementById('suggest-comment');
  const suggestReplacementInput = document.getElementById('suggest-replacement');
  const chatMessagesEl = document.getElementById('chat-messages');
  const chatForm = document.getElementById('chat-form');
  const chatInput = document.getElementById('chat-input');

  let ws = null;
  let pendingQuote = '';
  let currentReviews = [];
  let chatHistory = [];
  let isClosed = false;

  const params = new URLSearchParams(window.location.search);
  if (params.get('pin')) gatePin.value = params.get('pin');
  if (params.get('name')) gateName.value = params.get('name');

  document.getElementById('btn-invert-theme').addEventListener('click', function() {
    document.body.classList.toggle('theme-dark');
  });

  function switchTab(tab) {
    const isReview = tab === 'review';
    tabReview.classList.toggle('active', isReview);
    tabChat.classList.toggle('active', !isReview);
    paneReview.classList.toggle('hidden', !isReview);
    paneChat.classList.toggle('hidden', isReview);
  }
  tabReview.addEventListener('click', function() { switchTab('review'); });
  tabChat.addEventListener('click', function() { switchTab('chat'); });

  function sanitizeHtml(rawHtml) {
    const parsed = new DOMParser().parseFromString(rawHtml || '<p></p>', 'text/html');
    parsed.querySelectorAll('script, style, iframe, object, embed, form').forEach(function(el) { el.remove(); });
    parsed.body.querySelectorAll('*').forEach(function(el) {
      Array.from(el.attributes).forEach(function(attr) {
        const n = attr.name.toLowerCase();
        if (n.startsWith('on')) el.removeAttribute(attr.name);
        if ((n === 'href' || n === 'src') && /^(javascript|vbscript):/i.test(attr.value.trim())) {
          el.removeAttribute(attr.name);
        }
      });
    });
    return parsed.body.innerHTML || '<p></p>';
  }

  function hydrateReadOnlyWidgets() {
    docContent.querySelectorAll('div[data-comma-widget="spreadsheet"]').forEach(function(el) {
      const title = el.getAttribute('data-widget-title') || 'Spreadsheet';
      let columns = [];
      let rows = [];
      try {
        const parsed = JSON.parse(el.getAttribute('data-widget-data') || '{}');
        columns = Array.isArray(parsed.columns) ? parsed.columns : [];
        rows = Array.isArray(parsed.data) ? parsed.data : [];
      } catch (e) {}
      const wrap = document.createElement('div');
      wrap.className = 'readonly-widget';
      const head = document.createElement('div');
      head.className = 'readonly-widget-head';
      head.textContent = 'Sheet: ' + title;
      const body = document.createElement('div');
      body.className = 'readonly-widget-body';
      const tbl = document.createElement('table');
      const colCount = Math.max(columns.length, rows.reduce(function(m, r) { return Math.max(m, r.length); }, 0), 1);
      const thead = document.createElement('thead');
      const trHead = document.createElement('tr');
      for (let i = 0; i < colCount; i++) {
        const th = document.createElement('th');
        th.textContent = (columns[i] && columns[i].title) || String.fromCharCode(65 + (i % 26));
        trHead.appendChild(th);
      }
      thead.appendChild(trHead);
      tbl.appendChild(thead);
      const tbody = document.createElement('tbody');
      rows.forEach(function(row) {
        const tr = document.createElement('tr');
        for (let i = 0; i < colCount; i++) {
          const td = document.createElement('td');
          td.textContent = row[i] == null ? '' : String(row[i]);
          tr.appendChild(td);
        }
        tbody.appendChild(tr);
      });
      tbl.appendChild(tbody);
      body.appendChild(tbl);
      wrap.append(head, body);
      el.replaceWith(wrap);
    });

    docContent.querySelectorAll('div[data-comma-widget="calendar"]').forEach(function(el) {
      const title = el.getAttribute('data-widget-title') || 'Calendar';
      let events = [];
      try {
        const parsed = JSON.parse(el.getAttribute('data-widget-data') || '{}');
        events = Array.isArray(parsed.events) ? parsed.events : [];
      } catch (e) {}
      const wrap = document.createElement('div');
      wrap.className = 'readonly-widget';
      const head = document.createElement('div');
      head.className = 'readonly-widget-head';
      head.textContent = 'Calendar: ' + title;
      const body = document.createElement('div');
      body.className = 'readonly-widget-body';
      if (events.length === 0) {
        body.textContent = 'No events scheduled.';
      } else {
        const ul = document.createElement('ul');
        ul.style.margin = '4px 0';
        events.forEach(function(ev) {
          const li = document.createElement('li');
          li.textContent = (ev.date || '') + ' — ' + (ev.title || '') + (ev.notes ? ' (' + ev.notes + ')' : '');
          ul.appendChild(li);
        });
        body.appendChild(ul);
      }
      wrap.append(head, body);
      el.replaceWith(wrap);
    });
  }

  function renderDocument(title, html) {
    docTitleChip.textContent = title || 'Comma Document';
    document.title = 'Comma Live Review — ' + (title || 'Document');
    docContent.innerHTML = sanitizeHtml(html);
    hydrateReadOnlyWidgets();
  }

  function renderThreads() {
    reviewCountEl.textContent = String(currentReviews.length);
    threadListEl.innerHTML = '';
    if (currentReviews.length === 0) {
      const p = document.createElement('p');
      p.style.color = 'var(--muted)';
      p.style.fontSize = '12px';
      p.textContent = 'No review comments yet. Highlight text in the document to add a comment or suggestion.';
      threadListEl.appendChild(p);
      return;
    }

    currentReviews.forEach(function(t) {
      const card = document.createElement('div');
      card.className = 'thread-card' + (t.isResolved ? ' resolved' : '');

      const meta = document.createElement('div');
      meta.className = 'thread-meta';
      const authorSpan = document.createElement('strong');
      authorSpan.textContent = t.author || 'Reviewer';
      const statusSpan = document.createElement('span');
      statusSpan.textContent = t.isResolved ? 'Resolved' : 'Open';
      meta.append(authorSpan, statusSpan);
      card.appendChild(meta);

      if (t.quote) {
        const q = document.createElement('div');
        q.className = 'thread-quote';
        q.textContent = '"' + t.quote + '"';
        card.appendChild(q);
      }

      if (t.body) {
        const b = document.createElement('div');
        b.textContent = t.body;
        card.appendChild(b);
      }

      if (t.suggestedText) {
        const sg = document.createElement('div');
        sg.className = 'thread-suggest';
        sg.textContent = 'Suggested (' + (t.suggestionStatus || 'pending') + '): ' + t.suggestedText;
        card.appendChild(sg);
      }

      if (Array.isArray(t.replies) && t.replies.length > 0) {
        t.replies.forEach(function(r) {
          const ri = document.createElement('div');
          ri.className = 'reply-item';
          const strong = document.createElement('strong');
          strong.textContent = r.author + ': ';
          ri.append(strong, document.createTextNode(r.body));
          card.appendChild(ri);
        });
      }

      if (!isClosed) {
        const row = document.createElement('div');
        row.className = 'reply-row';
        const inp = document.createElement('input');
        inp.type = 'text';
        inp.placeholder = 'Reply...';
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.textContent = 'Reply';
        function sendReply() {
          const text = inp.value.trim();
          if (!text || !ws) return;
          ws.send(JSON.stringify({ type: 'review:reply', threadId: t.id, body: text }));
          inp.value = '';
        }
        btn.addEventListener('click', sendReply);
        inp.addEventListener('keydown', function(e) {
          if (e.key === 'Enter') { e.preventDefault(); sendReply(); }
        });
        row.append(inp, btn);
        card.appendChild(row);
      }

      threadListEl.appendChild(card);
    });
  }

  function appendChatMessage(msg) {
    chatHistory.push(msg);
    chatCountEl.textContent = String(chatHistory.length);
    const box = document.createElement('div');
    box.className = 'chat-msg ' + (msg.role === 'author' ? 'author' : 'reviewer');
    const head = document.createElement('div');
    head.className = 'chat-msg-head';
    const sender = document.createElement('strong');
    sender.textContent = msg.sender + (msg.role === 'author' ? ' (Author)' : '');
    const time = document.createElement('span');
    time.textContent = new Date(msg.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    head.append(sender, time);
    const body = document.createElement('div');
    body.className = 'chat-msg-body';
    body.textContent = msg.body;
    box.append(head, body);
    chatMessagesEl.appendChild(box);
    chatMessagesEl.scrollTop = chatMessagesEl.scrollHeight;
  }

  function renderChatAll(messages) {
    chatHistory = [];
    chatMessagesEl.innerHTML = '';
    (messages || []).forEach(appendChatMessage);
    chatCountEl.textContent = String(chatHistory.length);
  }

  function captureDocSelection() {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) return '';
    const text = sel.toString().trim();
    if (!text) return '';
    if (!docContent.contains(sel.anchorNode)) return '';
    return text;
  }

  function openSuggestComposer(quote) {
    pendingQuote = quote;
    suggestQuoteEl.textContent = '"' + quote + '"';
    suggestComposer.classList.remove('hidden');
    switchTab('review');
    suggestCommentInput.focus();
  }

  docContent.addEventListener('mouseup', function() {
    const text = captureDocSelection();
    if (text) openSuggestComposer(text);
  });

  document.getElementById('btn-capture-selection').addEventListener('click', function() {
    const text = captureDocSelection() || pendingQuote;
    if (!text) {
      alert('Highlight any text inside the document first.');
      return;
    }
    openSuggestComposer(text);
  });

  document.getElementById('btn-cancel-suggest').addEventListener('click', function() {
    suggestComposer.classList.add('hidden');
    suggestCommentInput.value = '';
    suggestReplacementInput.value = '';
    pendingQuote = '';
  });

  document.getElementById('btn-submit-suggest').addEventListener('click', function() {
    if (!ws || !pendingQuote) return;
    const body = suggestCommentInput.value.trim();
    const suggestedText = suggestReplacementInput.value.trim();
    if (!body && !suggestedText) {
      alert('Enter a comment or a suggested replacement.');
      return;
    }
    ws.send(JSON.stringify({
      type: 'review:comment',
      quote: pendingQuote,
      body: body || ('Suggested change: "' + suggestedText + '"'),
      suggestedText: suggestedText || undefined
    }));
    suggestComposer.classList.add('hidden');
    suggestCommentInput.value = '';
    suggestReplacementInput.value = '';
    pendingQuote = '';
  });

  chatForm.addEventListener('submit', function(e) {
    e.preventDefault();
    const body = chatInput.value.trim();
    if (!body || !ws || isClosed) return;
    ws.send(JSON.stringify({ type: 'chat:send', body: body }));
    chatInput.value = '';
  });

  function showEnded(reason) {
    isClosed = true;
    statusBanner.textContent = reason || 'Live review session has ended.';
    statusBanner.classList.remove('hidden');
    chatInput.disabled = true;
  }

  pinForm.addEventListener('submit', function(e) {
    e.preventDefault();
    gateError.textContent = '';
    gatePending.classList.add('hidden');
    const pin = gatePin.value.trim();
    const name = gateName.value.trim();
    if (!pin) {
      gateError.textContent = 'Please enter your 6-digit PIN.';
      return;
    }

    gateSubmit.disabled = true;
    if (ws) {
      try { ws.close(); } catch (err) {}
    }

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = proto + '//' + window.location.host + '/ws/live-review?sessionId='
      + encodeURIComponent(sessionId)
      + '&role=reviewer&pin=' + encodeURIComponent(pin)
      + '&name=' + encodeURIComponent(name);

    ws = new WebSocket(wsUrl);
    ws.onmessage = function(ev) {
      let msg;
      try { msg = JSON.parse(ev.data); } catch (err) { return; }

      if (msg.type === 'auth:error') {
        gateSubmit.disabled = false;
        gatePending.classList.add('hidden');
        gateError.textContent = msg.message || 'Authentication failed.';
      } else if (msg.type === 'auth:pending') {
        gatePending.classList.remove('hidden');
      } else if (msg.type === 'auth:approved') {
        gateView.classList.add('hidden');
        reviewView.classList.remove('hidden');
        reviewerNameLabel.textContent = (msg.name || 'Reviewer') + ' (Read-Only)';
        renderDocument(msg.docTitle, msg.docHtml);
        currentReviews = Array.isArray(msg.reviews) ? msg.reviews : [];
        renderThreads();
        renderChatAll(msg.chat || []);
      } else if (msg.type === 'doc:sync') {
        renderDocument(msg.docTitle, msg.docHtml);
        currentReviews = Array.isArray(msg.reviews) ? msg.reviews : [];
        renderThreads();
      } else if (msg.type === 'chat:message' && msg.message) {
        appendChatMessage(msg.message);
      } else if (msg.type === 'session:kicked') {
        showEnded(msg.reason || 'You were removed from this review session.');
      } else if (msg.type === 'session:ended') {
        showEnded('The author ended this live review session.');
      }
    };
    ws.onclose = function() {
      gateSubmit.disabled = false;
      if (!reviewView.classList.contains('hidden') && !isClosed) {
        showEnded('Disconnected from live review session.');
      }
    };
  });
})();
</script>
</body>
</html>`;
}

export function attachLiveReview(expressApp: Express, httpServer: http.Server): void {
	expressApp.post('/api/live-review/sessions', (req: Request, res: Response) => {
		const { docTitle, docHtml, reviews, requireApproval } = (req.body ?? {}) as {
			docTitle?: string;
			docHtml?: string;
			reviews?: LiveReviewThreadSummary[];
			requireApproval?: boolean;
		};

		const sessionId = crypto.randomBytes(6).toString('hex');
		const authorToken = crypto.randomBytes(16).toString('hex');
		const session: LiveReviewSession = {
			sessionId,
			authorToken,
			docTitle: String(docTitle || 'untitled.comma'),
			docHtml: String(docHtml || '<p></p>'),
			reviews: Array.isArray(reviews) ? reviews : [],
			requireApproval: Boolean(requireApproval),
			invites: new Map(),
			reviewers: new Map(),
			chat: [],
			authorSockets: new Set(),
			failedAttempts: 0,
			failedWindowStart: Date.now(),
			createdAt: new Date().toISOString(),
		};

		sessions.set(sessionId, session);
		const addr = httpServer.address() as AddressInfo | null;
		res.json({
			sessionId,
			authorToken,
			requireApproval: session.requireApproval,
			lanIp: getLanIpv4(),
			port: addr?.port ?? null,
		});
	});

	expressApp.get('/api/live-review/sessions/:sessionId', (req: Request, res: Response) => {
		const sessionId = String(req.params.sessionId || '');
		const session = sessions.get(sessionId);
		if (!session) {
			res.status(404).json({ error: 'Session not found' });
			return;
		}
		if (readAuthorToken(req) !== session.authorToken) {
			res.status(403).json({ error: 'Invalid author token' });
			return;
		}
		res.json({ state: serializeSessionState(session) });
	});

	expressApp.post(
		'/api/live-review/sessions/:sessionId/invites',
		(req: Request, res: Response) => {
			const sessionId = String(req.params.sessionId || '');
			const session = sessions.get(sessionId);
			if (!session) {
				res.status(404).json({ error: 'Session not found' });
				return;
			}
			if (readAuthorToken(req) !== session.authorToken) {
				res.status(403).json({ error: 'Invalid author token' });
				return;
			}

			const { identity, ttlMinutes } = (req.body ?? {}) as {
				identity?: string;
				ttlMinutes?: number;
			};
			const cleanIdentity = String(identity || '').trim() || 'Guest Reviewer';
			const ttl = typeof ttlMinutes === 'number' && ttlMinutes >= 0 ? ttlMinutes : 60;
			const pinDigits = String(crypto.randomInt(100000, 1000000));
			const pinDisplay = `${pinDigits.slice(0, 3)}-${pinDigits.slice(3)}`;

			const invite: InviteRecord = {
				pinId: makeId('pin'),
				pinDigits,
				pinDisplay,
				identity: cleanIdentity,
				expiresAt: ttl === 0 ? null : Date.now() + ttl * 60_000,
				revoked: false,
				createdAt: new Date().toISOString(),
			};

			session.invites.set(invite.pinId, invite);
			broadcastStateToAuthors(session);

			res.json({
				invite: {
					pinId: invite.pinId,
					pin: invite.pinDisplay,
					identity: invite.identity,
					expiresAt: invite.expiresAt,
					revoked: invite.revoked,
					createdAt: invite.createdAt,
				},
			});
		}
	);

	expressApp.delete(
		'/api/live-review/sessions/:sessionId/invites/:pinId',
		(req: Request, res: Response) => {
			const sessionId = String(req.params.sessionId || '');
			const pinId = String(req.params.pinId || '');
			const session = sessions.get(sessionId);
			if (!session) {
				res.status(404).json({ error: 'Session not found' });
				return;
			}
			if (readAuthorToken(req) !== session.authorToken) {
				res.status(403).json({ error: 'Invalid author token' });
				return;
			}

			const invite = session.invites.get(pinId);
			if (invite) {
				invite.revoked = true;
				broadcastStateToAuthors(session);
			}
			res.json({ ok: true });
		}
	);

	expressApp.post(
		'/api/live-review/sessions/:sessionId/reviewers/:reviewerId/decision',
		(req: Request, res: Response) => {
			const sessionId = String(req.params.sessionId || '');
			const reviewerId = String(req.params.reviewerId || '');
			const session = sessions.get(sessionId);
			if (!session) {
				res.status(404).json({ error: 'Session not found' });
				return;
			}
			if (readAuthorToken(req) !== session.authorToken) {
				res.status(403).json({ error: 'Invalid author token' });
				return;
			}

			const { decision } = (req.body ?? {}) as { decision?: 'approve' | 'kick' };
			const reviewer = session.reviewers.get(reviewerId);
			if (!reviewer) {
				res.status(404).json({ error: 'Reviewer not found' });
				return;
			}

			if (decision === 'approve') {
				reviewer.status = 'approved';
				sendJson(reviewer.ws, {
					type: 'auth:approved',
					reviewerId: reviewer.reviewerId,
					name: reviewer.name,
					docTitle: session.docTitle,
					docHtml: session.docHtml,
					reviews: session.reviews,
					chat: session.chat,
				});
			} else {
				reviewer.status = 'kicked';
				sendJson(reviewer.ws, {
					type: 'session:kicked',
					reason: 'Removed by author',
				});
				reviewer.ws?.close();
				reviewer.ws = null;
			}

			broadcastStateToAuthors(session);
			res.json({ ok: true });
		}
	);

	expressApp.delete('/api/live-review/sessions/:sessionId', (req: Request, res: Response) => {
		const sessionId = String(req.params.sessionId || '');
		const session = sessions.get(sessionId);
		if (!session) {
			res.json({ ok: true });
			return;
		}
		if (readAuthorToken(req) !== session.authorToken) {
			res.status(403).json({ error: 'Invalid author token' });
			return;
		}

		for (const rev of session.reviewers.values()) {
			sendJson(rev.ws, { type: 'session:ended' });
			rev.ws?.close();
		}
		for (const ws of session.authorSockets) {
			sendJson(ws, { type: 'session:ended' });
			ws.close();
		}
		sessions.delete(sessionId);
		res.json({ ok: true });
	});

	expressApp.get('/review/:sessionId', (req: Request, res: Response) => {
		const sessionId = String(req.params.sessionId || '');
		const session = sessions.get(sessionId) ?? null;
		res.status(session ? 200 : 404).type('html').send(renderReviewerPage(session));
	});

	const wss = new WebSocketServer({ server: httpServer, path: '/ws/live-review' });

	wss.on('connection', (ws: WebSocket, req) => {
		const url = new URL(req.url || '/', 'http://127.0.0.1');
		const sessionId = url.searchParams.get('sessionId') || '';
		const role = url.searchParams.get('role') || '';
		const session = sessions.get(sessionId);

		if (!session) {
			sendJson(ws, { type: 'auth:error', message: 'Live review session not found or ended.' });
			ws.close();
			return;
		}

		if (role === 'author') {
			const token = url.searchParams.get('token') || '';
			if (token !== session.authorToken) {
				sendJson(ws, { type: 'auth:error', message: 'Invalid author token.' });
				ws.close();
				return;
			}

			session.authorSockets.add(ws);
			sendJson(ws, {
				type: 'session:state',
				state: serializeSessionState(session),
			});

			ws.on('message', (raw: RawData) => {
				let msg: {
					type?: string;
					docTitle?: string;
					docHtml?: string;
					reviews?: LiveReviewThreadSummary[];
					body?: string;
					sender?: string;
				};
				try {
					msg = JSON.parse(String(raw));
				} catch {
					return;
				}

				if (msg.type === 'doc:sync') {
					session.docTitle = String(msg.docTitle || session.docTitle);
					session.docHtml = String(msg.docHtml || '<p></p>');
					session.reviews = Array.isArray(msg.reviews) ? msg.reviews : session.reviews;
					broadcastToApprovedReviewers(session, {
						type: 'doc:sync',
						docTitle: session.docTitle,
						docHtml: session.docHtml,
						reviews: session.reviews,
					});
				} else if (msg.type === 'chat:send') {
					const text = String(msg.body || '').trim().slice(0, 2000);
					if (!text) return;
					const chatMsg: LiveChatMessage = {
						id: makeId('chat'),
						sender: String(msg.sender || 'Author').trim() || 'Author',
						role: 'author',
						body: text,
						createdAt: new Date().toISOString(),
					};
					session.chat.push(chatMsg);
					const payload = { type: 'chat:message', message: chatMsg };
					broadcastToAuthors(session, payload);
					broadcastToApprovedReviewers(session, payload);
				}
			});

			ws.on('close', () => {
				session.authorSockets.delete(ws);
			});
			return;
		}

		if (role === 'reviewer') {
			const now = Date.now();
			if (now - session.failedWindowStart > 10 * 60_000) {
				session.failedAttempts = 0;
				session.failedWindowStart = now;
			}
			if (session.failedAttempts >= 10) {
				sendJson(ws, {
					type: 'auth:error',
					message: 'Too many invalid PIN attempts. Please request a fresh invite.',
				});
				ws.close();
				return;
			}

			const pinDigits = (url.searchParams.get('pin') || '').replace(/\D/g, '');
			const providedName = (url.searchParams.get('name') || '').trim().slice(0, 48);

			const matched = Array.from(session.invites.values()).find(
				(inv) => inv.pinDigits === pinDigits
			);
			if (!matched) {
				session.failedAttempts += 1;
				sendJson(ws, { type: 'auth:error', message: 'Invalid PIN.' });
				ws.close();
				return;
			}
			if (matched.revoked || (matched.expiresAt !== null && now > matched.expiresAt)) {
				sendJson(ws, {
					type: 'auth:error',
					message: 'This PIN has expired or been revoked.',
				});
				ws.close();
				return;
			}

			const reviewer: ReviewerRecord = {
				reviewerId: makeId('rev'),
				name: providedName || matched.identity,
				identity: matched.identity,
				pinId: matched.pinId,
				status: session.requireApproval ? 'pending' : 'approved',
				joinedAt: new Date().toISOString(),
				ws,
			};
			session.reviewers.set(reviewer.reviewerId, reviewer);

			if (reviewer.status === 'pending') {
				sendJson(ws, {
					type: 'auth:pending',
					reviewerId: reviewer.reviewerId,
					name: reviewer.name,
				});
				broadcastToAuthors(session, {
					type: 'reviewer:knock',
					reviewer: {
						reviewerId: reviewer.reviewerId,
						name: reviewer.name,
						identity: reviewer.identity,
						status: reviewer.status,
						joinedAt: reviewer.joinedAt,
					},
				});
			} else {
				sendJson(ws, {
					type: 'auth:approved',
					reviewerId: reviewer.reviewerId,
					name: reviewer.name,
					docTitle: session.docTitle,
					docHtml: session.docHtml,
					reviews: session.reviews,
					chat: session.chat,
				});
			}
			broadcastStateToAuthors(session);

			ws.on('message', (raw: RawData) => {
				if (reviewer.status !== 'approved') return;
				let msg: {
					type?: string;
					body?: string;
					quote?: string;
					suggestedText?: string;
					threadId?: string;
				};
				try {
					msg = JSON.parse(String(raw));
				} catch {
					return;
				}

				if (msg.type === 'chat:send') {
					const text = String(msg.body || '').trim().slice(0, 2000);
					if (!text) return;
					const chatMsg: LiveChatMessage = {
						id: makeId('chat'),
						sender: reviewer.name,
						role: 'reviewer',
						body: text,
						createdAt: new Date().toISOString(),
					};
					session.chat.push(chatMsg);
					const payload = { type: 'chat:message', message: chatMsg };
					broadcastToAuthors(session, payload);
					broadcastToApprovedReviewers(session, payload);
				} else if (msg.type === 'review:comment') {
					const quote = String(msg.quote || '').trim().slice(0, 500);
					const body = String(msg.body || '').trim().slice(0, 2000);
					const suggestedText = msg.suggestedText
						? String(msg.suggestedText).trim().slice(0, 2000)
						: undefined;
					if (!quote || (!body && !suggestedText)) return;
					broadcastToAuthors(session, {
						type: 'review:incoming-comment',
						author: reviewer.name,
						quote,
						body,
						suggestedText,
					});
				} else if (msg.type === 'review:reply') {
					const threadId = String(msg.threadId || '').trim();
					const body = String(msg.body || '').trim().slice(0, 2000);
					if (!threadId || !body) return;
					broadcastToAuthors(session, {
						type: 'review:incoming-reply',
						author: reviewer.name,
						threadId,
						body,
					});
				}
			});

			ws.on('close', () => {
				if (reviewer.status !== 'kicked') {
					session.reviewers.delete(reviewer.reviewerId);
					broadcastStateToAuthors(session);
				}
			});
			return;
		}

		ws.close();
	});
}

export function showHelpDialog(): void {
	const backdrop = document.createElement('div');
	backdrop.className = 'comma-modal-backdrop';
	backdrop.setAttribute('role', 'dialog');
	backdrop.setAttribute('aria-modal', 'true');

	const dialog = document.createElement('div');
	dialog.className = 'comma-modal-dialog comma-help-modal panel';

	const header = document.createElement('div');
	header.className = 'panel-header comma-modal-header';
	const titleEl = document.createElement('span');
	titleEl.className = 'panel-title-text';
	titleEl.textContent = 'Comma v1.0 — Quick Guide & Docker Setup';
	header.appendChild(titleEl);

	const body = document.createElement('div');
	body.className = 'panel-content comma-modal-body comma-help-body';
	body.innerHTML = `
		<section class="comma-help-section">
			<h3>1. Files &amp; Sidecar Metadata</h3>
			<ul>
				<li><strong>.comma</strong> files are clean standalone HTML5 documents readable in any browser.</li>
				<li><strong>.metadata.json</strong> stores your review threads, To-Dos, AI summary, references, and widgets cleanly beside each file. Use <strong>Folder</strong> in Chrome/Edge/Desktop to auto-save both together.</li>
				<li><strong>Import Markdown (.md)</strong>: Opens GitHub-Flavored Markdown (headings, links, code, HTML tables) and saves cleanly as <code>.comma</code>.</li>
			</ul>
		</section>

		<section class="comma-help-section">
			<h3>2. Real-Time Review &amp; Chat (Expiring PIN)</h3>
			<ul>
				<li>Click <strong>Live</strong> in the toolbar to start a live read-only review session.</li>
				<li>Enter a reviewer's name/email, pick an expiry (<code>15m</code>, <code>1h</code>, <code>4h</code>, or session-length), and click <strong>Generate PIN</strong>.</li>
				<li>Send the link + 6-digit PIN. Reviewers open it in any browser (zero install), highlight text to comment or suggest replacements, and chat in the session-only <strong>Live</strong> tab.</li>
				<li>You stay the sole authoritative author: click <strong>Accept Suggestion</strong> or <strong>Reject</strong> on incoming suggestions, kick reviewers, or <strong>End Session</strong> anytime.</li>
			</ul>
		</section>

		<section class="comma-help-section">
			<h3>3. Shortcuts</h3>
			<div class="comma-help-grid">
				<div><code>Ctrl+N / O</code> — New / Open</div>
				<div><code>Ctrl+S / Shift+S</code> — Save / Save As</div>
				<div><code>Ctrl+F / Ctrl+H</code> — Find / Replace</div>
				<div><code>Tab / Shift+Tab</code> — Indent / Outdent</div>
				<div><code>Alt+\\ / Ctrl+Space</code> — AI Ghost Suggest</div>
				<div><code>F1</code> — Open this Help guide</div>
			</div>
		</section>

		<section class="comma-help-section">
			<h3>4. Self-Contained Docker Container</h3>
			<p>Run Comma (Editor + API + Live Review Server) anywhere with one container:</p>
			<pre><code>docker build -t comma:1.0 .
docker run -d -p 3001:3001 --name comma comma:1.0</code></pre>
			<p>Then open <code>http://localhost:3001</code> (or share <code>http://&lt;host-ip&gt;:3001/review/...</code>).</p>
		</section>
	`;

	const footer = document.createElement('div');
	footer.className = 'comma-modal-actions';
	const closeBtn = document.createElement('button');
	closeBtn.type = 'button';
	closeBtn.className = 'primary';
	closeBtn.textContent = 'Close';
	footer.appendChild(closeBtn);

	dialog.append(header, body, footer);
	backdrop.appendChild(dialog);
	document.body.appendChild(backdrop);

	const close = () => {
		window.removeEventListener('keydown', onKeyDown);
		backdrop.remove();
	};
	const onKeyDown = (e: KeyboardEvent) => {
		if (e.key === 'Escape') {
			e.preventDefault();
			close();
		}
	};

	closeBtn.addEventListener('click', close);
	backdrop.addEventListener('click', (e) => {
		if (e.target === backdrop) close();
	});
	window.addEventListener('keydown', onKeyDown);
	closeBtn.focus();
}

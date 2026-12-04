import type { CommaMetadata } from '../contracts/metadata-contracts';
import { htmlToCleanMarkdown } from './markdown-extractor';

export interface FilePickerAcceptType {
	description?: string;
	accept: Record<string, string[]>;
}

export interface FileSystemWritableFileStream {
	write(data: string | Blob): Promise<void>;
	close(): Promise<void>;
}

export interface FileSystemFileHandle {
	readonly kind: 'file';
	readonly name: string;
	getFile(): Promise<File>;
	createWritable(): Promise<FileSystemWritableFileStream>;
}

export interface FileSystemDirectoryHandle {
	readonly kind: 'directory';
	readonly name: string;
	getFileHandle(
		name: string,
		options?: { create?: boolean }
	): Promise<FileSystemFileHandle>;
}

interface OpenFilePickerOptions {
	multiple?: boolean;
	excludeAcceptAllOption?: boolean;
	types?: FilePickerAcceptType[];
}

interface SaveFilePickerOptions {
	suggestedName?: string;
	excludeAcceptAllOption?: boolean;
	types?: FilePickerAcceptType[];
}

interface DirectoryPickerOptions {
	mode?: 'read' | 'readwrite';
}

interface FilePickerWindow extends Window {
	showOpenFilePicker?: (
		options?: OpenFilePickerOptions
	) => Promise<FileSystemFileHandle[]>;
	showSaveFilePicker?: (
		options?: SaveFilePickerOptions
	) => Promise<FileSystemFileHandle>;
	showDirectoryPicker?: (
		options?: DirectoryPickerOptions
	) => Promise<FileSystemDirectoryHandle>;
}

export interface OpenedFileResult {
	name: string;
	content: string;
	handle: FileSystemFileHandle | null;
}

export interface ParsedFileResult {
	html: string;
	isCommaFile: boolean;
	detectedType: string;
	metadata: CommaMetadata | null;
}

export interface SaveCommaResult {
	name: string;
	handle: FileSystemFileHandle | null;
	sidecarSaved: boolean;
}

const CODE_EXTENSIONS = new Set([
	'ts',
	'tsx',
	'js',
	'jsx',
	'mjs',
	'cjs',
	'py',
	'java',
	'c',
	'cpp',
	'h',
	'hpp',
	'cs',
	'go',
	'rs',
	'rb',
	'php',
	'sh',
	'ps1',
	'bat',
	'sql',
	'json',
	'yaml',
	'yml',
	'toml',
	'xml',
	'css',
	'scss',
]);

function escapeHtml(text: string): string {
	return text
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;');
}

function getExtension(fileName: string): string {
	const idx = fileName.lastIndexOf('.');
	return idx >= 0 ? fileName.slice(idx + 1).toLowerCase() : '';
}

export function toCommaFileName(fileName: string): string {
	const trimmed = fileName.trim() || 'untitled';
	const idx = trimmed.lastIndexOf('.');
	const base = idx > 0 ? trimmed.slice(0, idx) : trimmed;
	return `${base}.comma`;
}

export function toMetadataFileName(commaFileName: string): string {
	const normalized = toCommaFileName(commaFileName);
	return normalized.replace(/\.comma$/i, '.metadata.json');
}

function formatInlineMarkdown(text: string): string {
	let escaped = escapeHtml(text);
	escaped = escaped.replace(/`([^`]+)`/g, '<code>$1</code>');
	escaped = escaped.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
	escaped = escaped.replace(/__([^_]+)__/g, '<strong>$1</strong>');
	escaped = escaped.replace(/\*([^*]+)\*/g, '<em>$1</em>');
	escaped = escaped.replace(/_([^_]+)_/g, '<em>$1</em>');
	return escaped;
}

function markdownToHtml(md: string): string {
	const lines = md.replace(/\r\n/g, '\n').split('\n');
	const out: string[] = [];
	let inCodeBlock = false;
	let codeLines: string[] = [];
	let listType: 'ul' | 'ol' | null = null;
	let paraLines: string[] = [];

	const flushPara = () => {
		if (paraLines.length === 0) return;
		out.push(`<p>${paraLines.map(formatInlineMarkdown).join('<br>')}</p>`);
		paraLines = [];
	};

	const closeList = () => {
		if (!listType) return;
		out.push(`</${listType}>`);
		listType = null;
	};

	for (const line of lines) {
		if (line.trim().startsWith('```')) {
			flushPara();
			closeList();
			if (inCodeBlock) {
				out.push(`<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
				codeLines = [];
				inCodeBlock = false;
			} else {
				inCodeBlock = true;
			}
			continue;
		}

		if (inCodeBlock) {
			codeLines.push(line);
			continue;
		}

		const trimmed = line.trim();
		if (!trimmed) {
			flushPara();
			closeList();
			continue;
		}

		const headingMatch = /^(#{1,3})\s+(.+)$/.exec(trimmed);
		if (headingMatch) {
			flushPara();
			closeList();
			const level = headingMatch[1].length;
			out.push(`<h${level}>${formatInlineMarkdown(headingMatch[2])}</h${level}>`);
			continue;
		}

		const ulMatch = /^[-*]\s+(.+)$/.exec(trimmed);
		if (ulMatch) {
			flushPara();
			if (listType !== 'ul') {
				closeList();
				listType = 'ul';
				out.push('<ul>');
			}
			out.push(`<li>${formatInlineMarkdown(ulMatch[1])}</li>`);
			continue;
		}

		const olMatch = /^\d+\.\s+(.+)$/.exec(trimmed);
		if (olMatch) {
			flushPara();
			if (listType !== 'ol') {
				closeList();
				listType = 'ol';
				out.push('<ol>');
			}
			out.push(`<li>${formatInlineMarkdown(olMatch[1])}</li>`);
			continue;
		}

		closeList();
		paraLines.push(trimmed);
	}

	if (inCodeBlock) {
		out.push(`<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
	}
	flushPara();
	closeList();

	return out.join('\n') || '<p></p>';
}

function plainTextToHtml(text: string): string {
	const normalized = text.replace(/\r\n/g, '\n');
	const blocks = normalized.split(/\n{2,}/);
	const paragraphs = blocks
		.map((block) => `<p>${escapeHtml(block).replace(/\n/g, '<br>')}</p>`)
		.join('\n');
	return paragraphs || '<p></p>';
}

export function serializeToCommaHtml(
	bodyHtml: string,
	title: string,
	metadata?: CommaMetadata
): string {
	const safeTitle = escapeHtml(title);
	const metaPayload = {
		version: 1,
		title,
		savedAt: new Date().toISOString(),
		docId: metadata?.docId ?? null,
		metadataFile: toMetadataFileName(title),
		fallbackMetadata: metadata ?? null,
	};
	const metaJson = JSON.stringify(metaPayload).replace(/<\/script/gi, '<\\/script');

	return `<!DOCTYPE html>
<html lang="en">
<head>
	<meta charset="UTF-8" />
	<meta name="viewport" content="width=device-width, initial-scale=1.0" />
	<title>${safeTitle}</title>
	<style>
		body { font-family: 'Segoe UI', system-ui, sans-serif; max-width: 860px; margin: 2rem auto; padding: 0 1.25rem; line-height: 1.6; color: #1f2937; }
		pre { background: #0f172a; color: #e2e8f0; padding: 0.9rem 1rem; border-radius: 4px; overflow-x: auto; }
		code { font-family: Consolas, Monaco, monospace; font-size: 0.9em; }
		table { border-collapse: collapse; width: 100%; margin: 1rem 0; }
		th, td { border: 1px solid #cbd5e1; padding: 0.5rem 0.75rem; text-align: left; }
		th { background: #f1f5f9; }
		img { max-width: 100%; height: auto; }
		mark[data-comment-id] { background: #fef08a; padding: 0 2px; border-radius: 2px; }
	</style>
</head>
<body>
	<main id="comma-doc">
${bodyHtml}
	</main>
	<script type="application/json" id="comma-meta">${metaJson}</script>
</body>
</html>
`;
}

function parseEmbeddedMetadata(doc: Document): CommaMetadata | null {
	const scriptEl = doc.getElementById('comma-meta');
	if (!scriptEl?.textContent) return null;
	try {
		const parsed = JSON.parse(scriptEl.textContent) as {
			fallbackMetadata?: CommaMetadata | null;
		};
		if (parsed.fallbackMetadata && Array.isArray(parsed.fallbackMetadata.reviews)) {
			return parsed.fallbackMetadata;
		}
		return null;
	} catch {
		return null;
	}
}

export function parseOpenedFile(
	fileName: string,
	rawText: string
): ParsedFileResult {
	const ext = getExtension(fileName);

	if (ext === 'comma') {
		const doc = new DOMParser().parseFromString(rawText, 'text/html');
		const commaMain = doc.getElementById('comma-doc');
		const html = (commaMain ? commaMain.innerHTML : doc.body.innerHTML).trim();
		return {
			html: html || '<p></p>',
			isCommaFile: true,
			detectedType: 'Comma',
			metadata: parseEmbeddedMetadata(doc),
		};
	}

	if (ext === 'html' || ext === 'htm') {
		const doc = new DOMParser().parseFromString(rawText, 'text/html');
		const html = doc.body.innerHTML.trim();
		return {
			html: html || '<p></p>',
			isCommaFile: false,
			detectedType: 'HTML',
			metadata: null,
		};
	}

	if (ext === 'md' || ext === 'markdown') {
		return {
			html: markdownToHtml(rawText),
			isCommaFile: false,
			detectedType: 'Markdown',
			metadata: null,
		};
	}

	if (CODE_EXTENSIONS.has(ext)) {
		return {
			html: `<pre><code>${escapeHtml(rawText)}</code></pre>`,
			isCommaFile: false,
			detectedType: ext.toUpperCase(),
			metadata: null,
		};
	}

	return {
		html: plainTextToHtml(rawText),
		isCommaFile: false,
		detectedType: ext ? ext.toUpperCase() : 'Text',
		metadata: null,
	};
}

export function extractPlainTextForContext(fileName: string, rawText: string): string {
	const ext = getExtension(fileName);
	if (ext === 'comma' || ext === 'html' || ext === 'htm') {
		return htmlToCleanMarkdown(rawText);
	}
	return rawText.trim();
}

function isAbortError(err: unknown): boolean {
	return err instanceof DOMException && err.name === 'AbortError';
}

function triggerBlobDownload(fileName: string, content: string, mime: string): void {
	const blob = new Blob([content], { type: mime });
	const url = URL.createObjectURL(blob);
	const anchor = document.createElement('a');
	anchor.href = url;
	anchor.download = fileName;
	document.body.appendChild(anchor);
	anchor.click();
	anchor.remove();
	URL.revokeObjectURL(url);
}

export async function bindWorkspaceFolder(): Promise<FileSystemDirectoryHandle | null> {
	const pickerWin = window as FilePickerWindow;
	if (!pickerWin.showDirectoryPicker) {
		return null;
	}
	try {
		return await pickerWin.showDirectoryPicker({ mode: 'readwrite' });
	} catch (err) {
		if (isAbortError(err)) return null;
		throw err;
	}
}

export async function tryLoadSidecarFromFolder(
	dirHandle: FileSystemDirectoryHandle,
	commaFileName: string
): Promise<CommaMetadata | null> {
	const sidecarName = toMetadataFileName(commaFileName);
	try {
		const handle = await dirHandle.getFileHandle(sidecarName, { create: false });
		const file = await handle.getFile();
		const parsed = JSON.parse(await file.text()) as CommaMetadata;
		if (parsed && Array.isArray(parsed.reviews)) {
			return parsed;
		}
		return null;
	} catch {
		return null;
	}
}

export async function saveMetadataSidecar(
	metadata: CommaMetadata,
	options: { dirHandle?: FileSystemDirectoryHandle | null } = {}
): Promise<{ name: string; viaFolder: boolean } | null> {
	const sidecarName = toMetadataFileName(metadata.linkedFile || 'untitled.comma');
	const updated: CommaMetadata = {
		...metadata,
		updatedAt: new Date().toISOString(),
	};
	const jsonText = JSON.stringify(updated, null, 2) + '\n';

	if (options.dirHandle) {
		const handle = await options.dirHandle.getFileHandle(sidecarName, {
			create: true,
		});
		const writable = await handle.createWritable();
		await writable.write(jsonText);
		await writable.close();
		return { name: sidecarName, viaFolder: true };
	}

	const pickerWin = window as FilePickerWindow;
	if (pickerWin.showSaveFilePicker) {
		try {
			const handle = await pickerWin.showSaveFilePicker({
				suggestedName: sidecarName,
				types: [
					{
						description: 'Comma Metadata (.metadata.json)',
						accept: { 'application/json': ['.json'] },
					},
				],
			});
			const writable = await handle.createWritable();
			await writable.write(jsonText);
			await writable.close();
			return { name: handle.name, viaFolder: false };
		} catch (err) {
			if (isAbortError(err)) return null;
			throw err;
		}
	}

	triggerBlobDownload(sidecarName, jsonText, 'application/json;charset=utf-8');
	return { name: sidecarName, viaFolder: false };
}

export async function openMetadataSidecar(): Promise<CommaMetadata | null> {
	const pickerWin = window as FilePickerWindow;
	let rawText: string | null = null;

	if (pickerWin.showOpenFilePicker) {
		try {
			const [handle] = await pickerWin.showOpenFilePicker({
				multiple: false,
				excludeAcceptAllOption: false,
				types: [
					{
						description: 'Comma Metadata (.metadata.json)',
						accept: { 'application/json': ['.json'] },
					},
				],
			});
			const file = await handle.getFile();
			rawText = await file.text();
		} catch (err) {
			if (isAbortError(err)) return null;
			throw err;
		}
	} else {
		rawText = await new Promise<string | null>((resolve) => {
			const input = document.createElement('input');
			input.type = 'file';
			input.accept = '.json';
			input.addEventListener('change', async () => {
				const file = input.files?.[0];
				if (!file) {
					resolve(null);
					return;
				}
				resolve(await file.text());
			});
			input.click();
		});
	}

	if (!rawText) return null;
	const parsed = JSON.parse(rawText) as CommaMetadata;
	if (!parsed || !Array.isArray(parsed.reviews)) {
		throw new Error('Invalid .metadata.json format');
	}
	return parsed;
}

export async function openFileFromDisk(): Promise<OpenedFileResult | null> {
	const pickerWin = window as FilePickerWindow;

	if (pickerWin.showOpenFilePicker) {
		try {
			const [handle] = await pickerWin.showOpenFilePicker({
				multiple: false,
				excludeAcceptAllOption: false,
				types: [
					{
						description: 'Comma, Text, Markdown, HTML, & Code',
						accept: {
							'text/html': ['.comma', '.html', '.htm'],
							'text/markdown': ['.md', '.markdown'],
							'text/plain': [
								'.txt',
								'.ts',
								'.tsx',
								'.js',
								'.jsx',
								'.py',
								'.java',
								'.c',
								'.cpp',
								'.cs',
								'.go',
								'.rs',
								'.sql',
								'.json',
								'.yaml',
								'.yml',
								'.css',
								'.sh',
								'.ps1',
							],
						},
					},
				],
			});
			const file = await handle.getFile();
			return {
				name: file.name,
				content: await file.text(),
				handle,
			};
		} catch (err) {
			if (isAbortError(err)) return null;
			throw err;
		}
	}

	return new Promise<OpenedFileResult | null>((resolve) => {
		const input = document.createElement('input');
		input.type = 'file';
		input.accept =
			'.comma,.html,.htm,.md,.markdown,.txt,.ts,.tsx,.js,.jsx,.py,.java,.c,.cpp,.cs,.go,.rs,.sql,.json,.yaml,.yml,.css,.sh,.ps1';
		input.addEventListener('change', async () => {
			const file = input.files?.[0];
			if (!file) {
				resolve(null);
				return;
			}
			resolve({
				name: file.name,
				content: await file.text(),
				handle: null,
			});
		});
		input.click();
	});
}

export async function saveCommaFile(
	bodyHtml: string,
	options: {
		handle?: FileSystemFileHandle | null;
		dirHandle?: FileSystemDirectoryHandle | null;
		suggestedName?: string;
		forceSaveAs?: boolean;
		metadata?: CommaMetadata;
	} = {}
): Promise<SaveCommaResult | null> {
	const defaultName = toCommaFileName(options.suggestedName ?? 'untitled.comma');
	const pickerWin = window as FilePickerWindow;

	const syncMetadataForSave = (savedName: string): CommaMetadata | undefined => {
		if (!options.metadata) return undefined;
		return {
			...options.metadata,
			linkedFile: savedName,
			updatedAt: new Date().toISOString(),
		};
	};

	if (options.dirHandle && !options.forceSaveAs) {
		const metaForSave = syncMetadataForSave(defaultName);
		const content = serializeToCommaHtml(bodyHtml, defaultName, metaForSave);
		const fileHandle = await options.dirHandle.getFileHandle(defaultName, {
			create: true,
		});
		const writable = await fileHandle.createWritable();
		await writable.write(content);
		await writable.close();

		let sidecarSaved = false;
		if (metaForSave) {
			await saveMetadataSidecar(metaForSave, { dirHandle: options.dirHandle });
			sidecarSaved = true;
		}
		return { name: defaultName, handle: fileHandle, sidecarSaved };
	}

	if (options.handle && !options.forceSaveAs) {
		const metaForSave = syncMetadataForSave(options.handle.name);
		const content = serializeToCommaHtml(
			bodyHtml,
			options.handle.name,
			metaForSave
		);
		const writable = await options.handle.createWritable();
		await writable.write(content);
		await writable.close();

		let sidecarSaved = false;
		if (metaForSave && options.dirHandle) {
			await saveMetadataSidecar(metaForSave, { dirHandle: options.dirHandle });
			sidecarSaved = true;
		}
		return { name: options.handle.name, handle: options.handle, sidecarSaved };
	}

	if (pickerWin.showSaveFilePicker) {
		try {
			const handle = await pickerWin.showSaveFilePicker({
				suggestedName: defaultName,
				types: [
					{
						description: 'Comma Document (.comma)',
						accept: { 'text/html': ['.comma'] },
					},
				],
			});
			const finalName = handle.name.toLowerCase().endsWith('.comma')
				? handle.name
				: `${handle.name}.comma`;
			const metaForSave = syncMetadataForSave(finalName);
			const content = serializeToCommaHtml(bodyHtml, finalName, metaForSave);
			const writable = await handle.createWritable();
			await writable.write(content);
			await writable.close();

			let sidecarSaved = false;
			if (metaForSave && options.dirHandle) {
				await saveMetadataSidecar(metaForSave, { dirHandle: options.dirHandle });
				sidecarSaved = true;
			}
			return { name: handle.name, handle, sidecarSaved };
		} catch (err) {
			if (isAbortError(err)) return null;
			throw err;
		}
	}

	const metaForSave = syncMetadataForSave(defaultName);
	const content = serializeToCommaHtml(bodyHtml, defaultName, metaForSave);
	triggerBlobDownload(defaultName, content, 'text/html;charset=utf-8');
	return { name: defaultName, handle: null, sidecarSaved: false };
}

export async function exportCodeFile(
	codeText: string,
	suggestedName = 'snippet.ts'
): Promise<{ name: string } | null> {
	const pickerWin = window as FilePickerWindow;

	if (pickerWin.showSaveFilePicker) {
		try {
			const handle = await pickerWin.showSaveFilePicker({
				suggestedName,
				excludeAcceptAllOption: false,
				types: [
					{
						description: 'Source Code Files',
						accept: {
							'text/plain': [
								'.ts',
								'.js',
								'.py',
								'.cs',
								'.java',
								'.go',
								'.rs',
								'.sql',
								'.json',
								'.html',
								'.css',
								'.sh',
								'.txt',
							],
						},
					},
				],
			});
			const writable = await handle.createWritable();
			await writable.write(codeText);
			await writable.close();
			return { name: handle.name };
		} catch (err) {
			if (isAbortError(err)) return null;
			throw err;
		}
	}

	triggerBlobDownload(suggestedName, codeText, 'text/plain;charset=utf-8');
	return { name: suggestedName };
}

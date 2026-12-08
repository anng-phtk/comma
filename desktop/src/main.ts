import { app, BrowserWindow, dialog, shell } from 'electron';
import cors from 'cors';
import express, { type Request, type Response } from 'express';
import fs from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import {
	requestGhostCompletion,
	requestNoteReview,
	requestToneRewrite,
	testConnection,
	type AIConfig,
	type ContextRefInput,
} from './ai-service';
import { fetchImageAsDataUrl, fetchReadableUrl } from './fetch-service';
import { attachLiveReview } from './live-review-service';

let mainWindow: BrowserWindow | null = null;
let server: http.Server | null = null;

function getFrontendDistPath(): string {
	return app.isPackaged
		? path.join(process.resourcesPath, 'app-dist')
		: path.resolve(__dirname, '../../app/dist');
}

function getTonesDirPath(): string {
	return app.isPackaged
		? path.join(process.resourcesPath, 'tones')
		: path.resolve(__dirname, '../../data/tones');
}

async function readTones(): Promise<unknown[]> {
	const dir = getTonesDirPath();
	try {
		const entries = await fs.readdir(dir, { withFileTypes: true });
		const tones: Array<{ label?: string }> = [];
		for (const entry of entries) {
			if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
			const raw = await fs.readFile(path.join(dir, entry.name), 'utf8');
			tones.push(JSON.parse(raw) as { label?: string });
		}
		return tones.sort((a, b) => (a.label ?? '').localeCompare(b.label ?? ''));
	} catch {
		return [];
	}
}

async function startEmbeddedServer(): Promise<number> {
	const expressApp = express();
	expressApp.use(cors());
	expressApp.use(express.json({ limit: '10mb' }));

	expressApp.get('/api/health', (_req: Request, res: Response) => {
		res.json({ status: 'ok', app: 'comma', runtime: 'electron' });
	});

	expressApp.get('/api/tones', async (_req: Request, res: Response) => {
		const tones = await readTones();
		res.json({ tones });
	});

	expressApp.post('/api/ai/test', async (req: Request, res: Response) => {
		const { config } = req.body as { config?: AIConfig };
		if (!config || !config.baseUrl?.trim() || !config.model?.trim()) {
			res.status(400).json({ error: 'config.baseUrl and config.model are required' });
			return;
		}
		const result = await testConnection(config);
		res.status(result.ok ? 200 : 502).json(result);
	});

	expressApp.post('/api/ai/ghost', async (req: Request, res: Response) => {
		const { config, prefix, suffix, inCodeBlock } = req.body as {
			config?: AIConfig;
			prefix?: string;
			suffix?: string;
			inCodeBlock?: boolean;
		};
		if (!config || !config.baseUrl?.trim() || !config.model?.trim()) {
			res.status(400).json({ error: 'config.baseUrl and config.model are required' });
			return;
		}
		try {
			const result = await requestGhostCompletion(config, {
				prefix: prefix ?? '',
				suffix: suffix ?? '',
				inCodeBlock: Boolean(inCodeBlock),
			});
			res.json(result);
		} catch (error) {
			res.status(502).json({
				error: error instanceof Error ? error.message : 'Ghost completion failed',
			});
		}
	});

	expressApp.post('/api/ai/review-note', async (req: Request, res: Response) => {
		const { config, markdown, contextRefs } = req.body as {
			config?: AIConfig;
			markdown?: string;
			contextRefs?: ContextRefInput[];
		};
		if (!config || !config.baseUrl?.trim() || !config.model?.trim()) {
			res.status(400).json({ error: 'config.baseUrl and config.model are required' });
			return;
		}
		if (!markdown?.trim()) {
			res.status(400).json({ error: 'Document markdown cannot be empty' });
			return;
		}
		try {
			const result = await requestNoteReview(config, {
				markdown,
				contextRefs: Array.isArray(contextRefs) ? contextRefs : [],
			});
			res.json(result);
		} catch (error) {
			res.status(502).json({
				error: error instanceof Error ? error.message : 'Note review failed',
			});
		}
	});

	expressApp.post('/api/ai/rewrite', async (req: Request, res: Response) => {
		const { config, selectedText, toneLabel, tonePrompt, noteExcerpt, contextRefs } =
			req.body as {
				config?: AIConfig;
				selectedText?: string;
				toneLabel?: string;
				tonePrompt?: string;
				noteExcerpt?: string;
				contextRefs?: ContextRefInput[];
			};
		if (!config || !config.baseUrl?.trim() || !config.model?.trim()) {
			res.status(400).json({ error: 'config.baseUrl and config.model are required' });
			return;
		}
		if (!selectedText?.trim()) {
			res.status(400).json({ error: 'selectedText is required' });
			return;
		}
		try {
			const result = await requestToneRewrite(config, {
				selectedText,
				toneLabel: toneLabel ?? 'As-Is',
				tonePrompt: tonePrompt ?? 'Improve grammar, spelling, and clarity.',
				noteExcerpt,
				contextRefs: Array.isArray(contextRefs) ? contextRefs : [],
			});
			res.json(result);
		} catch (error) {
			res.status(502).json({
				error: error instanceof Error ? error.message : 'Tone rewrite failed',
			});
		}
	});

	expressApp.post('/api/fetch-image', async (req: Request, res: Response) => {
		const result = await fetchImageAsDataUrl((req.body as { url?: unknown })?.url);
		if (!result.ok) {
			res.status(result.status).json({ error: result.error });
			return;
		}
		res.json({ dataUrl: result.dataUrl, mimeType: result.mimeType });
	});

	expressApp.post('/api/fetch-url', async (req: Request, res: Response) => {
		const result = await fetchReadableUrl((req.body as { url?: unknown })?.url);
		if (!result.ok) {
			res.status(result.status).json({ ok: false, reason: result.reason });
			return;
		}
		res.json(result);
	});

	const httpServer = http.createServer(expressApp);
	attachLiveReview(expressApp, httpServer);

	const distPath = getFrontendDistPath();
	expressApp.use(express.static(distPath));

	expressApp.use((req: Request, res: Response, next) => {
		if (
			req.path.startsWith('/api') ||
			req.path.startsWith('/review') ||
			req.path.startsWith('/ws')
		) {
			next();
			return;
		}
		res.sendFile(path.join(distPath, 'index.html'));
	});

	return new Promise<number>((resolve, reject) => {
		httpServer.listen(0, '0.0.0.0', () => {
			server = httpServer;
			const address = httpServer.address() as AddressInfo | null;
			if (!address) {
				reject(new Error('Failed to bind local server port'));
				return;
			}
			resolve(address.port);
		});
		httpServer.on('error', reject);
	});
}

async function createWindow(port: number): Promise<void> {
	let forceClose = false;
	let isHandlingClose = false;

	mainWindow = new BrowserWindow({
		width: 1280,
		height: 800,
		backgroundColor: '#ffffff',
		autoHideMenuBar: true,
		title: 'Comma — Notepad & Review',
		webPreferences: {
			contextIsolation: true,
			nodeIntegration: false,
		},
	});

	mainWindow.webContents.setWindowOpenHandler(({ url }) => {
		if (/^(https?:|mailto:)/i.test(url)) {
			void shell.openExternal(url);
		}
		return { action: 'deny' };
	});

	mainWindow.webContents.on('will-prevent-unload', (event) => {
		event.preventDefault();
	});

	mainWindow.on('close', (event) => {
		if (forceClose || !mainWindow) return;
		event.preventDefault();
		if (isHandlingClose) return;
		isHandlingClose = true;

		void (async () => {
			try {
				if (!mainWindow) return;
				const dirty = Boolean(
					await mainWindow.webContents.executeJavaScript(
						'Boolean(window.__commaIsDirty && window.__commaIsDirty())'
					)
				);
				if (!dirty) {
					forceClose = true;
					mainWindow.close();
					return;
				}

				const { response } = await dialog.showMessageBox(mainWindow, {
					type: 'question',
					title: 'Unsaved Changes',
					message: 'You have unsaved changes.',
					detail: 'Do you want to save your .comma document before closing?',
					buttons: ['Save', 'Discard without saving', 'Cancel'],
					defaultId: 0,
					cancelId: 2,
				});

				if (response === 0) {
					const saved = Boolean(
						await mainWindow.webContents.executeJavaScript(
							'window.__commaTriggerSave ? window.__commaTriggerSave() : false'
						)
					);
					if (saved && mainWindow) {
						forceClose = true;
						mainWindow.close();
					}
				} else if (response === 1 && mainWindow) {
					forceClose = true;
					mainWindow.close();
				}
			} catch (err) {
				console.error('Close guard failed:', err);
				if (mainWindow) {
					forceClose = true;
					mainWindow.close();
				}
			} finally {
				isHandlingClose = false;
			}
		})();
	});

	await mainWindow.loadURL(`http://127.0.0.1:${port}`);

	mainWindow.on('closed', () => {
		mainWindow = null;
	});
}

app.whenReady().then(async () => {
	try {
		const port = await startEmbeddedServer();
		await createWindow(port);
	} catch (error) {
		console.error('Failed to launch Comma desktop:', error);
		app.quit();
	}

	app.on('activate', async () => {
		if (BrowserWindow.getAllWindows().length === 0 && server) {
			const address = server.address() as AddressInfo | null;
			if (address) {
				await createWindow(address.port);
			}
		}
	});
});

app.on('window-all-closed', () => {
	if (server) {
		server.close();
		server = null;
	}
	if (process.platform !== 'darwin') {
		app.quit();
	}
});

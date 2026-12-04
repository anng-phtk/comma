import { Router, type Request, type Response } from 'express';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface TonePreset {
	id: string;
	label: string;
	description: string;
	systemPrompt: string;
}

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const TONES_DIR = path.resolve(currentDir, '../../../data/tones');

async function readTonesFromDir(dir: string): Promise<TonePreset[]> {
	await fs.mkdir(dir, { recursive: true });
	const entries = await fs.readdir(dir, { withFileTypes: true });
	const tones: TonePreset[] = [];

	for (const entry of entries) {
		if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
		try {
			const raw = await fs.readFile(path.join(dir, entry.name), 'utf8');
			const parsed = JSON.parse(raw) as Partial<TonePreset>;
			if (parsed.id && parsed.label && parsed.systemPrompt) {
				tones.push({
					id: String(parsed.id),
					label: String(parsed.label),
					description: String(parsed.description ?? ''),
					systemPrompt: String(parsed.systemPrompt),
				});
			}
		} catch (err) {
			console.warn(`Skipping invalid tone preset ${entry.name}:`, err);
		}
	}

	return tones.sort((a, b) => a.label.localeCompare(b.label));
}

export const toneRoutes = Router();

toneRoutes.get('/tones', async (_req: Request, res: Response) => {
	try {
		const tones = await readTonesFromDir(TONES_DIR);
		res.json({ tones });
	} catch (error) {
		console.error('Failed to read tones:', error);
		res.status(500).json({ error: 'Failed to load tone metadata' });
	}
});

toneRoutes.post('/tones', async (req: Request, res: Response) => {
	try {
		const { id, label, description, systemPrompt } = req.body as Partial<TonePreset>;
		if (!id || !label || !systemPrompt) {
			res.status(400).json({
				error: 'Fields id, label, and systemPrompt are required',
			});
			return;
		}

		const sanitizedId = id
			.trim()
			.toLowerCase()
			.replace(/[^a-z0-9_-]+/g, '-');
		if (!sanitizedId) {
			res.status(400).json({ error: 'Invalid tone id' });
			return;
		}

		const preset: TonePreset = {
			id: sanitizedId,
			label: label.trim(),
			description: (description ?? '').trim(),
			systemPrompt: systemPrompt.trim(),
		};

		await fs.mkdir(TONES_DIR, { recursive: true });
		await fs.writeFile(
			path.join(TONES_DIR, `${sanitizedId}.json`),
			JSON.stringify(preset, null, 2) + '\n',
			'utf8'
		);

		res.status(201).json({ tone: preset });
	} catch (error) {
		console.error('Failed to save tone preset:', error);
		res.status(500).json({ error: 'Failed to save tone preset' });
	}
});

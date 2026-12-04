import { Router, type Request, type Response } from 'express';
import {
	requestGhostCompletion,
	requestNoteReview,
	requestToneRewrite,
	testConnection,
	type AIConfig,
	type ContextRefInput,
} from '../services/llm-service.js';

export const aiRoutes = Router();

function validateConfig(config: AIConfig | undefined, res: Response): config is AIConfig {
	if (!config || !config.baseUrl?.trim() || !config.model?.trim()) {
		res.status(400).json({ error: 'config.baseUrl and config.model are required' });
		return false;
	}
	return true;
}

aiRoutes.post('/test', async (req: Request, res: Response) => {
	const { config } = req.body as { config?: AIConfig };
	if (!validateConfig(config, res)) return;
	const result = await testConnection(config);
	res.status(result.ok ? 200 : 502).json(result);
});

aiRoutes.post('/ghost', async (req: Request, res: Response) => {
	const { config, prefix, suffix, inCodeBlock } = req.body as {
		config?: AIConfig;
		prefix?: string;
		suffix?: string;
		inCodeBlock?: boolean;
	};
	if (!validateConfig(config, res)) return;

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

aiRoutes.post('/review-note', async (req: Request, res: Response) => {
	const { config, markdown, contextRefs } = req.body as {
		config?: AIConfig;
		markdown?: string;
		contextRefs?: ContextRefInput[];
	};
	if (!validateConfig(config, res)) return;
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

aiRoutes.post('/rewrite', async (req: Request, res: Response) => {
	const { config, selectedText, toneLabel, tonePrompt, noteExcerpt, contextRefs } =
		req.body as {
			config?: AIConfig;
			selectedText?: string;
			toneLabel?: string;
			tonePrompt?: string;
			noteExcerpt?: string;
			contextRefs?: ContextRefInput[];
		};
	if (!validateConfig(config, res)) return;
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

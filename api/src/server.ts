import cors from 'cors';
import express, { type Request, type Response } from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { aiRoutes } from './routes/ai-routes.js';
import { fetchRoutes } from './routes/fetch-routes.js';
import { toneRoutes } from './routes/tone-routes.js';
import { attachLiveReview } from './services/live-review-service.js';

const app = express();
const PORT = Number(process.env.PORT) || 3001;
const currentDir = path.dirname(fileURLToPath(import.meta.url));

app.use(cors());
app.use(express.json({ limit: '10mb' }));

app.get('/api/health', (_req: Request, res: Response) => {
	res.json({ status: 'ok', app: 'comma' });
});

app.use('/api', toneRoutes);
app.use('/api', fetchRoutes);
app.use('/api/ai', aiRoutes);

const httpServer = http.createServer(app);
attachLiveReview(app, httpServer);

const candidateStaticDirs = [
	process.env.COMMA_STATIC_DIR,
	path.resolve(currentDir, '../../app/dist'),
].filter((p): p is string => Boolean(p));

const staticDir = candidateStaticDirs.find((dir) =>
	fs.existsSync(path.join(dir, 'index.html'))
);

if (staticDir) {
	app.use(express.static(staticDir));
	app.use((req: Request, res: Response, next) => {
		if (
			req.path.startsWith('/api') ||
			req.path.startsWith('/review') ||
			req.path.startsWith('/ws')
		) {
			next();
			return;
		}
		res.sendFile(path.join(staticDir, 'index.html'));
	});
}

httpServer.listen(PORT, '0.0.0.0', () => {
	console.log(`Comma API listening on http://localhost:${PORT}`);
});

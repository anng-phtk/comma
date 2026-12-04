import cors from 'cors';
import express, { type Request, type Response } from 'express';
import { aiRoutes } from './routes/ai-routes.js';
import { fetchRoutes } from './routes/fetch-routes.js';
import { toneRoutes } from './routes/tone-routes.js';

const app = express();
const PORT = Number(process.env.PORT) || 3001;

app.use(cors());
app.use(express.json({ limit: '10mb' }));

app.get('/api/health', (_req: Request, res: Response) => {
	res.json({ status: 'ok', app: 'comma' });
});

app.use('/api', toneRoutes);
app.use('/api', fetchRoutes);
app.use('/api/ai', aiRoutes);

app.listen(PORT, () => {
	console.log(`Comma API listening on http://localhost:${PORT}`);
});

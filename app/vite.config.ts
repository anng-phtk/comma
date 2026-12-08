import { defineConfig } from 'vite';

export default defineConfig({
	server: {
		port: 5173,
		proxy: {
			'/api': {
				target: 'http://localhost:3001',
				changeOrigin: true,
			},
			'/review': {
				target: 'http://localhost:3001',
				changeOrigin: true,
			},
			'/ws': {
				target: 'http://localhost:3001',
				ws: true,
				changeOrigin: true,
			},
		},
	},
});

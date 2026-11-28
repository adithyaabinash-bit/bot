import 'dotenv/config';
import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { createApiRouter } from './backend/src/api/routes.ts';
import { createMcAssetsRouter } from './backend/src/api/mcAssets.ts';
import { attachWebSocketBridge } from './backend/src/api/wsServer.ts';
import { logger } from './backend/src/utils/logger.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);
  const PORT = Number(process.env.PORT) || 3000;

  // Mount REST API & real Minecraft 1.21.4 texture/model assets
  app.use('/api', createApiRouter());
  app.use('/mc-assets', createMcAssetsRouter());

  // Mount authenticated WebSocket bridge on /ws
  attachWebSocketBridge(httpServer);

  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    logger.info('Server', `MINEAI backend & dashboard active on http://0.0.0.0:${PORT}`);
    console.log(`MINEAI server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Fatal MINEAI server startup error:', err);
  process.exit(1);
});

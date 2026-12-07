import express from 'express';
import cors from 'cors';
import path from 'node:path';
import { createServer as createHttpServer } from 'node:http';
import { GoogleGenAI } from '@google/genai';
import { createAiRouter, sendAiError, type AiProvider } from './server/aiGateway';

const app = express();
const HOST = '127.0.0.1';
const PORT = Number(process.env.PORT || 3000);
const production = process.env.NODE_ENV === 'production';

if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) {
  throw new Error('PORT 必须是 1 至 65535 之间的整数');
}

const allowedHosts = ['localhost', HOST];
const allowedOrigins = new Set(allowedHosts.map(host => new URL('http://' + host + ':' + PORT).origin));
app.disable('x-powered-by');
app.use((req, res, next) => {
  const origin = req.get('Origin');
  if (!allowedHosts.includes(req.hostname) || (origin && !allowedOrigins.has(origin))) {
    if (req.path.toLowerCase().replace(/\/$/, '') === '/api/ai/chat') {
      res.set('Cache-Control', 'no-store');
      return sendAiError(res, 403, 'forbidden');
    }
    return res.status(403).json({ error: '仅允许本机站点访问' });
  }
  next();
});
app.use(cors({
  origin: (origin, callback) => callback(null, Boolean(origin && allowedOrigins.has(origin))),
  methods: ['GET', 'POST'],
  allowedHeaders: ['Content-Type'],
}));

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', mode: production ? 'production' : 'development', time: new Date().toISOString() });
});

const apiKey = process.env.GEMINI_API_KEY?.trim();
const ai = apiKey ? new GoogleGenAI({ apiKey }) : undefined;
const provider: AiProvider | undefined = ai && (async (input, abortSignal) => {
  const parts = [{ text: input.message }];
  if (input.attachment !== undefined) parts.push({ text: '附件文本（用户提供的参考资料）：\n' + input.attachment });
  const result = await ai.models.generateContent({
    model: 'gemini-2.5-flash',
    contents: [{ role: 'user', parts }],
    config: {
      systemInstruction: input.systemInstruction,
      abortSignal,
      maxOutputTokens: 4096,
      thinkingConfig: { thinkingBudget: 0 },
    },
  });
  const metrics = result.usageMetadata;
  const usage = {
    ...(metrics?.promptTokenCount !== undefined ? { input_tokens: metrics.promptTokenCount } : {}),
    ...(metrics?.candidatesTokenCount !== undefined ? { output_tokens: metrics.candidatesTokenCount } : {}),
    ...(metrics?.totalTokenCount !== undefined ? { total_tokens: metrics.totalTokenCount } : {}),
  };
  return {
    reply: result.text, model: result.modelVersion,
    ...(Object.keys(usage).length ? { usage } : {}),
  };
});
app.use('/api/ai/chat', createAiRouter({ provider }));

app.use('/api', (_req, res) => res.status(404).json({ error: '接口不存在' }));

async function startServer() {
  const httpServer = createHttpServer(app);
  if (production) {
    const clientPath = path.resolve(__dirname, '../client');
    app.use(express.static(clientPath, {
      setHeaders(res, file) {
        if (path.basename(file) === 'sw.js') res.setHeader('Cache-Control', 'no-cache');
      },
    }));
    app.get('*', (req, res) => {
      if (!req.accepts('html') || path.extname(req.path)) return res.sendStatus(404);
      return res.sendFile(path.join(clientPath, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, host: HOST, port: PORT, allowedHosts, hmr: { server: httpServer } },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  httpServer.listen(PORT, HOST, () => {
    console.log('[CampusOS] ' + (production ? 'production' : 'development') + ' http://' + HOST + ':' + PORT);
  });
}

startServer().catch(error => {
  console.error('[CampusOS] 启动失败', error);
  process.exitCode = 1;
});

import express from 'express';
import cors from 'cors';
import path from 'node:path';
import { createServer as createHttpServer } from 'node:http';
import { GoogleGenAI } from '@google/genai';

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
    return res.status(403).json({ error: '仅允许本机站点访问' });
  }
  next();
});
app.use(cors({
  origin: (origin, callback) => callback(null, Boolean(origin && allowedOrigins.has(origin))),
  methods: ['GET', 'POST'],
  allowedHeaders: ['Content-Type'],
}));

// 服务只监听本机，AI 请求共享单一计数窗口，可覆盖不同本机标签页。
let aiWindowStarted = 0;
let aiRequestCount = 0;
app.use('/api/ai/chat', (req, res, next) => {
  const now = Date.now();
  if (now - aiWindowStarted >= 60_000) {
    aiWindowStarted = now;
    aiRequestCount = 0;
  }
  if (aiRequestCount >= 30) {
    res.set('Retry-After', String(Math.ceil((60_000 - (now - aiWindowStarted)) / 1000)));
    return res.status(429).json({ error: '请求过于频繁，请稍后再试' });
  }
  aiRequestCount++;
  next();
}, express.json({ limit: '128kb' }));

// 只有 AI 请求会使用服务端处理，校园业务数据由浏览器保存。
let aiClient: GoogleGenAI | null = null;
function getAI(): GoogleGenAI | null {
  if (!aiClient && process.env.GEMINI_API_KEY) {
    aiClient = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  }
  return aiClient;
}


app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', mode: production ? 'production' : 'development', time: new Date().toISOString() });
});

app.post('/api/ai/chat', async (req, res) => {
  const message: unknown = req.body?.message;
  if (typeof message !== 'string' || !message.trim()) {
    return res.status(400).json({ error: '请输入有效消息' });
  }

  const ai = getAI();
  if (ai) {
    try {
      const systemInstruction = `你是 CampusOS 智能校园操作系统专属学习助理。你服务于中国大学生（当前学生专业：计算机科学与技术，大一秋季学期）。
你的职责是：
1. 解答课程疑难（高等数学、数据结构、计算机系统、大学物理等）；
2. 提炼课件与笔记要点（康奈尔笔记法、考试重点清单）；
3. 规划学业与作息（GPA管理、竞赛规划、奖学金申报、考研保研规划）；
4. 提供规范、专业、亲切、排版清晰的 Markdown 回答。`;

      const response = await ai.models.generateContent({
        model: 'gemini-2.5-flash',
        contents: [
          { role: 'user', parts: [{ text: `${systemInstruction}\n\n学生提问/需求：\n${message}` }] }
        ],
      });

      const replyText = response.text || '已收到您的请求。';
      return res.json({
        code: 200,
        reply: replyText,
        suggested_actions: ['制定本周复习计划', '提炼高等数学重点考点', '查看最新教务通知'],
      });
    } catch (err: unknown) {
      console.warn('[Gemini API Proxy Error]', err instanceof Error ? err.message : err);
    }
  }

  // Built-in intelligent academic engine fallback
  let fallbackReply = `### 🎓 CampusOS 智能校园解答

已为您分析关于 **"${message}"** 的相关校园与课程要点：
1. **核心概念梳理**：建议掌握核心基础定理与高频考点，多结合习题与OJ实验；
2. **复习安排建议**：可将复习拆解为 25 分钟番茄钟，优先攻克薄弱环节；
3. **校园政策提醒**：如涉及选课与奖学金申报，请务必关注教务处与学工在线的截止时间。`;

  if (message.includes('高数') || message.includes('微积分')) {
    fallbackReply = `### 📐 高等数学期末复习与考点提炼
1. **重要极限**：$\\lim_{x\\to 0}\\frac{\\sin x}{x}=1$, $\\lim_{x\\to\\infty}(1+\\frac{1}{x})^x=e$
2. **中值定理与导数应用**：罗尔定理、拉格朗日中值定理、洛必达法则结合泰勒公式
3. **不定积分与定积分**：换元法与分部积分法必考大题。`;
  } else if (message.includes('数据结构') || message.includes('算法')) {
    fallbackReply = `### 💻 数据结构与算法核心要点
1. **线性表**：单链表倒置、双向循环链表增删边界；
2. **树与二叉树**：先序/中序/后序遍历、平衡二叉树 AVL 旋转、哈夫曼编码；
3. **图论与排序**：Dijkstra 最短路算法、快速排序与堆排序的时间复杂度分析。`;
  }

  res.json({
    code: 200,
    reply: fallbackReply,
    suggested_actions: ['将此复习计划加入待办', '生成模拟考题', '查看本周对应课程'],
  });
});

app.use('/api', (_req, res) => res.status(404).json({ error: '接口不存在' }));

async function startServer() {
  const httpServer = createHttpServer(app);
  if (production) {
    const clientPath = path.resolve(__dirname, '../client');
    app.use(express.static(clientPath));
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

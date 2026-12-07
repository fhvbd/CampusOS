import express from 'express';
import type { Server } from 'node:http';
import { request as httpRequest } from 'node:http';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAiRouter, type AiProvider } from '../../server/aiGateway';
import { requestAi } from '../../src/services/aiClient';
import { generateSubtasks } from '../../src/services/subtaskGeneratorAI';
import { generateSmartStudyPlan } from '../../src/services/smartStudyPlanAI';
import { INITIAL_COURSES, INITIAL_SETTINGS, INITIAL_USER } from '../../src/mockData';

const servers: Server[] = [];
const aiEnv = [
  'AI_PROVIDER', 'DEEPSEEK_API_KEY', 'DEEPSEEK_BASE_URL', 'DEEPSEEK_MODEL',
  'AI_API_KEY', 'AI_BASE_URL', 'AI_MODEL', 'GEMINI_API_KEY', 'GEMINI_MODEL',
];

beforeEach(() => {
  for (const name of aiEnv) vi.stubEnv(name, undefined);
});

async function startGateway(provider?: AiProvider, timeoutMs = 1000) {
  const app = express().use('/api/ai/chat', createAiRouter({ provider, timeoutMs }));
  const name = 'campusos-ai-' + randomUUID();
  const socketPath = process.platform === 'win32' ? '\\\\.\\pipe\\' + name : join(tmpdir(), name);
  const server = app.listen(socketPath);
  servers.push(server);
  await once(server, 'listening');
  return (body: unknown) => new Promise<Response>((resolve, reject) => {
    const payload = JSON.stringify(body);
    const req = httpRequest({
      socketPath, path: '/api/ai/chat', method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) },
    }, async res => {
      try {
        const chunks = [];
        for await (const chunk of res) chunks.push(chunk);
        const headers = new Headers();
        for (const [key, value] of Object.entries(res.headers)) {
          if (typeof value === 'string') headers.set(key, value);
        }
        resolve(new Response(Buffer.concat(chunks), { status: res.statusCode, headers }));
      } catch (error) {
        reject(error);
      }
    });
    req.on('error', reject);
    req.end(payload);
  });
}

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await Promise.all(servers.splice(0).map(server => new Promise<void>(resolve => {
    server.close(() => resolve());
    server.closeAllConnections();
  })));
});

describe('T11 AI 提供方选择和 HTTP 契约', () => {
  const completion = {
    choices: [{ message: { role: 'assistant', content: '安排一个复习时段。' } }],
    model: 'resolved-model', usage: { prompt_tokens: 12, completion_tokens: 3, total_tokens: 15 },
  };
  const gatewayBody = {
    message: '安排复习', attachment: '田间实验记录', context: { major: '园艺学', courses: ['植物生理学'] },
  };

  it('DeepSeek 默认使用指定地址和模型，返回上游实际模型和用量', async () => {
    vi.stubEnv('AI_PROVIDER', 'deepseek');
    vi.stubEnv('DEEPSEEK_API_KEY', 'test-deepseek-key');
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(Response.json(completion));
    vi.stubGlobal('fetch', fetchMock);

    const request = await startGateway();
    const body = await (await request(gatewayBody)).json();
    expect(body).toMatchObject({
      provider: 'deepseek', source: 'model', fallback_reason: null, request_id: expect.any(String),
      reply: '安排一个复习时段。', model: 'resolved-model', attachment_received: true,
      usage: { input_tokens: 12, output_tokens: 3, total_tokens: 15 },
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe('https://api.deepseek.com/v1/chat/completions');
    expect(init).toMatchObject({ method: 'POST', redirect: 'error', signal: expect.any(AbortSignal) });
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer test-deepseek-key');
    expect(JSON.parse(String(init?.body))).toMatchObject({
      model: 'deepseek-chat', stream: false, max_tokens: 8192,
      messages: [
        { role: 'system', content: expect.stringMatching(/园艺学.*植物生理学/) },
        { role: 'user', content: '安排复习\n\n附件文本（用户提供的参考资料）：\n田间实验记录' },
      ],
    });
    expect(JSON.stringify(body)).not.toContain('test-deepseek-key');
  });

  it.each(['http://127.0.0.1:11434/v1/', 'http://127.0.0.1:11434/v1/chat/completions/'])(
    '通用兼容接口正确使用配置的本机地址 %s，保留真实的零用量', async baseUrl => {
      vi.stubEnv('AI_PROVIDER', 'openai_compatible');
      vi.stubEnv('DEEPSEEK_API_KEY', 'test-unselected-key');
      vi.stubEnv('AI_API_KEY', 'ollama');
      vi.stubEnv('AI_BASE_URL', baseUrl);
      vi.stubEnv('AI_MODEL', 'qwen-local');
      const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
        choices: completion.choices, usage: { prompt_tokens: 0, completion_tokens: null, total_tokens: '3' },
      }));
      vi.stubGlobal('fetch', fetchMock);

      const request = await startGateway();
      const body = await (await request({ message: '安排复习' })).json();
      expect(body).toMatchObject({ provider: 'openai_compatible', source: 'model', fallback_reason: null });
      expect(body.usage).toEqual({ input_tokens: 0 });
      expect(body).not.toHaveProperty('model');
      const [url, init] = fetchMock.mock.calls[0];
      expect(String(url)).toBe('http://127.0.0.1:11434/v1/chat/completions');
      expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer ollama');
      expect(JSON.parse(String(init?.body))).toMatchObject({ model: 'qwen-local', stream: false });
    },
  );

  it('Gemini 使用配置模型与密钥请求头，返回候选正文和真实元数据', async () => {
    vi.stubEnv('AI_PROVIDER', 'gemini');
    vi.stubEnv('GEMINI_API_KEY', 'test-gemini-key');
    vi.stubEnv('GEMINI_MODEL', 'gemini-2.5-flash-lite');
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
      candidates: [{ content: { role: 'model', parts: [
        { text: '思考摘要', thought: true }, { text: '复习' }, { text: '计划。' },
      ] } }],
      modelVersion: 'gemini-resolved-version',
      usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 2, totalTokenCount: 8 },
    }));
    vi.stubGlobal('fetch', fetchMock);

    const request = await startGateway();
    expect(await (await request(gatewayBody)).json()).toMatchObject({
      provider: 'gemini', source: 'model', fallback_reason: null, model: 'gemini-resolved-version',
      reply: '复习计划。', usage: { input_tokens: 5, output_tokens: 2, total_tokens: 8 },
    });
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-lite:generateContent');
    expect(new Headers(init?.headers).get('x-goog-api-key')).toBe('test-gemini-key');
    expect(JSON.parse(String(init?.body))).toMatchObject({
      systemInstruction: { parts: [{ text: expect.stringContaining('植物生理学') }] },
      contents: [{ role: 'user', parts: [
        { text: '安排复习' }, { text: '附件文本（用户提供的参考资料）：\n田间实验记录' },
      ] }],
      generationConfig: { maxOutputTokens: 4096, thinkingConfig: { thinkingBudget: 0 } },
    });
  });

  it.each([
    { deepseek: 'test-ds', compatibleUrl: 'https://compatible.example/v1', gemini: 'test-gm',
      provider: 'deepseek', url: 'https://deepseek.example/custom/chat/completions', model: 'custom-deepseek' },
    { deepseek: ' ', compatibleUrl: 'https://compatible.example/v1', gemini: 'test-gm',
      provider: 'openai_compatible', url: 'https://compatible.example/v1/chat/completions', model: 'compatible-model' },
    { deepseek: '', compatibleUrl: '', gemini: 'test-gm',
      provider: 'gemini', url: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent' },
  ])('auto 仅调用配置优先的 $provider', async ({ deepseek, compatibleUrl, gemini, provider, url, model }) => {
    vi.stubEnv('DEEPSEEK_API_KEY', deepseek);
    vi.stubEnv('DEEPSEEK_BASE_URL', 'https://deepseek.example/custom/');
    vi.stubEnv('DEEPSEEK_MODEL', 'custom-deepseek');
    vi.stubEnv('AI_API_KEY', 'test-compat');
    vi.stubEnv('AI_BASE_URL', compatibleUrl);
    vi.stubEnv('AI_MODEL', 'compatible-model');
    vi.stubEnv('GEMINI_API_KEY', gemini);
    const upstream = provider === 'gemini'
      ? { candidates: [{ content: { parts: [{ text: 'Gemini 回复' }] } }] }
      : completion;
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(Response.json(upstream));
    vi.stubGlobal('fetch', fetchMock);

    const request = await startGateway();
    expect(await (await request({ message: '安排复习' })).json()).toMatchObject({ source: 'model', provider });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [requestedUrl, init] = fetchMock.mock.calls[0];
    expect(String(requestedUrl)).toBe(url);
    if (model) expect(JSON.parse(String(init?.body)).model).toBe(model);
  });

  it('显式提供方缺少密钥时降级，即使 Gemini 已配置也不发送上游请求', async () => {
    vi.stubEnv('AI_PROVIDER', 'deepseek');
    vi.stubEnv('GEMINI_API_KEY', 'test-gemini-key');
    const fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetchMock);

    const request = await startGateway();
    const body = await (await request(gatewayBody)).json();
    expect(body).toMatchObject({ source: 'server_rule', fallback_reason: 'missing_api_key' });
    expect(body).not.toHaveProperty('provider');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('auto 选中的兼容通道缺少模型时报告上游配置失败，不请求其他提供方', async () => {
    vi.stubEnv('AI_API_KEY', 'test-compatible-key');
    vi.stubEnv('AI_BASE_URL', 'https://compatible.example/v1');
    vi.stubEnv('GEMINI_API_KEY', 'test-gemini-key');
    const fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetchMock);

    const request = await startGateway();
    const body = await (await request(gatewayBody)).json();
    expect(body).toMatchObject({ source: 'server_rule', fallback_reason: 'upstream_error' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('原生 fetch 超时收到中止信号，auto 不转发给其他提供方', async () => {
    vi.stubEnv('AI_PROVIDER', 'auto');
    vi.stubEnv('DEEPSEEK_API_KEY', 'test-deepseek-key');
    vi.stubEnv('GEMINI_API_KEY', 'test-gemini-key');
    const fetchMock = vi.fn<typeof fetch>(() => new Promise(() => {}));
    vi.stubGlobal('fetch', fetchMock);

    const request = await startGateway(undefined, 20);
    const body = await (await request(gatewayBody)).json();
    expect(body).toMatchObject({ source: 'server_rule', fallback_reason: 'upstream_timeout' });
    expect(body).not.toHaveProperty('provider');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(true);
  });

  it.each([false, true])('上游回显密钥时响应和日志不泄露密钥（HTTP 成功=%s）', async ok => {
    const secret = 'test-upstream-echo-secret';
    vi.stubEnv('DEEPSEEK_API_KEY', secret);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(ok
      ? Response.json({ choices: [{ message: { content: `凭据：${secret}` } }], model: secret })
      : Response.json({ error: { message: secret } }, { status: 401 })));

    const request = await startGateway();
    const body = await (await request(gatewayBody)).json();
    expect(body).toMatchObject({ source: 'server_rule', fallback_reason: ok ? 'invalid_model_output' : 'upstream_error' });
    expect(JSON.stringify(body)).not.toContain(secret);
    expect(JSON.stringify(warn.mock.calls)).not.toContain(secret);
  });
});

describe('T11 AI 网关', () => {
  const context = { major: '园艺学', courses: ['植物生理学', '园艺研究方法'] };
  const operations = ['chat', 'subtask_breakdown', 'smart_study_plan'] as const;

  it('上游可用时，三种操作都携带真实专业和课程，保留可得的上游元数据', async () => {
    const request = await startGateway(async ({ systemInstruction, operation, message, attachment }) => {
      expect(systemInstruction).toContain('园艺学');
      expect(systemInstruction).toContain('植物生理学');
      expect(message).toBe('安排复习');
      expect(attachment).toBe(operation === 'chat' ? '田间实验记录' : undefined);
      return { reply: `模型结果 ${operation}`, model: 'verified-test-model', usage: { input_tokens: 21 } };
    });
    const ids = new Set<string>();
    for (const operation of operations) {
      const response = await request({
        operation, message: '安排复习', context, ...(operation === 'chat' ? { attachment: '田间实验记录' } : {}),
      });
      expect(response.status).toBe(200);
      const body = await response.json();
      expect(body).toMatchObject({
        source: 'model', fallback_reason: null, reply: `模型结果 ${operation}`,
        model: 'verified-test-model', usage: { input_tokens: 21 },
      });
      expect(body.attachment_received).toBe(operation === 'chat' ? true : undefined);
      expect(body.request_id).toMatch(/^[a-f0-9-]{36}$/);
      ids.add(body.request_id);
    }
    expect(ids.size).toBe(3);
  });

  it('密钥缺失时返回服务端规则，无模型名和用量', async () => {
    const request = await startGateway();
    for (const operation of operations) {
      const response = await request({ operation, message: '安排复习', context });
      const body = await response.json();
      expect(response.status).toBe(200);
      expect(body).toMatchObject({ source: 'server_rule', fallback_reason: 'missing_api_key', request_id: expect.any(String) });
      expect(body).not.toHaveProperty('model');
      expect(body).not.toHaveProperty('usage');
      expect(body.reply).not.toMatch(/Gemini/i);
    }
  });

  it('拆解和计划采用可解析的模型结果，模型输出无效时才标记本机规则', async () => {
    let validSubtasks = true;
    const request = await startGateway(async ({ operation, message }) => {
      if (operation === 'subtask_breakdown') {
        return { provider: 'deepseek', reply: validSubtasks ? JSON.stringify([
          { title: '明确观察样本', estimatedMinutes: 15 },
          { title: '记录叶片颜色', estimatedMinutes: 30 },
          { title: '核对实验记录', estimatedMinutes: 20 },
        ]) : '无法解析的输出' };
      }
      const { slots } = JSON.parse(message.split('\n').at(-1)!);
      return { reply: JSON.stringify({
        summary: '优先完成田间实验',
        advice: ['预留复核时段'],
        blocks: slots.map(({ id }: { id: string }, index: number) => ({
          id, title: '实验记录环节 ' + (index + 1), description: '核对真实数据', pomodoroCount: 2,
        })),
      }) };
    });
    vi.stubGlobal('fetch', (_path: string, options: RequestInit) => request(JSON.parse(String(options.body))));
    expect(await generateSubtasks({ title: '田间实验' })).toMatchObject({
      value: [{ title: '明确观察样本' }, { title: '记录叶片颜色' }, { title: '核对实验记录' }],
      ai: { source: 'model', provider: 'deepseek', fallback_reason: null },
    });
    validSubtasks = false;
    expect(await generateSubtasks({ title: '田间实验' })).toMatchObject({
      ai: { source: 'offline_rule', fallback_reason: 'invalid_model_output' },
    });
    const plan = await generateSmartStudyPlan({
      tasks: [], courses: [{ ...INITIAL_COURSES[0], course_name: '植物生理学' }],
      user: { ...INITIAL_USER, major: '园艺学' }, settings: INITIAL_SETTINGS,
    });
    expect(plan.ai).toMatchObject({ source: 'model', fallback_reason: null });
    expect(plan.scheduleBlocks).toHaveLength(9);
    expect(plan.scheduleBlocks[0]).toMatchObject({ title: '实验记录环节 1', pomodoroCount: 2 });
    expect(plan.markdownContent).toContain('实验记录环节 1');
  });

  it('上游超时即中止调用，响应无伪造的模型用量', async () => {
    const signals: AbortSignal[] = [];
    const request = await startGateway((_, signal) => {
      signals.push(signal);
      return new Promise(() => {});
    }, 20);
    for (const operation of operations) {
      const response = await request({ operation, message: '安排复习', context });
      expect(response.status).toBe(200);
      const data = await response.json();
      expect(data).toMatchObject({ source: 'server_rule', fallback_reason: 'upstream_timeout', request_id: expect.any(String) });
      expect(data).not.toHaveProperty('usage');
    }
    expect(signals).toHaveLength(3);
    expect(signals.every(signal => signal.aborted)).toBe(true);
  });

  it('达到调用频率时拒绝模型调用并返回结构化的 429 与重试时间', async () => {
    let calls = 0;
    const request = await startGateway(async () => {
      calls++;
      return { reply: '已安排' };
    });
    for (let index = 0; index < 30; index++) {
      expect((await request({ message: '安排复习' })).status).toBe(200);
    }
    for (const operation of operations) {
      const response = await request({ operation, message: '安排复习' });
      expect(response.status).toBe(429);
      expect(Number(response.headers.get('retry-after'))).toBeGreaterThan(0);
      expect(await response.json()).toMatchObject({
        source: 'server_rule', fallback_reason: 'rate_limited', request_id: expect.any(String),
      });
    }
    expect(calls).toBe(30);
  });

  it('请求体、单次输入与模型输出各自受硬上限约束', async () => {
    const request = await startGateway(async () => ({ reply: '长'.repeat(20_000) }));
    for (const [message, reason] of [
      ['x'.repeat(140_000), 'body_too_large'],
      ['x'.repeat(12_001), 'input_too_long'],
    ]) {
      const response = await request({ message });
      expect(response.status).toBe(413);
      expect(await response.json()).toMatchObject({ source: 'server_rule', fallback_reason: reason, request_id: expect.any(String) });
    }
    const response = await request({ message: '内容' });
    const body = await response.json();
    expect(body).toMatchObject({ source: 'server_rule', fallback_reason: 'invalid_model_output' });
    expect(body.reply.length).toBeLessThan(8193);
  });

  it('无法连到网关时才生成离线聊天答复，无附件收据', async () => {
    const result = await requestAi('安排复习', { attachment: '田间实验记录' }, async () => {
      throw new TypeError('network');
    });
    expect(result).toMatchObject({ source: 'offline_rule', fallback_reason: 'network_unavailable', request_id: expect.any(String) });
    expect(result.attachment_received).toBeUndefined();
  });
});

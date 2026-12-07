import express from 'express';
import type { Server } from 'node:http';
import { request as httpRequest } from 'node:http';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAiRouter, type AiProvider } from '../../server/aiGateway';
import { requestAi } from '../../src/services/aiClient';
import { generateSubtasks } from '../../src/services/subtaskGeneratorAI';
import { generateSmartStudyPlan } from '../../src/services/smartStudyPlanAI';
import { INITIAL_COURSES, INITIAL_SETTINGS, INITIAL_USER } from '../../src/mockData';

const servers: Server[] = [];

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
  await Promise.all(servers.splice(0).map(server => new Promise<void>(resolve => {
    server.close(() => resolve());
    server.closeAllConnections();
  })));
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
        return { reply: validSubtasks ? JSON.stringify([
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
      ai: { source: 'model', fallback_reason: null },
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

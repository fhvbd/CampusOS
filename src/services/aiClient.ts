import {
  AI_CONTEXT_COURSES_MAX, AI_CONTEXT_FIELD_MAX, AI_FALLBACK_LABELS, AI_UPSTREAM_TIMEOUT_MS, buildChatRule,
} from '../lib/aiContract';
import type { AiContext, AiFallbackReason, AiMetadata, AiOperation, AiResponse } from '../lib/aiContract';
import { repository } from '../storage/repository';

interface RequestOptions {
  operation?: AiOperation;
  context?: AiContext;
  attachment?: string;
}

export function getAiContext(
  major = repository.get('user')?.major ?? '',
  courses = repository.get('courses') ?? [],
): AiContext {
  return {
    major: major.trim().slice(0, AI_CONTEXT_FIELD_MAX),
    courses: [...new Set(courses.map(course => course.course_name.trim().slice(0, AI_CONTEXT_FIELD_MAX)).filter(Boolean))]
      .slice(0, AI_CONTEXT_COURSES_MAX),
  };
}

function isAiResponse(value: unknown): value is AiResponse {
  if (!value || typeof value !== 'object') return false;
  const response = value as Partial<AiResponse>;
  return typeof response.request_id === 'string' && !!response.request_id && typeof response.reply === 'string' &&
    (response.source === 'model' ? response.fallback_reason === null
      : response.source === 'server_rule' && typeof response.fallback_reason === 'string' &&
        Object.hasOwn(AI_FALLBACK_LABELS, response.fallback_reason));
}

export async function requestAi(message: string, {
  operation = 'chat', context = getAiContext(), attachment,
}: RequestOptions = {}, transport: typeof fetch = fetch): Promise<AiResponse> {
  const aborter = new AbortController();
  const timeout = setTimeout(() => aborter.abort(), AI_UPSTREAM_TIMEOUT_MS + 4_000);
  let reason: AiFallbackReason = 'network_unavailable';
  try {
    const response = await transport('/api/ai/chat', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      cache: 'no-store', redirect: 'error', signal: aborter.signal,
      body: JSON.stringify({ operation, message, context, attachment }),
    });
    reason = 'gateway_unavailable';
    const data: unknown = await response.json();
    if (isAiResponse(data)) return data;
  } catch {
    if (aborter.signal.aborted) reason = 'client_timeout';
  } finally {
    clearTimeout(timeout);
  }
  return {
    ...(operation === 'chat' ? buildChatRule(message, context) : { reply: '' }),
    source: 'offline_rule', fallback_reason: reason,
    request_id: globalThis.crypto.randomUUID?.() ?? `local-${Date.now()}`,
  };
}

export function resolveAiTool<T>(
  response: AiResponse, parse: (reply: string) => { value: T } | null, fallback: () => T,
): { value: T; ai: AiMetadata } {
  if (response.source === 'model') {
    const parsed = parse(response.reply);
    if (parsed) {
      const { source, fallback_reason, request_id, provider, model, usage } = response;
      return { value: parsed.value, ai: { source, fallback_reason, request_id, provider, model, usage } };
    }
  }
  return {
    value: fallback(),
    ai: {
      source: 'offline_rule',
      fallback_reason: response.fallback_reason ?? 'invalid_model_output',
      request_id: response.request_id,
    },
  };
}

export function parseAiJson(reply: string): unknown {
  try {
    return JSON.parse(reply.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, '$1'));
  } catch {
    return undefined;
  }
}

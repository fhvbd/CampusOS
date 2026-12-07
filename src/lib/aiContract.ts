export const AI_INPUT_MAX = 12_000;
export const AI_ATTACHMENT_MAX = 8_000;
export const AI_REPLY_MAX = 8_192;
export const AI_UPSTREAM_TIMEOUT_MS = 8_000;
export const AI_CONTEXT_COURSES_MAX = 30;
export const AI_CONTEXT_FIELD_MAX = 120;

export const AI_OPERATIONS = [
  'chat', 'smart_study_plan', 'subtask_breakdown', 'break_suggestion', 'group_message', 'session_summary',
] as const;
export type AiOperation = typeof AI_OPERATIONS[number];
export type AiSource = 'model' | 'server_rule' | 'offline_rule';
export type AiProviderName = 'deepseek' | 'openai_compatible' | 'gemini';

export const AI_FALLBACK_LABELS = {
  missing_api_key: '服务端未配置模型密钥',
  upstream_timeout: '模型响应超时',
  upstream_error: '模型服务请求失败',
  invalid_model_output: '模型输出无法使用',
  rate_limited: '调用过于频繁，请稍后再试',
  body_too_large: '请求体超过大小限制',
  input_too_long: '单次输入超过长度限制',
  invalid_request: '请求内容无效',
  forbidden: '仅允许本机站点访问',
  network_unavailable: '无法连接 AI 服务',
  gateway_unavailable: 'AI 服务响应无效',
  client_timeout: '等待 AI 服务超时',
} as const;

export type AiFallbackReason = keyof typeof AI_FALLBACK_LABELS;
export interface AiUsage {
  input_tokens?: number;
  output_tokens?: number;
  total_tokens?: number;
}

export interface AiMetadata {
  source: AiSource;
  fallback_reason: AiFallbackReason | null;
  request_id: string;
  provider?: AiProviderName;
  model?: string;
  usage?: AiUsage;
}

export interface AiResponse extends AiMetadata {
  reply: string;
  suggested_actions?: string[];
  attachment_received?: true;
  error?: string;
}

export interface AiContext {
  major: string;
  courses: string[];
}

export function formatAiSource(meta: AiMetadata) {
  if (meta.source === 'model') {
    const tokens = meta.usage?.total_tokens;
    const breakdown = [
      meta.usage?.input_tokens === undefined ? '' : `输入 ${meta.usage.input_tokens}`,
      meta.usage?.output_tokens === undefined ? '' : `输出 ${meta.usage.output_tokens}`,
    ].filter(Boolean).join('、');
    const usage = tokens === undefined ? breakdown || '未知' : String(tokens);
    return `模型生成 · ${meta.model || '型号未知'} · Token ${usage}`;
  }
  const source = meta.source === 'server_rule' ? '服务端规则' : '本机规则';
  return meta.fallback_reason ? `${source} · ${AI_FALLBACK_LABELS[meta.fallback_reason]}` : source;
}

export function buildChatRule(message: string, context: AiContext) {
  const courses = context.courses.slice(0, 3);
  const courseLine = courses.length ? `\n\n当前课程可供参考：${courses.join('、')}。` : '';
  if (/奖学金|申报|评优/.test(message)) {
    return {
      reply: '### 校园申报准备\n以学校当期正式通知为准。先核对资格、校内截止时间和提交渠道，再整理成绩与证明材料。' + courseLine,
      suggested_actions: ['整理一份申报材料核对清单'],
    };
  }
  return {
    reply: '### 学习建议\n1. 找出当前最需要解决的一项任务。\n2. 用一个 25 分钟专注块处理最小可交付步骤。\n3. 结束时记下卡点与下一步。' + courseLine,
    suggested_actions: ['根据我的课表制定本周学习计划'],
  };
}

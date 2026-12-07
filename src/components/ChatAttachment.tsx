import { useEffect, useRef } from 'react';
import { AI_ATTACHMENT_MAX } from '../lib/aiContract';
import { readTextAttachment, TEXT_ATTACHMENT_ACCEPT } from '../services/textAttachment';

export type TextAttachment =
  | { stage: 'selected'; file: File; reading?: boolean; error?: string }
  | { stage: 'extracted' | 'included' | 'sent'; file: File; text: string; requestId?: string };

const stageLabels = {
  selected: '已选择',
  extracted: '已提取文本',
  included: '已纳入上下文',
  sent: '已发送服务端',
};

export function ChatAttachment({ attachment, onChange, sending }: {
  attachment: TextAttachment | null;
  onChange: (attachment: TextAttachment | null) => void;
  sending: boolean;
}) {
  const reading = useRef<AbortController | null>(null);
  useEffect(() => () => reading.current?.abort(), []);

  async function extract(file: File) {
    reading.current?.abort();
    const attempt = new AbortController();
    reading.current = attempt;
    onChange({ stage: 'selected', file, reading: true });
    try {
      const text = await readTextAttachment(file, attempt.signal);
      if (!attempt.signal.aborted) onChange({ stage: 'extracted', file, text });
    } catch (error) {
      if (!attempt.signal.aborted) {
        onChange({ stage: 'selected', file, error: error instanceof Error ? error.message : '文件提取失败。' });
      }
    }
  }

  return (
    <div className="mb-3 space-y-2 rounded-xl border border-slate-200 bg-white/75 p-3 text-xs text-slate-700">
      <label className="flex flex-wrap items-center gap-2 font-semibold">
        <span>选择 TXT / Markdown 附件</span>
        <input
          type="file"
          accept={TEXT_ATTACHMENT_ACCEPT}
          disabled={sending}
          onChange={event => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (file) {
              reading.current?.abort();
              onChange({ stage: 'selected', file });
            }
          }}
          className="max-w-full file:mr-2 file:rounded-md file:bg-indigo-100 file:px-2 file:py-1 file:text-indigo-800"
        />
      </label>
      {attachment && (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <span className="break-all" role="status" title={'requestId' in attachment ? attachment.requestId : undefined}>
              <strong>{stageLabels[attachment.stage]}</strong> · {attachment.file.name}
            </span>
            {attachment.stage === 'selected' ? (
              <button type="button" disabled={attachment.reading || sending} onClick={() => void extract(attachment.file)}
                className="font-bold text-indigo-700 disabled:opacity-50">
                {attachment.reading ? '正在提取…' : '提取文本'}
              </button>
            ) : attachment.stage === 'extracted' ? (
              <button type="button" disabled={sending} onClick={() => onChange({ ...attachment, stage: 'included' })}
                className="font-bold text-indigo-700 disabled:opacity-50">
                纳入本次上下文
              </button>
            ) : null}
            <button type="button" disabled={sending} onClick={() => { reading.current?.abort(); onChange(null); }}
              className="font-bold text-slate-600 disabled:opacity-50">
              {attachment.stage === 'sent' ? '关闭附件记录' : '取消附件'}
            </button>
          </div>
          {attachment.stage === 'selected' && attachment.error && <p role="alert" className="text-rose-700">{attachment.error}</p>}
          {'text' in attachment && (
            <details>
              <summary className="cursor-pointer">
                {attachment.stage === 'sent' ? '已发送内容' : '发送范围预览'} · 文件正文 {attachment.text.length} 字符（上限 {AI_ATTACHMENT_MAX}）
              </summary>
              <pre className="mt-1 max-h-36 overflow-auto whitespace-pre-wrap break-words rounded bg-slate-50 p-2">{attachment.text}</pre>
            </details>
          )}
          {attachment.stage === 'included' && <p>点击发送后，本次消息、档案专业、课程名称及上述完整正文将提交给 AI 网关。模型可用时，网关会将内容交给模型服务。</p>}
        </>
      )}
    </div>
  );
}

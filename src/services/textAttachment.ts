import { AI_ATTACHMENT_MAX } from '../lib/aiContract';

export const TEXT_ATTACHMENT_ACCEPT = '.txt,.md,.markdown';
export const TEXT_ATTACHMENT_FILE_MAX = 48_000;

export async function readTextAttachment(file: File, signal: AbortSignal): Promise<string> {
  signal.throwIfAborted();
  if (!/\.(?:txt|md|markdown)$/i.test(file.name)) throw new Error('仅支持 TXT 和 Markdown 文件。');
  if (file.size > TEXT_ATTACHMENT_FILE_MAX) throw new Error('文件超过 48 KB 上限。');
  if (file.size === 0) throw new Error('空文件，未提取到文字。');

  let abort!: () => void;
  const cancellation = new Promise<never>((_, reject) => {
    abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
  });
  let bytes: ArrayBuffer;
  try {
    bytes = await Promise.race([file.arrayBuffer(), cancellation]);
  } catch {
    signal.throwIfAborted();
    throw new Error('文件读取失败，请重新选择文件。');
  } finally {
    signal.removeEventListener('abort', abort);
  }
  signal.throwIfAborted();

  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new Error('文件编码无效，请另存为 UTF-8 后重试。');
  }
  if (/[\x00-\x08\x0B\x0C\x0E-\x1F]/.test(text)) throw new Error('文件包含无效文本字符。');
  if (!text.trim()) throw new Error('空文件，未提取到文字。');
  if (text.length > AI_ATTACHMENT_MAX) throw new Error(`文本超过 ${AI_ATTACHMENT_MAX} 字符上限。`);
  return text;
}

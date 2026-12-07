import { describe, expect, it } from 'vitest';
import { readTextAttachment, TEXT_ATTACHMENT_ACCEPT } from '../../src/services/textAttachment';

describe('TXT / Markdown 附件', () => {
  it('只开放 TXT 和 Markdown 并保留实际发送的完整文本', async () => {
    expect(TEXT_ATTACHMENT_ACCEPT).toBe('.txt,.md,.markdown');
    for (const name of ['讲义.TXT', '讲义.md', '讲义.markdown']) {
      const file = new File(['\ufeff# 讲义\r\n试验记录\r\n'], name);
      await expect(readTextAttachment(file, new AbortController().signal)).resolves.toBe('# 讲义\r\n试验记录\r\n');
    }
  });

  it.each([
    [new File([], 'empty.txt'), '空文件'],
    [new File([' \n '], 'blank.md'), '空文件'],
    [new File(['学'.repeat(16001)], 'large.md'), '超过'],
    [new File(['x'.repeat(48001)], 'large.md'), '超过'],
    [new File([new Uint8Array([0xff, 0x80])], 'broken.txt'), '编码'],
    [new File(['a\u0000b'], 'binary.txt'), '文本'],
    [new File(['伪装'], 'rejected.pdf'), '仅支持'],
    [new File(['伪装'], 'rejected.docx'), '仅支持'],
  ])('拒绝空白、超限、损坏或未开放的文件 %#', async (file, reason) => {
    await expect(readTextAttachment(file, new AbortController().signal)).rejects.toThrow(reason);
  });

  it('用于读取失败的可重试提示，取消后丢弃晚到的读取结果', async () => {
    const broken = new File(['原文'], 'broken.md');
    broken.arrayBuffer = async () => { throw new Error('read failed'); };
    await expect(readTextAttachment(broken, new AbortController().signal)).rejects.toThrow('读取失败');

    const pending = new File(['原文'], 'pending.txt');
    let finish!: (buffer: ArrayBuffer) => void;
    pending.arrayBuffer = () => new Promise(resolve => { finish = resolve; });
    const aborter = new AbortController();
    const extraction = readTextAttachment(pending, aborter.signal);
    aborter.abort();
    await expect(extraction).rejects.toMatchObject({ name: 'AbortError' });
    finish(new TextEncoder().encode('过期的结果').buffer as ArrayBuffer);
  });
});

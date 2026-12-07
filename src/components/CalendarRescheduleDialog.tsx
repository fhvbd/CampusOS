import { useRef, useState, type FormEvent } from 'react';
import { Move } from 'lucide-react';
import { DialogScope } from './DialogScope';

export function CalendarRescheduleDialog({ title, currentDate, onSave, onClose }: {
  title: string;
  currentDate: string;
  onSave: (date: string) => Promise<boolean>;
  onClose: () => void;
}) {
  const [date, setDate] = useState(currentDate);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const inFlight = useRef(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!date || inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    setFailed(false);
    try {
      if (await onSave(date)) onClose();
      else setFailed(true);
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  return (
    <DialogScope label="调整排期日期" onClose={() => { if (!inFlight.current) onClose(); }}
      overlayClassName="fixed inset-0 z-50 grid place-items-center bg-slate-900/60 p-4 backdrop-blur-md">
      <form onSubmit={submit} className="w-full max-w-md space-y-4 rounded-3xl border border-slate-200 bg-white p-5 shadow-2xl">
        <h3 className="flex items-center gap-2 font-bold text-slate-900">
          <Move className="h-4 w-4 text-indigo-600" />调整排期日期
        </h3>
        <p className="text-sm text-slate-700">{title} · 当前日期 {currentDate}</p>
        <label className="block space-y-1 text-sm font-semibold text-slate-700">
          <span>选择移动至的目标日期：</span>
          <input type="date" required data-dialog-initial-focus value={date} disabled={saving}
            onChange={event => setDate(event.target.value)}
            className="block min-h-11 w-full min-w-0 rounded-xl border border-slate-300 px-3 py-2 text-base" />
        </label>
        {failed && <p role="alert" className="text-sm text-rose-700">改期尚未保存，请重试。</p>}
        <div className="flex justify-end gap-2">
          <button type="button" disabled={saving} onClick={onClose} className="min-h-11 rounded-xl px-4 text-sm">取消</button>
          <button type="submit" disabled={saving} className="min-h-11 rounded-xl bg-indigo-700 px-4 text-sm font-semibold text-white disabled:opacity-60">
            {saving ? '正在保存…' : '确认移动排期'}
          </button>
        </div>
      </form>
    </DialogScope>
  );
}

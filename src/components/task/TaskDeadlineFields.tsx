import { Clock } from 'lucide-react';
import type { useTaskForm } from './useTaskForm';

type Deadline = ReturnType<typeof useTaskForm>['deadline'];

export function TaskDeadlineFields({ deadline }: { deadline: Deadline }) {
  const { dueDate, dueTime, hasSpecificTime, isManualTextMode, deadlineText,
    setDeadlineText, syncDeadline, getDatePreset, toggleDeadlineMode } = deadline;

  return (
    <div className="p-3.5 rounded-2xl bg-white/70 border border-slate-200/80 shadow-2xs space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-bold text-slate-700 text-xs">
          <Clock className="h-4 w-4 text-indigo-600" />
          <span>截止日期与时间 · 北京时间</span>
        </div>

        <button
          type="button"
          onClick={toggleDeadlineMode}
          className="min-h-10 text-xs text-slate-600 hover:text-indigo-600 font-medium cursor-pointer underline"
        >
          {isManualTextMode ? '返回组件选择器' : '自定义文本格式'}
        </button>
      </div>

      {isManualTextMode ? (
        <input
          type="text"
          aria-label="截止日期与时间文本"
            value={deadlineText}
          onChange={e => setDeadlineText(e.target.value)}
          placeholder="例如：2026-09-05 18:00 或 2026-09-05"
          className="w-full px-4 py-2 border border-slate-200 rounded-xl bg-white font-mono text-base text-slate-800 sm:text-xs"
        />
      ) : (
        <div className="space-y-2.5">
          {/* 选择日期 */}
          <div>
            <div className="flex items-center justify-between mb-1">
              <span className="text-[11px] font-bold text-slate-600">截止日期</span>
              {/* 快捷日期 */}
              <div className="flex flex-wrap items-center gap-1 text-xs">
                <button
                  type="button"
                  onClick={() => syncDeadline(getDatePreset('today'), dueTime, hasSpecificTime)}
                  className={`px-2 py-2 sm:py-0.5 rounded-md font-bold transition-all cursor-pointer ${
                    dueDate === getDatePreset('today') ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  今天
                </button>
                <button
                  type="button"
                  onClick={() => syncDeadline(getDatePreset('tomorrow'), dueTime, hasSpecificTime)}
                  className={`px-2 py-2 sm:py-0.5 rounded-md font-bold transition-all cursor-pointer ${
                    dueDate === getDatePreset('tomorrow') ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  明天
                </button>
                <button
                  type="button"
                  onClick={() => syncDeadline(getDatePreset('friday'), dueTime, hasSpecificTime)}
                  className={`px-2 py-2 sm:py-0.5 rounded-md font-bold transition-all cursor-pointer ${
                    dueDate === getDatePreset('friday') ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  周五
                </button>
                <button
                  type="button"
                  onClick={() => syncDeadline(getDatePreset('monday'), dueTime, hasSpecificTime)}
                  className={`px-2 py-2 sm:py-0.5 rounded-md font-bold transition-all cursor-pointer ${
                    dueDate === getDatePreset('monday') ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  下周一
                </button>
              </div>
            </div>

            <input
              type="date"
              aria-label="截止日期"
              required
              value={dueDate}
              onChange={e => syncDeadline(e.target.value, dueTime, hasSpecificTime)}
              className="min-h-11 w-full min-w-0 px-3.5 py-2 border border-slate-200 rounded-xl bg-white font-mono font-medium text-slate-800 text-base sm:text-xs shadow-2xs cursor-pointer"
            />
          </div>

          {/* 可选的具体时点 */}
          <div className="pt-1 border-t border-slate-100 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="flex items-center gap-1.5 text-[11px] font-bold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={hasSpecificTime}
                  onChange={e => syncDeadline(dueDate, dueTime || '22:00', e.target.checked)}
                  className="rounded text-indigo-600 focus:ring-indigo-500 cursor-pointer h-3.5 w-3.5"
                />
                <span>指定具体截止时点</span>
              </label>

              {!hasSpecificTime && (
                <span className="text-[10px] text-slate-400 font-medium">默认全天 (23:59 截止)</span>
              )}
            </div>

            {hasSpecificTime && (
              <div className="p-2.5 rounded-xl bg-indigo-50/60 border border-indigo-100 space-y-2 animate-in fade-in duration-150">
                <div className="flex items-center gap-2">
                  <span className="text-[11px] font-bold text-slate-600 shrink-0">精确时分：</span>
                  <input
                    type="time"
                    aria-label="截止时间"
                    required
                    value={dueTime}
                    onChange={e => syncDeadline(dueDate, e.target.value, true)}
                    className="min-h-11 min-w-0 flex-1 px-3 py-1.5 border border-indigo-200 rounded-xl bg-white font-mono font-bold text-indigo-900 text-base sm:text-xs shadow-2xs cursor-pointer"
                  />
                </div>

                {/* 快捷时段 */}
                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                  <span className="text-[10px] text-slate-400 font-bold shrink-0">快捷时段:</span>
                  {[
                    { label: '08:00 (早课前)', time: '08:00' },
                    { label: '12:00 (正午)', time: '12:00' },
                    { label: '18:00 (课后傍晚)', time: '18:00' },
                    { label: '21:30 (晚自习)', time: '21:30' },
                    { label: '23:59 (深夜压哨)', time: '23:59' },
                  ].map(preset => (
                    <button
                      key={preset.time}
                      type="button"
                      onClick={() => syncDeadline(dueDate, preset.time, true)}
                      className={`px-2 py-2 sm:py-0.5 rounded-lg text-[10px] font-bold transition-all cursor-pointer border ${
                        dueTime === preset.time
                          ? 'bg-indigo-600 text-white border-indigo-600 shadow-2xs'
                          : 'bg-white text-slate-600 border-indigo-100 hover:bg-indigo-50'
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* 截止时间预览 */}
          <div className="flex items-center justify-between px-2.5 py-1.5 rounded-xl bg-slate-50 border border-slate-200/60 text-[11px]">
            <span className="text-slate-500 font-medium">最终生效截止时间：</span>
            <span className="font-mono font-bold text-indigo-700 bg-indigo-50 px-2 py-2 sm:py-0.5 rounded-md border border-indigo-100">
              {dueDate} {hasSpecificTime ? dueTime : '23:59'}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}

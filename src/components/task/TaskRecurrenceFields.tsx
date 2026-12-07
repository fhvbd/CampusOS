import { Repeat } from 'lucide-react';
import { calculateNextDeadline } from '../../lib/recurringTasks';
import type { useTaskForm } from './useTaskForm';

type Recurrence = ReturnType<typeof useTaskForm>['recurrence'];

export function TaskRecurrenceFields({ recurrence, deadline }: { recurrence: Recurrence; deadline: string }) {
  const { isRecurring, setIsRecurring, recurrencePattern, setRecurrencePattern,
    recurrenceInterval, setRecurrenceInterval, recurrenceDaysOfWeek, setRecurrenceDaysOfWeek } = recurrence;

  return (
    <div className="p-3.5 rounded-2xl bg-white/70 border border-slate-200/80 shadow-2xs space-y-3">
      <div className="flex items-center justify-between">
        <label className="flex items-center gap-2 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={isRecurring}
            onChange={e => setIsRecurring(e.target.checked)}
            className="rounded text-indigo-600 focus:ring-indigo-500 cursor-pointer h-4 w-4"
          />
          <div className="flex items-center gap-1.5">
            <Repeat className={`h-4 w-4 ${isRecurring ? 'text-teal-600' : 'text-slate-400'}`} />
            <span className="font-black text-slate-800 text-xs">
              设为周期循环任务 / 习惯打卡
            </span>
          </div>
        </label>

        {isRecurring && (
          <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-teal-500/15 text-teal-700 border border-teal-500/25">
            已开启自动循环
          </span>
        )}
      </div>

      {isRecurring && (
        <div className="pt-2 border-t border-slate-100 space-y-3 animate-in fade-in duration-200">
          {/* 重复频率 */}
          <div>
            <div className="text-[11px] font-bold text-slate-600 mb-1.5 flex items-center justify-between">
              <span>重复频次 (Frequency)</span>
              <span className="text-[10px] text-slate-400">完成打卡后自动顺延生成下期待办</span>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                aria-pressed={recurrencePattern === 'daily'}
                onClick={() => setRecurrencePattern('daily')}
                className={`p-2 rounded-xl text-xs font-bold transition-all border flex flex-col items-center gap-1 cursor-pointer ${
                  recurrencePattern === 'daily'
                    ? 'bg-teal-600 text-white border-teal-600 shadow-xs'
                    : 'bg-white hover:bg-slate-50 text-slate-700 border-slate-200'
                }`}
              >
                <span className="font-black">每天 (Daily)</span>
                <span className={`text-[10px] ${recurrencePattern === 'daily' ? 'text-teal-100' : 'text-slate-400'}`}>
                  单词/晨读/自习
                </span>
              </button>

              <button
                type="button"
                aria-pressed={recurrencePattern === 'weekly'}
                onClick={() => setRecurrencePattern('weekly')}
                className={`p-2 rounded-xl text-xs font-bold transition-all border flex flex-col items-center gap-1 cursor-pointer ${
                  recurrencePattern === 'weekly'
                    ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                    : 'bg-white hover:bg-slate-50 text-slate-700 border-slate-200'
                }`}
              >
                <span className="font-black">每周 (Weekly)</span>
                <span className={`text-[10px] ${recurrencePattern === 'weekly' ? 'text-indigo-100' : 'text-slate-400'}`}>
                  周常作业/组会预习
                </span>
              </button>

              <button
                type="button"
                aria-pressed={recurrencePattern === 'monthly'}
                onClick={() => setRecurrencePattern('monthly')}
                className={`p-2 rounded-xl text-xs font-bold transition-all border flex flex-col items-center gap-1 cursor-pointer ${
                  recurrencePattern === 'monthly'
                    ? 'bg-purple-600 text-white border-purple-600 shadow-xs'
                    : 'bg-white hover:bg-slate-50 text-slate-700 border-slate-200'
                }`}
              >
                <span className="font-black">每月 (Monthly)</span>
                <span className={`text-[10px] ${recurrencePattern === 'monthly' ? 'text-purple-100' : 'text-slate-400'}`}>
                  月考复盘/图书续借
                </span>
              </button>
            </div>
          </div>

          {/* 重复间隔 */}
          <div className="flex items-center justify-between text-xs pt-1">
            <span className="font-bold text-slate-600 text-[11px]">
              循环间隔周期：
            </span>
            <div className="flex items-center gap-2">
              <span className="text-[11px] text-slate-500 font-medium">每隔</span>
              <select
                value={recurrenceInterval}
                onChange={e => setRecurrenceInterval(parseInt(e.target.value, 10))}
                className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-xs font-bold font-mono text-slate-800"
              >
                <option value={1}>1</option>
                <option value={2}>2</option>
                <option value={3}>3</option>
                <option value={4}>4</option>
              </select>
              <span className="text-[11px] text-slate-500 font-medium">
                {recurrencePattern === 'daily' ? '天' : recurrencePattern === 'weekly' ? '周' : '个月'}
              </span>
            </div>
          </div>

          {/* 按周重复时选择星期 */}
          {recurrencePattern === 'weekly' && (
            <div className="pt-2 border-t border-slate-100">
              <div className="text-[11px] font-bold text-slate-600 mb-1.5 flex items-center justify-between">
                <span>重复星期 (可选指定特定日)：</span>
                <span className="text-[10px] text-slate-400">默认顺延 +7 天</span>
              </div>
              <div className="flex items-center gap-1.5 flex-wrap">
                {[
                  { day: 1, label: '一' },
                  { day: 2, label: '二' },
                  { day: 3, label: '三' },
                  { day: 4, label: '四' },
                  { day: 5, label: '五' },
                  { day: 6, label: '六' },
                  { day: 7, label: '日' }
                ].map(d => {
                  const isSelected = recurrenceDaysOfWeek.includes(d.day);
                  return (
                    <button
                      key={d.day}
                      type="button"
                      onClick={() => {
                        if (isSelected) {
                          setRecurrenceDaysOfWeek(prev => prev.filter(x => x !== d.day));
                        } else {
                          setRecurrenceDaysOfWeek(prev => [...prev, d.day].sort());
                        }
                      }}
                      className={`h-7 w-7 rounded-lg text-[11px] font-black transition-all cursor-pointer border ${
                        isSelected
                          ? 'bg-indigo-600 text-white border-indigo-600 shadow-2xs'
                          : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {d.label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* 下次截止日期预览 */}
          <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-teal-50/80 border border-teal-200/60 text-[11px]">
            <span className="text-teal-800 font-medium flex items-center gap-1">
              <Repeat className="h-3.5 w-3.5 text-teal-600" />
              <span>下次循环截止时间预计：</span>
            </span>
            <span className="font-mono font-bold text-teal-900 bg-white px-2 py-0.5 rounded-md border border-teal-200 shadow-2xs">
              {calculateNextDeadline(
                deadline,
                recurrencePattern,
                recurrenceInterval,
                recurrenceDaysOfWeek
              )}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}

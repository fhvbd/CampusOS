import { X, Sparkles, Plus, Trash2, Check, RefreshCw, ListTodo } from 'lucide-react';
import { formatAiSource } from '../../lib/aiContract';
import type { useTaskSubtasks } from './useTaskSubtasks';

export function TaskSubtaskFields({ editor }: { editor: ReturnType<typeof useTaskSubtasks> }) {
  const { subtasks, newSubtaskTitle, setNewSubtaskTitle, isGeneratingSubtasks, subtaskSource,
    proposedSubtasks, setProposedSubtasks, handleAddSubtask, handleToggleSubtask, handleDeleteSubtask,
    handleGenerateSubtasks, handleToggleProposedSubtask, handleImportProposedSubtasks } = editor;

  return (
    <div className="space-y-3 pt-3 border-t border-white/60">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ListTodo className="h-4 w-4 text-indigo-600" />
          <label className="font-bold text-slate-800 text-sm">
            子任务拆解与执行步骤
          </label>
          {subtasks.length > 0 && (
            <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-700 border border-indigo-500/20">
              {subtasks.filter(s => s.is_completed).length}/{subtasks.length} 已完成
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={handleGenerateSubtasks}
          disabled={isGeneratingSubtasks}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold text-indigo-700 hover:text-white bg-indigo-50/90 hover:bg-indigo-600 border border-indigo-200/80 shadow-2xs transition-all cursor-pointer whitespace-nowrap shrink-0 active:scale-95 disabled:opacity-60"
          title="按待办标题与说明推荐 3–5 个执行步骤"
        >
          {isGeneratingSubtasks ? (
            <>
              <RefreshCw className="h-3.5 w-3.5 animate-spin" />
              <span>AI 拆解中...</span>
            </>
          ) : (
            <>
              <Sparkles className="h-3.5 w-3.5 text-indigo-600 group-hover:text-white" />
              <span>AI 智能拆解</span>
            </>
          )}
        </button>
      </div>

      {/* 可选的 AI 子任务建议 */}
      {proposedSubtasks.length > 0 && (
        <div className="p-3.5 rounded-2xl bg-indigo-50/75 border border-indigo-200/90 shadow-xs space-y-2.5 animate-in fade-in duration-200">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-black text-indigo-950">
              <Sparkles className="h-3.5 w-3.5 text-indigo-600" />
              <span>建议拆解步骤{ subtaskSource && <small className="ml-2" title={subtaskSource.request_id}>{formatAiSource(subtaskSource)}</small> }</span>
            </div>
            <button
              type="button"
              onClick={() => setProposedSubtasks([])}
              className="text-slate-400 hover:text-slate-600 p-0.5 rounded-lg cursor-pointer"
              title="关闭建议面板"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="space-y-1.5">
            {proposedSubtasks.map((prop, idx) => (
              <div
                key={prop.id}
                onClick={() => handleToggleProposedSubtask(prop.id)}
                className={`flex items-center justify-between gap-2.5 p-2 rounded-xl border transition-all cursor-pointer ${
                  prop.selected
                    ? 'bg-white border-indigo-300 text-slate-800 shadow-2xs'
                    : 'bg-white/50 border-slate-200/70 text-slate-400'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  <div
                    className={`h-4 w-4 rounded flex items-center justify-center shrink-0 border transition-colors ${
                      prop.selected
                        ? 'bg-indigo-600 border-indigo-600 text-white'
                        : 'bg-white border-slate-300'
                    }`}
                  >
                    {prop.selected && <Check className="h-3 w-3 stroke-[3]" />}
                  </div>
                  <span className="text-xs font-semibold truncate">
                    {idx + 1}. {prop.title}
                  </span>
                </div>

                <span className="text-[10px] font-mono font-bold text-indigo-600 bg-indigo-50 px-2 py-0.5 rounded-md border border-indigo-100 tabular-nums shrink-0">
                  预计 {prop.estimatedMinutes}m
                </span>
              </div>
            ))}
          </div>

          <div className="flex items-center justify-between pt-1">
            <button
              type="button"
              onClick={handleGenerateSubtasks}
              disabled={isGeneratingSubtasks}
              className="inline-flex items-center gap-1 text-[11px] font-bold text-indigo-600 hover:text-indigo-800 cursor-pointer"
            >
              <RefreshCw className={`h-3 w-3 ${isGeneratingSubtasks ? 'animate-spin' : ''}`} />
              <span>换一批拆解方案</span>
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setProposedSubtasks([])}
                className="px-2.5 py-1 rounded-lg text-xs font-bold text-slate-500 hover:bg-white/70 cursor-pointer"
              >
                取消
              </button>
              <button
                type="button"
                onClick={handleImportProposedSubtasks}
                className="inline-flex items-center gap-1 px-3 py-1 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black shadow-2xs transition-all cursor-pointer active:scale-95"
              >
                <Check className="h-3.5 w-3.5" />
                <span>
                  导入选中 ({proposedSubtasks.filter(p => p.selected).length} 项)
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 子任务完成进度 */}
      {subtasks.length > 0 && (
        <div className="space-y-1">
          <div className="w-full bg-slate-200/80 h-1.5 rounded-full overflow-hidden">
            <div
              className="h-full bg-linear-to-r from-indigo-500 to-purple-600 rounded-full transition-all duration-300"
              style={{
                width: `${Math.round(
                  (subtasks.filter(s => s.is_completed).length / subtasks.length) * 100
                )}%`,
              }}
            />
          </div>
        </div>
      )}

      {/* 子任务列表 */}
      {subtasks.length > 0 && (
        <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
          {subtasks.map((st) => (
            <div
              key={st.id}
              className={`group flex items-center justify-between gap-2.5 p-2.5 rounded-2xl border transition-all ${
                st.is_completed
                  ? 'bg-slate-50/70 border-slate-200/70 text-slate-400'
                  : 'bg-white/80 border-white/90 text-slate-800 hover:border-indigo-200 shadow-2xs'
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                <button
                  type="button"
                  onClick={() => handleToggleSubtask(st.id)}
                  className={`h-4.5 w-4.5 rounded-md flex items-center justify-center shrink-0 border transition-all cursor-pointer ${
                    st.is_completed
                      ? 'bg-indigo-600 border-indigo-600 text-white shadow-2xs'
                      : 'border-slate-300 bg-white hover:border-indigo-400'
                  }`}
                  title={st.is_completed ? '标记为未完成' : '标记为已完成'}
                >
                  {st.is_completed && <Check className="h-3 w-3 stroke-[3]" />}
                </button>

                <span
                  className={`text-xs font-semibold truncate transition-all ${
                    st.is_completed ? 'line-through text-slate-400' : 'text-slate-800'
                  }`}
                >
                  {st.title}
                </span>
              </div>

              <button
                type="button"
                onClick={() => handleDeleteSubtask(st.id)}
                className="p-1 rounded-lg text-slate-300 hover:text-rose-600 hover:bg-rose-50 transition-colors opacity-0 group-hover:opacity-100 cursor-pointer"
                title="删除此步骤"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* 手工添加子任务 */}
      <div className="flex items-center gap-2">
        <input
          type="text"
          value={newSubtaskTitle}
          onChange={e => setNewSubtaskTitle(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter') {
              e.preventDefault();
              handleAddSubtask();
            }
          }}
          placeholder="输入子步骤并按回车（如：数据收集、草图绘制...）"
          aria-label="新子任务"
          className="min-w-0 flex-1 px-3.5 py-2 text-base sm:text-xs border border-white/90 rounded-xl bg-white/70 backdrop-blur-md focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-indigo-500 shadow-2xs font-medium text-slate-900 placeholder:text-slate-400"
        />
        <button
          type="button"
          onClick={() => handleAddSubtask()}
          disabled={!newSubtaskTitle.trim()}
          className="px-3.5 py-2 rounded-xl bg-indigo-50 hover:bg-indigo-100 active:scale-95 text-indigo-700 text-xs font-black transition-all cursor-pointer border border-indigo-200/80 shadow-2xs disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1 shrink-0"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>添加步骤</span>
        </button>
      </div>
    </div>
  );
}

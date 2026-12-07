import { useState } from 'react';
import type { Course, SubTask, Task } from '../../types';
import type { AiMetadata } from '../../lib/aiContract';
import { generateSubtasks, type ProposedSubTaskItem } from '../../services/subtaskGeneratorAI';

export function useTaskSubtasks(task: Task | null | undefined, formData: Partial<Task>, courses: Course[],
  showNotice: (message: string) => void) {
  const [subtasks, setSubtasks] = useState<SubTask[]>(task?.subtasks || []);
  const [newSubtaskTitle, setNewSubtaskTitle] = useState<string>('');
  const [isGeneratingSubtasks, setIsGeneratingSubtasks] = useState<boolean>(false);
  const [subtaskSource, setSubtaskSource] = useState<AiMetadata | null>(null);
  const [proposedSubtasks, setProposedSubtasks] = useState<ProposedSubTaskItem[]>([]);

  const handleAddSubtask = () => {
    const title = newSubtaskTitle.trim();
    if (!title) return;
    const item: SubTask = {
      id: `st_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      title,
      is_completed: false,
      created_at: new Date().toISOString(),
    };
    setSubtasks(prev => [...prev, item]);
    setNewSubtaskTitle('');
  };

  const handleToggleSubtask = (id: string) => {
    setSubtasks(prev =>
      prev.map(st => (st.id === id ? { ...st, is_completed: !st.is_completed } : st))
    );
  };

  const handleDeleteSubtask = (id: string) => {
    setSubtasks(prev => prev.filter(st => st.id !== id));
  };

  // 生成建议后由用户选择导入。
  const handleGenerateSubtasks = async () => {
    const currentTitle = (formData.title || '').trim();
    if (!currentTitle) {
      showNotice('请先输入待办事项标题，以便 AI 精准分析拆解步骤');
      return;
    }
    if (isGeneratingSubtasks) return;
    setIsGeneratingSubtasks(true);
    try {
      const linkedCourseName =
        courses.find(c => c.id === formData.course_id)?.course_name ||
        formData.course_name;
      const result = await generateSubtasks({
        title: currentTitle,
        description: formData.description || '',
        category: formData.category,
        courseName: linkedCourseName,
      });
      setProposedSubtasks(result.value);
      setSubtaskSource(result.ai);
    } catch (e) {
      console.error('Failed to generate subtasks:', e);
      showNotice('智能拆解请求超时，请重试');
    } finally {
      setIsGeneratingSubtasks(false);
    }
  };

  const handleToggleProposedSubtask = (id: string) => {
    setProposedSubtasks(prev =>
      prev.map(item => (item.id === id ? { ...item, selected: !item.selected } : item))
    );
  };

  const handleImportProposedSubtasks = () => {
    const selectedItems = proposedSubtasks.filter(p => p.selected);
    if (selectedItems.length === 0) {
      showNotice('请至少勾选 1 项要导入的子步骤');
      return;
    }

    const existingTitles = new Set(subtasks.map(s => s.title.trim()));
    const newItems: SubTask[] = selectedItems
      .map((p, idx) => ({
        id: `st_ai_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 5)}`,
        title: `${p.title} (约${p.estimatedMinutes}m)`,
        is_completed: false,
        created_at: new Date().toISOString(),
      }))
      .filter(item => !existingTitles.has(item.title));

    setSubtasks(prev => [...prev, ...newItems]);
    setProposedSubtasks([]);
    showNotice(`✨ 已成功导入 ${newItems.length} 项 AI 拆解执行步骤！`);
  };

  return { subtasks, setSubtasks, newSubtaskTitle, setNewSubtaskTitle, isGeneratingSubtasks,
    subtaskSource, proposedSubtasks, setProposedSubtasks, handleAddSubtask, handleToggleSubtask,
    handleDeleteSubtask, handleGenerateSubtasks, handleToggleProposedSubtask, handleImportProposedSubtasks };
}

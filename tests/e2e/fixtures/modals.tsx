import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { CourseModal } from '../../../src/components/CourseModal';
import { SearchModal } from '../../../src/components/SearchModal';
import { TaskModal } from '../../../src/components/TaskModal';
import { INITIAL_COURSES, INITIAL_TASKS } from '../../../src/mockData';
import '../../../src/index.css';

function Fixture() {
  const [mode, setMode] = useState('closed');
  const [savedDeadline, setSavedDeadline] = useState('');
  const close = () => setMode('closed');
  const noop = () => {};
  const switchButton = (value: string) => (
    <button key={value} id={value} onClick={() => setMode(value)}>{value}</button>
  );
  return <>
    {['course-new', 'course-a', 'course-b', 'task-new', 'task-a', 'task-b', 'search', 'closed'].map(switchButton)}
    <output aria-label="保存的截止日期">{savedDeadline}</output>
    <CourseModal isOpen={mode.startsWith('course-')} onClose={close} onSave={noop}
      course={mode === 'course-a' ? INITIAL_COURSES[0] : mode === 'course-b' ? INITIAL_COURSES[1] : null} />
    <TaskModal isOpen={mode.startsWith('task-')} onClose={close} onSave={task => setSavedDeadline(task.deadline)} courses={INITIAL_COURSES}
      task={mode === 'task-a' ? INITIAL_TASKS[0] : mode === 'task-b' ? INITIAL_TASKS[1] : null} />
    <SearchModal isOpen={mode === 'search'} onClose={close} courses={INITIAL_COURSES} tasks={INITIAL_TASKS}
      notices={[]} onSelectCourse={noop} onSelectNotice={noop} onAskAI={noop} />
  </>;
}

createRoot(document.getElementById('root')!).render(<Fixture />);

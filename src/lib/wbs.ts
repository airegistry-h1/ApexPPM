import { Project, ResourceProfile, TaskItem } from '../types/ppm';
import { computeTaskEndDate, TODAY_ISO } from './dates';

export const getNextProgramWbs = (
  projects: Project[],
  tasks: TaskItem[],
  targetProjectId: string,
  excludeTaskId: string | null = null
): string => {
  const targetPrj = projects.find(p => p.id === targetProjectId);
  if (!targetPrj) return '1.1';

  const siblingProjects = projects.filter(p => p.programId === targetPrj.programId);
  const rankInProgram = siblingProjects.findIndex(p => p.id === targetProjectId) + 1;
  const codeNumMatch = (targetPrj.code || '').match(/(\d+)$/);
  const majorPrefix = codeNumMatch ? parseInt(codeNumMatch[1], 10) : Math.max(1, rankInProgram);

  const existingPrjTasks = tasks.filter(
    t => (t.projectId === targetProjectId || t.projectId === targetPrj.code) && t.id !== excludeTaskId
  );

  let maxMinor = 0;
  existingPrjTasks.forEach(t => {
    const parts = (t.wbs || '').trim().split('.');
    if (parts.length === 2 && Number(parts[0]) === majorPrefix) {
      const minor = parseInt(parts[1], 10);
      if (!isNaN(minor) && minor > maxMinor) maxMinor = minor;
    }
  });

  return `${majorPrefix}.${maxMinor + 1}`;
};

export const insertTaskWithCascade = (
  tasks: TaskItem[],
  resources: ResourceProfile[],
  anchorTaskId: string,
  position: 'above' | 'below' | 'subtask',
  holidaySet: Set<string>
): { tasks: TaskItem[]; newTaskId: string | null } => {
  const anchorIndex = tasks.findIndex(t => t.id === anchorTaskId);
  const anchorTask = tasks[anchorIndex];
  if (!anchorTask) return { tasks, newTaskId: null };

  const newTaskId = 'tsk-' + Date.now();
  const projectId = anchorTask.projectId;
  const anchorParts = (anchorTask.wbs || '').trim().split('.');

  let parentPrefix = '';
  let newSeq = 1;
  let depth = 1;

  if (position === 'subtask') {
    parentPrefix = anchorTask.wbs.trim();
    depth = anchorParts.length + 1;
    const existingChildren = tasks.filter(t => {
      if (t.projectId !== projectId) return false;
      const p = (t.wbs || '').trim().split('.');
      return p.length === depth && p.slice(0, -1).join('.') === parentPrefix;
    });
    let maxChildSeq = 0;
    existingChildren.forEach(c => {
      const cSeq = parseInt((c.wbs || '').split('.').pop() || '0', 10);
      if (!isNaN(cSeq) && cSeq > maxChildSeq) maxChildSeq = cSeq;
    });
    newSeq = maxChildSeq + 1;
  } else {
    parentPrefix = anchorParts.slice(0, -1).join('.');
    depth = anchorParts.length;
    const anchorSeq = parseInt(anchorParts[anchorParts.length - 1] || '1', 10);
    newSeq = position === 'above' ? anchorSeq : anchorSeq + 1;
  }

  const newWbs = parentPrefix ? `${parentPrefix}.${newSeq}` : `${newSeq}`;

  const renumberedTasks =
    position === 'subtask'
      ? [...tasks]
      : tasks.map(t => {
          if (t.projectId !== projectId) return t;
          const parts = (t.wbs || '').trim().split('.');
          if (parts.length < depth) return t;

          const tParent = parts.slice(0, depth - 1).join('.');
          if (tParent !== parentPrefix) return t;

          const tSeq = parseInt(parts[depth - 1], 10);
          if (!isNaN(tSeq) && tSeq >= newSeq) {
            parts[depth - 1] = String(tSeq + 1);
            return { ...t, wbs: parts.join('.') };
          }
          return t;
        });

  const prevSiblingWbs = parentPrefix ? `${parentPrefix}.${newSeq - 1}` : `${newSeq - 1}`;
  const nextSiblingWbs = parentPrefix ? `${parentPrefix}.${newSeq + 1}` : `${newSeq + 1}`;

  const prevSibling =
    newSeq > 1
      ? renumberedTasks.find(t => t.projectId === projectId && (t.wbs || '').trim() === prevSiblingWbs)
      : null;

  const splicedTasks = renumberedTasks.map(t => {
    if (
      position !== 'subtask' &&
      t.projectId === projectId &&
      (t.wbs || '').trim() === nextSiblingWbs &&
      prevSibling
    ) {
      const hadLinkToPrev = (t.predecessors || []).some(
        p => p.id === prevSibling.id && p.type === 'FS'
      );
      if (hadLinkToPrev) {
        return {
          ...t,
          predecessors: t.predecessors.map(p =>
            p.id === prevSibling.id && p.type === 'FS' ? { ...p, id: newTaskId } : p
          )
        };
      }
    }
    return t;
  });

  const defaultRes = resources[0]?.name || 'Lead';
  const defaultDailyH = resources[0]?.dailyHours || 8;
  const baseStart = prevSibling
    ? prevSibling.endDate || prevSibling.startDate || TODAY_ISO
    : anchorTask.startDate || TODAY_ISO;
  const baseEnd = computeTaskEndDate(baseStart, 1, 'working', holidaySet);

  const newTask: TaskItem = {
    id: newTaskId,
    projectId,
    itemType: 'Task',
    wbs: newWbs,
    name: '',
    description: '',
    startDate: baseStart,
    endDate: baseEnd,
    duration: 1,
    durationMode: 'working',
    predecessors: prevSibling ? [{ id: prevSibling.id, type: 'FS', lag: 0 }] : [],
    assignments: [{ name: defaultRes, allocation: 100, dailyHours: defaultDailyH }],
    resource: defaultRes,
    allocation: 100,
    status: 'To Do',
    done: false,
    pv: 5000,
    ac: 0
  };

  let insertIdx = position === 'above' ? anchorIndex : anchorIndex + 1;
  if (position !== 'above') {
    const childPrefix = anchorTask.wbs.trim() + '.';
    while (
      insertIdx < splicedTasks.length &&
      splicedTasks[insertIdx].projectId === projectId &&
      (splicedTasks[insertIdx].wbs || '').trim().startsWith(childPrefix)
    ) {
      insertIdx++;
    }
  }

  const finalTasks = [...splicedTasks];
  finalTasks.splice(insertIdx, 0, newTask);
  return { tasks: finalTasks, newTaskId };
};

export const resequenceProjectWbsList = (
  projects: Project[],
  tasks: TaskItem[],
  projectId: string
): TaskItem[] => {
  const targetPrj = projects.find(p => p.id === projectId);
  if (!targetPrj) return tasks;
  const siblingProjects = projects.filter(p => p.programId === targetPrj.programId);
  const rankInProgram = siblingProjects.findIndex(p => p.id === projectId) + 1;
  const codeNumMatch = (targetPrj.code || '').match(/(\d+)$/);
  const majorPrefix = codeNumMatch ? parseInt(codeNumMatch[1], 10) : Math.max(1, rankInProgram);

  const prjTasks = tasks.filter(t => t.projectId === projectId);
  const remap: Record<string, string> = {};
  let topCounter = 0;

  prjTasks.forEach(t => {
    const parts = (t.wbs || '').trim().split('.');
    if (parts.length <= 2) {
      topCounter++;
      remap[t.wbs.trim()] = `${majorPrefix}.${topCounter}`;
    }
  });

  return tasks.map(t => {
    if (t.projectId !== projectId) return t;
    const currentWbs = (t.wbs || '').trim();
    if (remap[currentWbs]) return { ...t, wbs: remap[currentWbs] };

    const matchedOldParent = Object.keys(remap)
      .sort((a, b) => b.length - a.length)
      .find(oldP => currentWbs.startsWith(oldP + '.'));
    if (matchedOldParent) {
      return { ...t, wbs: remap[matchedOldParent] + currentWbs.slice(matchedOldParent.length) };
    }
    return t;
  });
};

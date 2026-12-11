import { ComputedTask, TaskItem } from '../types/ppm';
import {
  addDaysISO,
  addWorkingDaysISO,
  computeTaskEndDate,
  diffDaysISO,
  isWorkingDay,
  TODAY_ISO
} from './dates';

export interface CpmResult {
  tasks: ComputedTask[];
  anchorDate: string;
  totalSpanDays: number;
  criticalCount: number;
  rawMap: Record<string, ComputedTask>;
}

export const computeCpmSchedule = (
  allTasks: TaskItem[],
  visibleTasks: TaskItem[],
  activeHolidaySet: Set<string>
): CpmResult => {
  if (visibleTasks.length === 0) {
    return { tasks: [], anchorDate: TODAY_ISO, totalSpanDays: 105, criticalCount: 0, rawMap: {} };
  }

  const taskMap: Record<string, ComputedTask> = {};
  allTasks.forEach(t => {
    const isMilestone = t.itemType === 'Milestone' || Number(t.duration) === 0;
    const dur = isMilestone ? 0 : Math.max(0.01, Number(t.duration || 1));
    const dMode = t.durationMode || 'working';
    const sDate = t.startDate || TODAY_ISO;
    const eDate = isMilestone ? sDate : computeTaskEndDate(sDate, dur, dMode, activeHolidaySet);

    taskMap[t.id] = {
      ...t,
      itemType: t.itemType || (isMilestone ? 'Milestone' : 'Task'),
      duration: dur,
      durationMode: dMode,
      assignments: t.assignments || [
        { name: t.resource || 'Lead', allocation: Number(t.allocation || 100), dailyHours: 8 }
      ],
      predecessors: t.predecessors || [],
      esDate: sDate,
      efDate: eDate,
      es: 0,
      ef: 0,
      ls: 0,
      lf: 0,
      calendarSpan: 0,
      float: 0,
      isCritical: false
    };
  });

  // Forward Pass
  let changed = true;
  let passes = 0;
  while (changed && passes < 30) {
    changed = false;
    passes++;
    Object.values(taskMap).forEach(t => {
      if (t.itemType !== 'Summary' && t.predecessors && t.predecessors.length > 0) {
        let latestReqStart = t.esDate;
        t.predecessors.forEach(predRef => {
          const pred = taskMap[predRef.id];
          if (!pred) return;
          const dep = predRef.type || 'FS';
          const lag = Number(predRef.lag || 0);
          let candidateStart = t.esDate;

          if (dep === 'FS') candidateStart = addDaysISO(pred.efDate, lag);
          else if (dep === 'SS') candidateStart = addDaysISO(pred.esDate, lag);
          else if (dep === 'FF') {
            const targetEnd = addDaysISO(pred.efDate, lag);
            candidateStart =
              t.durationMode === 'calendar'
                ? addDaysISO(targetEnd, -Math.ceil(t.duration))
                : addWorkingDaysISO(targetEnd, -Math.ceil(t.duration), activeHolidaySet);
          } else if (dep === 'SF') {
            const targetEnd = addDaysISO(pred.esDate, lag);
            candidateStart =
              t.durationMode === 'calendar'
                ? addDaysISO(targetEnd, -Math.ceil(t.duration))
                : addWorkingDaysISO(targetEnd, -Math.ceil(t.duration), activeHolidaySet);
          }

          if (t.durationMode !== 'calendar' && t.itemType !== 'Milestone') {
            let guard = 0;
            while (!isWorkingDay(candidateStart, activeHolidaySet) && guard < 30) {
              candidateStart = addDaysISO(candidateStart, 1);
              guard++;
            }
          }

          if (candidateStart > latestReqStart) latestReqStart = candidateStart;
        });

        if (latestReqStart !== t.esDate) {
          t.esDate = latestReqStart;
          t.efDate =
            t.itemType === 'Milestone'
              ? latestReqStart
              : computeTaskEndDate(latestReqStart, t.duration, t.durationMode, activeHolidaySet);
          changed = true;
        }
      }
    });
  }

  // Strict Hierarchical Summary Task Rollups
  Object.values(taskMap).forEach(summaryCandidate => {
    if (summaryCandidate.itemType === 'Summary') {
      const prefix = summaryCandidate.wbs + '.';
      const children = Object.values(taskMap).filter(
        c =>
          c.projectId === summaryCandidate.projectId &&
          c.wbs &&
          c.wbs.startsWith(prefix) &&
          c.id !== summaryCandidate.id
      );
      if (children.length > 0) {
        let minStart = children[0].esDate;
        let maxEnd = children[0].efDate;
        children.forEach(c => {
          if (c.esDate < minStart) minStart = c.esDate;
          if (c.efDate > maxEnd) maxEnd = c.efDate;
        });
        summaryCandidate.esDate = minStart;
        summaryCandidate.efDate = maxEnd;
        summaryCandidate.duration = Math.max(1, diffDaysISO(minStart, maxEnd));
      }
    }
  });

  const visibleNodes = visibleTasks.map(vt => taskMap[vt.id]).filter(Boolean);
  const earliestISO = visibleNodes.reduce(
    (min, t) => (t.esDate && t.esDate < min ? t.esDate : min),
    visibleNodes[0]?.esDate || TODAY_ISO
  );

  visibleNodes.forEach(t => {
    t.es = Math.max(0, diffDaysISO(earliestISO, t.esDate || TODAY_ISO));
    const calendarSpan =
      t.itemType === 'Milestone' ? 0 : Math.max(0.25, diffDaysISO(t.esDate, t.efDate));
    t.ef = t.es + calendarSpan;
    t.calendarSpan = calendarSpan;
  });

  // Backward Pass
  const maxEF = Math.max(...visibleNodes.map(n => n.ef), 1);
  visibleNodes.forEach(n => {
    n.lf = maxEF;
    n.ls = n.lf - n.calendarSpan;
  });

  for (let i = 0; i < visibleNodes.length + 2; i++) {
    visibleNodes.forEach(n => {
      const successors = visibleNodes.filter(s => s.predecessors?.some(p => p.id === n.id));
      if (successors.length > 0) {
        let minLF = maxEF;
        successors.forEach(succ => {
          const rel = succ.predecessors.find(p => p.id === n.id);
          const lag = Number(rel?.lag || 0);
          const dep = rel?.type || 'FS';
          let reqLF = maxEF;

          if (dep === 'FS') reqLF = succ.ls - lag;
          else if (dep === 'SS') reqLF = succ.ls - lag + n.calendarSpan;
          else if (dep === 'FF') reqLF = succ.lf - lag;
          else if (dep === 'SF') reqLF = succ.lf - lag + n.calendarSpan;

          if (reqLF < minLF) minLF = reqLF;
        });
        n.lf = minLF;
        n.ls = n.lf - n.calendarSpan;
      }
    });
  }

  visibleNodes.forEach(n => {
    n.float = Math.max(0, Math.round((n.ls - n.es) * 100) / 100);
    n.isCritical = n.float === 0 && !n.done && n.itemType !== 'Summary';
  });

  return {
    tasks: visibleNodes,
    anchorDate: earliestISO,
    totalSpanDays: Math.max(105, Math.ceil(maxEF) + 21),
    criticalCount: visibleNodes.filter(n => n.isCritical).length,
    rawMap: taskMap
  };
};

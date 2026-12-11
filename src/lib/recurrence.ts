import { OperationalCadence, RecurrenceRule } from '../types/ppm';
import { addDaysISO, DAY_LABELS, diffDaysISO, formatShortDate, parseISO, TODAY_ISO } from './dates';

export const normalizeOpRecurrence = (op: OperationalCadence): RecurrenceRule => {
  if (op.recurrence && typeof op.recurrence === 'object') {
    return {
      interval: Math.max(1, Number(op.recurrence.interval || 1)),
      unit: op.recurrence.unit || 'week',
      daysOfWeek: Array.isArray(op.recurrence.daysOfWeek)
        ? op.recurrence.daysOfWeek
        : [1, 2, 3, 4, 5],
      runsPerDay: Math.max(1, Number(op.recurrence.runsPerDay || 1)),
      startDate: op.recurrence.startDate || '',
      endType: op.recurrence.endType || 'never',
      endDate: op.recurrence.endDate || '',
      occurrences: Math.max(1, Number(op.recurrence.occurrences || 10))
    };
  }
  const c = op.cadence || 'daily_weekdays';
  if (c === 'daily_7days') {
    return { interval: 1, unit: 'day', daysOfWeek: [0, 1, 2, 3, 4, 5, 6], runsPerDay: 1, startDate: '', endType: 'never', endDate: '', occurrences: 10 };
  }
  if (c === 'twice_daily') {
    return { interval: 1, unit: 'week', daysOfWeek: [1, 2, 3, 4, 5], runsPerDay: 2, startDate: '', endType: 'never', endDate: '', occurrences: 10 };
  }
  if (c === 'weekly_mon') {
    return { interval: 1, unit: 'week', daysOfWeek: [1], runsPerDay: 1, startDate: '', endType: 'never', endDate: '', occurrences: 10 };
  }
  if (c === 'weekly_mwf') {
    return { interval: 1, unit: 'week', daysOfWeek: [1, 3, 5], runsPerDay: 1, startDate: '', endType: 'never', endDate: '', occurrences: 10 };
  }
  return { interval: 1, unit: 'week', daysOfWeek: [1, 2, 3, 4, 5], runsPerDay: 1, startDate: '', endType: 'never', endDate: '', occurrences: 10 };
};

export const getPresetRecurrence = (presetKey: string, startDate = ''): RecurrenceRule => {
  if (presetKey === 'daily_7days') {
    return { interval: 1, unit: 'day', daysOfWeek: [0, 1, 2, 3, 4, 5, 6], runsPerDay: 1, startDate, endType: 'never', endDate: '', occurrences: 10 };
  }
  if (presetKey === 'twice_daily') {
    return { interval: 1, unit: 'week', daysOfWeek: [1, 2, 3, 4, 5], runsPerDay: 2, startDate, endType: 'never', endDate: '', occurrences: 10 };
  }
  if (presetKey === 'weekly_mwf') {
    return { interval: 1, unit: 'week', daysOfWeek: [1, 3, 5], runsPerDay: 1, startDate, endType: 'never', endDate: '', occurrences: 10 };
  }
  if (presetKey === 'weekly_mon') {
    return { interval: 1, unit: 'week', daysOfWeek: [1], runsPerDay: 1, startDate, endType: 'never', endDate: '', occurrences: 10 };
  }
  return { interval: 1, unit: 'week', daysOfWeek: [1, 2, 3, 4, 5], runsPerDay: 1, startDate, endType: 'never', endDate: '', occurrences: 10 };
};

export const formatRecurrenceLabel = (op: Pick<OperationalCadence, 'active' | 'recurrence' | 'cadence'>): string => {
  const r = normalizeOpRecurrence(op as OperationalCadence);
  const runsPrefix = r.runsPerDay > 1 ? `${r.runsPerDay}x ` : '';
  let core = '';

  if (r.unit === 'day') {
    core = r.interval === 1 ? `${runsPrefix}Daily (7 Days/Wk)` : `${runsPrefix}Every ${r.interval} days`;
  } else if (r.unit === 'week') {
    const sortedDays = [...new Set(r.daysOfWeek)].sort((a, b) => a - b);
    const isWeekdays =
      sortedDays.length === 5 && [1, 2, 3, 4, 5].every((d, idx) => sortedDays[idx] === d);
    const isAllDays = sortedDays.length === 7;
    const dayNames = sortedDays.map(d => DAY_LABELS[d]?.name || '').join(', ');

    if (r.interval === 1 && isWeekdays) core = `${runsPrefix}Daily (Mon – Fri)`;
    else if (r.interval === 1 && isAllDays) core = `${runsPrefix}Daily (7 Days/Wk)`;
    else if (r.interval === 1) core = `${runsPrefix}Weekly on ${dayNames || 'Mon'}`;
    else core = `${runsPrefix}Every ${r.interval} wks (${dayNames || 'Mon'})`;
  } else {
    core = r.interval === 1 ? `${runsPrefix}Monthly` : `${runsPrefix}Every ${r.interval} months`;
  }

  if (r.endType === 'on' && r.endDate) core += ` • Until ${formatShortDate(r.endDate)}`;
  else if (r.endType === 'after') core += ` • ${r.occurrences} runs`;
  return core;
};

export const getOperationRunsOnDate = (
  op: OperationalCadence,
  targetDateISO: string,
  fallbackAnchorISO: string
): number => {
  if (!op.active) return 0;
  const r = normalizeOpRecurrence(op);
  const effectiveStartISO = r.startDate || fallbackAnchorISO || TODAY_ISO;

  if (targetDateISO < effectiveStartISO) return 0;
  if (r.endType === 'on' && r.endDate && targetDateISO > r.endDate) return 0;

  const matchesRule = (iso: string): boolean => {
    const dt = parseISO(iso);
    const dow = dt.getDay();
    const startDt = parseISO(effectiveStartISO);

    if (r.unit === 'day') {
      const daysDiff = diffDaysISO(effectiveStartISO, iso);
      return daysDiff >= 0 && daysDiff % r.interval === 0;
    }

    if (r.unit === 'week') {
      const daysList = r.daysOfWeek && r.daysOfWeek.length > 0 ? r.daysOfWeek : [1];
      if (!daysList.includes(dow)) return false;
      const startWeekSunday = new Date(startDt.getFullYear(), startDt.getMonth(), startDt.getDate() - startDt.getDay());
      const targetWeekSunday = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate() - dt.getDay());
      const weeksDiff = Math.round((targetWeekSunday.getTime() - startWeekSunday.getTime()) / (7 * 86400000));
      return weeksDiff >= 0 && weeksDiff % r.interval === 0;
    }

    if (r.unit === 'month') {
      const monthsDiff =
        (dt.getFullYear() - startDt.getFullYear()) * 12 + (dt.getMonth() - startDt.getMonth());
      if (monthsDiff < 0 || monthsDiff % r.interval !== 0) return false;
      return dt.getDate() === startDt.getDate();
    }

    return false;
  };

  if (!matchesRule(targetDateISO)) return 0;

  if (r.endType === 'after') {
    const maxRuns = Math.max(1, Number(r.occurrences || 1));
    let count = 0;
    let cursor = effectiveStartISO;
    for (let step = 0; step < 1000 && cursor <= targetDateISO; step++) {
      if (matchesRule(cursor)) {
        count++;
        if (cursor === targetDateISO) return count <= maxRuns ? r.runsPerDay : 0;
        if (count >= maxRuns) return 0;
      }
      cursor = addDaysISO(cursor, 1);
    }
    return 0;
  }

  return r.runsPerDay;
};

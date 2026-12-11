import { DurationMode, HolidayRegion } from '../types/ppm';

export const TODAY_ISO = new Date().toISOString().slice(0, 10);

export interface HolidayEntry {
  date: string;
  name: string;
}

export const DAY_LABELS = [
  { idx: 0, short: 'S', name: 'Sun' },
  { idx: 1, short: 'M', name: 'Mon' },
  { idx: 2, short: 'T', name: 'Tue' },
  { idx: 3, short: 'W', name: 'Wed' },
  { idx: 4, short: 'T', name: 'Thu' },
  { idx: 5, short: 'F', name: 'Fri' },
  { idx: 6, short: 'S', name: 'Sat' }
];

export const CA_STAT_HOLIDAYS: HolidayEntry[] = [
  { date: '2026-01-01', name: "New Year's Day (CA/US)" },
  { date: '2026-02-16', name: 'Family Day (AB)' },
  { date: '2026-04-03', name: 'Good Friday (CA)' },
  { date: '2026-05-18', name: 'Victoria Day (CA)' },
  { date: '2026-07-01', name: 'Canada Day (CA)' },
  { date: '2026-08-03', name: 'Heritage Day (AB)' },
  { date: '2026-09-07', name: 'Labour Day (CA/US)' },
  { date: '2026-10-12', name: 'Thanksgiving (CA)' },
  { date: '2026-11-11', name: 'Remembrance Day (CA)' },
  { date: '2026-12-25', name: 'Christmas Day (CA/US)' },
  { date: '2027-01-01', name: "New Year's Day (CA/US)" },
  { date: '2027-02-15', name: 'Family Day (AB)' },
  { date: '2027-03-26', name: 'Good Friday (CA)' },
  { date: '2027-05-24', name: 'Victoria Day (CA)' },
  { date: '2027-07-01', name: 'Canada Day (CA)' },
  { date: '2027-08-02', name: 'Heritage Day (AB)' },
  { date: '2027-09-06', name: 'Labour Day (CA/US)' },
  { date: '2027-10-11', name: 'Thanksgiving (CA)' },
  { date: '2027-11-11', name: 'Remembrance Day (CA)' },
  { date: '2027-12-25', name: 'Christmas Day (CA/US)' },
  { date: '2027-12-27', name: 'Christmas Day Observed (CA)' },
  { date: '2028-01-01', name: "New Year's Day (CA/US)" },
  { date: '2028-01-03', name: "New Year's Day Observed (CA)" },
  { date: '2028-02-21', name: 'Family Day (AB)' },
  { date: '2028-04-14', name: 'Good Friday (CA)' },
  { date: '2028-05-22', name: 'Victoria Day (CA)' },
  { date: '2028-07-01', name: 'Canada Day (CA)' },
  { date: '2028-07-03', name: 'Canada Day Observed (CA)' },
  { date: '2028-08-07', name: 'Heritage Day (AB)' },
  { date: '2028-09-04', name: 'Labour Day (CA/US)' },
  { date: '2028-10-09', name: 'Thanksgiving (CA)' },
  { date: '2028-11-11', name: 'Remembrance Day (CA)' },
  { date: '2028-11-13', name: 'Remembrance Day Observed (CA)' },
  { date: '2028-12-25', name: 'Christmas Day (CA/US)' }
];

export const US_STAT_HOLIDAYS: HolidayEntry[] = [
  { date: '2026-01-01', name: "New Year's Day (US/CA)" },
  { date: '2026-01-19', name: 'Martin Luther King Jr. Day (US)' },
  { date: '2026-02-16', name: "Presidents' Day (US)" },
  { date: '2026-05-25', name: 'Memorial Day (US)' },
  { date: '2026-06-19', name: 'Juneteenth (US)' },
  { date: '2026-07-04', name: 'Independence Day (US)' },
  { date: '2026-09-07', name: 'Labor Day (US/CA)' },
  { date: '2026-10-12', name: 'Columbus Day (US)' },
  { date: '2026-11-11', name: 'Veterans Day (US)' },
  { date: '2026-11-26', name: 'Thanksgiving Day (US)' },
  { date: '2026-11-27', name: 'Day After Thanksgiving (US)' },
  { date: '2026-12-25', name: 'Christmas Day (US/CA)' },
  { date: '2027-01-01', name: "New Year's Day (US/CA)" },
  { date: '2027-01-18', name: 'Martin Luther King Jr. Day (US)' },
  { date: '2027-02-15', name: "Presidents' Day (US)" },
  { date: '2027-05-31', name: 'Memorial Day (US)' },
  { date: '2027-06-18', name: 'Juneteenth Observed (US)' },
  { date: '2027-06-19', name: 'Juneteenth (US)' },
  { date: '2027-07-04', name: 'Independence Day (US)' },
  { date: '2027-07-05', name: 'Independence Day Observed (US)' },
  { date: '2027-09-06', name: 'Labor Day (US/CA)' },
  { date: '2027-10-11', name: 'Columbus Day (US)' },
  { date: '2027-11-11', name: 'Veterans Day (US)' },
  { date: '2027-11-25', name: 'Thanksgiving Day (US)' },
  { date: '2027-11-26', name: 'Day After Thanksgiving (US)' },
  { date: '2027-12-24', name: 'Christmas Day Observed (US)' },
  { date: '2027-12-25', name: 'Christmas Day (US/CA)' },
  { date: '2028-01-01', name: "New Year's Day (US/CA)" },
  { date: '2028-01-17', name: 'Martin Luther King Jr. Day (US)' },
  { date: '2028-02-21', name: "Presidents' Day (US)" },
  { date: '2028-05-29', name: 'Memorial Day (US)' },
  { date: '2028-06-19', name: 'Juneteenth (US)' },
  { date: '2028-07-04', name: 'Independence Day (US)' },
  { date: '2028-09-04', name: 'Labor Day (US/CA)' },
  { date: '2028-10-09', name: 'Columbus Day (US)' },
  { date: '2028-11-10', name: 'Veterans Day Observed (US)' },
  { date: '2028-11-11', name: 'Veterans Day (US)' },
  { date: '2028-11-23', name: 'Thanksgiving Day (US)' },
  { date: '2028-11-24', name: 'Day After Thanksgiving (US)' },
  { date: '2028-12-25', name: 'Christmas Day (US/CA)' }
];

export const getHolidaysForRegion = (region: HolidayRegion): HolidayEntry[] => {
  if (region === 'CA_AB') return CA_STAT_HOLIDAYS;
  if (region === 'US') return US_STAT_HOLIDAYS;
  if (region === 'BOTH') {
    const map: Record<string, string> = {};
    [...CA_STAT_HOLIDAYS, ...US_STAT_HOLIDAYS].forEach(h => {
      map[h.date] = map[h.date] ? `${map[h.date]} & ${h.name}` : h.name;
    });
    return Object.keys(map).map(date => ({ date, name: map[date] }));
  }
  return [];
};

export const parseISO = (str?: string): Date => {
  if (!str) return new Date(`${TODAY_ISO}T00:00:00`);
  const [y, m, d] = str.split('-').map(Number);
  return new Date(y, m - 1, d);
};

export const formatISO = (date: Date): string => {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

export const addDaysISO = (isoStr: string, days: number): string => {
  const dt = parseISO(isoStr);
  dt.setTime(dt.getTime() + Math.round(Number(days || 0) * 86400000));
  return formatISO(dt);
};

export const diffDaysISO = (startISO: string, endISO: string): number => {
  return Math.round((parseISO(endISO).getTime() - parseISO(startISO).getTime()) / 86400000);
};

export const formatShortDate = (isoStr?: string): string => {
  if (!isoStr) return '';
  return parseISO(isoStr).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
};

export const isWorkingDay = (isoStr: string, holidaySet: Set<string>): boolean => {
  const dow = parseISO(isoStr).getDay();
  if (dow === 0 || dow === 6) return false;
  if (holidaySet.has(isoStr)) return false;
  return true;
};

export const addWorkingDaysISO = (
  startISO: string,
  workDays: number,
  holidaySet: Set<string>
): string => {
  const count = Math.ceil(Number(workDays || 0));
  if (count === 0) return startISO;

  if (count > 0) {
    let cursor = startISO;
    let guard = 0;
    while (!isWorkingDay(cursor, holidaySet) && guard < 30) {
      cursor = addDaysISO(cursor, 1);
      guard++;
    }
    let remaining = count - 1;
    guard = 0;
    while (remaining > 0 && guard < 1500) {
      guard++;
      cursor = addDaysISO(cursor, 1);
      if (isWorkingDay(cursor, holidaySet)) remaining--;
    }
    return addDaysISO(cursor, 1);
  } else {
    let cursor = addDaysISO(startISO, -1);
    let remaining = Math.abs(count);
    let guard = 0;
    while (remaining > 0 && guard < 1500) {
      guard++;
      if (isWorkingDay(cursor, holidaySet)) {
        remaining--;
        if (remaining === 0) return cursor;
      }
      cursor = addDaysISO(cursor, -1);
    }
    return cursor;
  }
};

export const diffWorkingDaysISO = (
  startISO: string,
  endISO: string,
  holidaySet: Set<string>
): number => {
  if (!startISO || !endISO || startISO >= endISO) return 0;
  let cursor = startISO;
  let count = 0;
  let guard = 0;
  while (cursor < endISO && guard < 1500) {
    guard++;
    if (isWorkingDay(cursor, holidaySet)) count++;
    cursor = addDaysISO(cursor, 1);
  }
  return Math.max(0, count);
};

export const computeTaskEndDate = (
  startISO: string,
  duration: number,
  durationMode: DurationMode,
  holidaySet: Set<string>
): string => {
  const dur = Number(duration || 0);
  if (dur <= 0) return startISO;
  return durationMode === 'calendar'
    ? addDaysISO(startISO, Math.ceil(dur))
    : addWorkingDaysISO(startISO, dur, holidaySet);
};

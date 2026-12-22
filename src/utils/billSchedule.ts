import { BillItem } from '../types';

function daysInMonth(year: number, monthIndex0: number): number {
  return new Date(year, monthIndex0 + 1, 0).getDate();
}

/**
 * Advances a YYYY-MM-DD due date by one recurrence cycle while clamping
 * month-end days cleanly (e.g., 2026-01-31 + monthly -> 2026-02-28).
 */
export function advanceBillDueDate(
  dateStr: string,
  cycle: BillItem['cycle']
): string {
  if (cycle === 'once') return dateStr;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!match) return dateStr;

  const year = Number(match[1]);
  const month0 = Number(match[2]) - 1;
  const day = Number(match[3]);
  if (month0 < 0 || month0 > 11 || day < 1 || day > 31) return dateStr;

  const monthsToAdd = cycle === 'monthly' ? 1 : cycle === 'quarterly' ? 3 : 12;
  const totalMonths = year * 12 + month0 + monthsToAdd;
  const nextYear = Math.floor(totalMonths / 12);
  const nextMonth0 = totalMonths % 12;
  const clampedDay = Math.min(day, daysInMonth(nextYear, nextMonth0));

  return `${nextYear}-${String(nextMonth0 + 1).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
}

/**
 * Authoritative accounting date & period utilities.
 *
 * All accounting periods, fiscal years, posting date cutoffs, financial report
 * boundaries, daily/monthly buckets, and document year prefixes resolve against
 * `ACCOUNTING_TIMEZONE` (default: "Asia/Riyadh", UTC+3) rather than host local
 * timezone or UTC.
 */

export const DEFAULT_ACCOUNTING_TIMEZONE = "Asia/Riyadh";

const PURE_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const PURE_PERIOD_RE = /^(\d{4})-(\d{2})$/;

const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function getPartsFormatter(timeZone: string): Intl.DateTimeFormat {
  let fmt = formatterCache.get(timeZone);
  if (!fmt) {
    try {
      fmt = new Intl.DateTimeFormat("en-CA", {
        timeZone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hourCycle: "h23",
      });
    } catch {
      throw new Error(
        `Invalid ACCOUNTING_TIMEZONE "${timeZone}". Configure a valid IANA timezone such as "${DEFAULT_ACCOUNTING_TIMEZONE}".`
      );
    }
    formatterCache.set(timeZone, fmt);
  }
  return fmt;
}

/**
 * Returns the validated accounting IANA timezone (env `ACCOUNTING_TIMEZONE`,
 * defaulting to `"Asia/Riyadh"`). Fails closed if configured to an invalid zone.
 */
export function getAccountingTimezone(override?: string): string {
  const raw = (override ?? process.env.ACCOUNTING_TIMEZONE ?? DEFAULT_ACCOUNTING_TIMEZONE).trim();
  const tz = raw || DEFAULT_ACCOUNTING_TIMEZONE;
  getPartsFormatter(tz);
  return tz;
}

export interface AccountingDateParts {
  year: number;
  month: number; // 1..12
  day: number; // 1..31
  hour: number; // 0..23
  minute: number; // 0..59
  second: number; // 0..59
  date: string; // YYYY-MM-DD
  period: string; // YYYY-MM
  time: string; // HH:mm:ss
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function validateYmd(year: number, month: number, day: number): void {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    throw new Error(`Invalid calendar date: ${year}-${month}-${day}`);
  }
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) {
    throw new Error(`Invalid calendar date: ${year}-${pad2(month)}-${pad2(day)}`);
  }
}

function extractPartsFromInstant(instant: Date, timeZone: string): AccountingDateParts {
  if (!Number.isFinite(instant.getTime())) {
    throw new Error("Invalid Date passed to accounting-date helper.");
  }
  const parts = getPartsFormatter(timeZone).formatToParts(instant);
  let year = 0;
  let month = 0;
  let day = 0;
  let hour = 0;
  let minute = 0;
  let second = 0;

  for (const part of parts) {
    if (part.type === "year") year = Number(part.value);
    else if (part.type === "month") month = Number(part.value);
    else if (part.type === "day") day = Number(part.value);
    else if (part.type === "hour") hour = Number(part.value) % 24;
    else if (part.type === "minute") minute = Number(part.value);
    else if (part.type === "second") second = Number(part.value);
  }

  return {
    year,
    month,
    day,
    hour,
    minute,
    second,
    date: `${String(year).padStart(4, "0")}-${pad2(month)}-${pad2(day)}`,
    period: `${String(year).padStart(4, "0")}-${pad2(month)}`,
    time: `${pad2(hour)}:${pad2(minute)}:${pad2(second)}`,
  };
}

/**
 * Extracts calendar parts in the configured accounting timezone.
 * Pure `YYYY-MM-DD` and `YYYY-MM` strings are treated as calendar dates in the
 * accounting timezone without shifting across day boundaries.
 */
export function getAccountingDateParts(
  input?: Date | string | number,
  timeZone?: string
): AccountingDateParts {
  const tz = getAccountingTimezone(timeZone);

  if (typeof input === "string") {
    const trimmed = input.trim();
    const dateMatch = PURE_DATE_RE.exec(trimmed);
    if (dateMatch) {
      const year = Number(dateMatch[1]);
      const month = Number(dateMatch[2]);
      const day = Number(dateMatch[3]);
      validateYmd(year, month, day);
      return {
        year,
        month,
        day,
        hour: 0,
        minute: 0,
        second: 0,
        date: trimmed,
        period: `${dateMatch[1]}-${dateMatch[2]}`,
        time: "00:00:00",
      };
    }
    const periodMatch = PURE_PERIOD_RE.exec(trimmed);
    if (periodMatch) {
      const year = Number(periodMatch[1]);
      const month = Number(periodMatch[2]);
      validateYmd(year, month, 1);
      return {
        year,
        month,
        day: 1,
        hour: 0,
        minute: 0,
        second: 0,
        date: `${trimmed}-01`,
        period: trimmed,
        time: "00:00:00",
      };
    }
    return extractPartsFromInstant(new Date(trimmed), tz);
  }

  const instant = input === undefined ? new Date() : input instanceof Date ? input : new Date(input);
  return extractPartsFromInstant(instant, tz);
}

/**
 * Converts a wall-clock date/time in `timeZone` into the exact UTC `Date` instant.
 * Performs a two-pass offset convergence so it handles fixed-offset zones like
 * `Asia/Riyadh` (UTC+3) as well as DST-observing IANA zones cleanly.
 */
export function zonedWallTimeToUtc(
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
  second = 0,
  ms = 0,
  timeZone?: string
): Date {
  validateYmd(year, month, day);
  const tz = getAccountingTimezone(timeZone);
  const targetAsUtc = Date.UTC(year, month - 1, day, hour, minute, second, ms);

  const offsetAt = (utcMs: number): number => {
    const p = extractPartsFromInstant(new Date(utcMs), tz);
    const zoneWallAsUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second, ms);
    return zoneWallAsUtc - utcMs;
  };

  const firstOffset = offsetAt(targetAsUtc);
  let candidate = targetAsUtc - firstOffset;
  const secondOffset = offsetAt(candidate);
  if (secondOffset !== firstOffset) {
    candidate = targetAsUtc - secondOffset;
  }
  return new Date(candidate);
}

/** Returns `YYYY-MM-DD` in the accounting timezone. */
export function accountingDate(input?: Date | string | number, timeZone?: string): string {
  return getAccountingDateParts(input, timeZone).date;
}

/** Returns today's `YYYY-MM-DD` in the accounting timezone. */
export function accountingToday(now: Date = new Date(), timeZone?: string): string {
  return getAccountingDateParts(now, timeZone).date;
}

/** Returns `YYYY-MM` accounting period in the accounting timezone. */
export function accountingPeriod(input?: Date | string | number, timeZone?: string): string {
  return getAccountingDateParts(input, timeZone).period;
}

/** Returns the 4-digit calendar year in the accounting timezone. */
export function accountingYear(input?: Date | string | number, timeZone?: string): number {
  return getAccountingDateParts(input, timeZone).year;
}

/** Returns `HH:mm:ss` in the accounting timezone. */
export function accountingTime(input?: Date | string | number, timeZone?: string): string {
  return getAccountingDateParts(input, timeZone).time;
}

/** Returns true when the string is a pure `YYYY-MM-DD` calendar date. */
export function isPureDateString(value: unknown): value is string {
  return typeof value === "string" && PURE_DATE_RE.test(value.trim());
}

/**
 * Returns the exact UTC instant range `[start, end]` covering the entire
 * calendar day (`00:00:00.000` to `23:59:59.999`) in the accounting timezone.
 */
export function accountingDayRange(
  input?: Date | string | number,
  timeZone?: string
): { date: string; start: Date; end: Date } {
  const tz = getAccountingTimezone(timeZone);
  const { year, month, day, date } = getAccountingDateParts(input, tz);
  return {
    date,
    start: zonedWallTimeToUtc(year, month, day, 0, 0, 0, 0, tz),
    end: zonedWallTimeToUtc(year, month, day, 23, 59, 59, 999, tz),
  };
}

/**
 * Returns the exact UTC instant range `[start, end]` covering an entire
 * calendar month in the accounting timezone.
 */
export function accountingMonthRange(
  yearOrPeriodOrDate?: number | string | Date,
  month?: number,
  timeZone?: string
): { period: string; year: number; month: number; startDate: string; endDate: string; start: Date; end: Date } {
  const tz = getAccountingTimezone(timeZone);
  let y: number;
  let m: number;

  if (typeof yearOrPeriodOrDate === "number") {
    y = yearOrPeriodOrDate;
    m = month ?? 1;
  } else if (yearOrPeriodOrDate === undefined) {
    const parts = getAccountingDateParts(new Date(), tz);
    y = parts.year;
    m = parts.month;
  } else {
    const parts = getAccountingDateParts(yearOrPeriodOrDate, tz);
    y = parts.year;
    m = parts.month;
  }

  validateYmd(y, m, 1);
  const lastDay = daysInMonth(y, m);
  const period = `${String(y).padStart(4, "0")}-${pad2(m)}`;
  return {
    period,
    year: y,
    month: m,
    startDate: `${period}-01`,
    endDate: `${period}-${pad2(lastDay)}`,
    start: zonedWallTimeToUtc(y, m, 1, 0, 0, 0, 0, tz),
    end: zonedWallTimeToUtc(y, m, lastDay, 23, 59, 59, 999, tz),
  };
}

/**
 * Returns the exact UTC instant range `[start, end]` covering an entire
 * calendar fiscal year (`YYYY-01-01 00:00:00.000` to `YYYY-12-31 23:59:59.999`)
 * in the accounting timezone.
 */
export function accountingYearRange(
  yearOrDate?: number | Date,
  timeZone?: string
): { year: number; startDate: string; endDate: string; start: Date; end: Date } {
  const tz = getAccountingTimezone(timeZone);
  const year = typeof yearOrDate === "number" ? yearOrDate : getAccountingDateParts(yearOrDate ?? new Date(), tz).year;
  validateYmd(year, 1, 1);
  return {
    year,
    startDate: `${String(year).padStart(4, "0")}-01-01`,
    endDate: `${String(year).padStart(4, "0")}-12-31`,
    start: zonedWallTimeToUtc(year, 1, 1, 0, 0, 0, 0, tz),
    end: zonedWallTimeToUtc(year, 12, 31, 23, 59, 59, 999, tz),
  };
}

/**
 * Returns a midday anchor instant inside `periodMonth` (`YYYY-MM`) in the
 * accounting timezone — suitable for monthly batch postings (WIP, depreciation,
 * GOSI remittance) so the posting falls unambiguously within the accounting month.
 */
export function accountingMonthAnchor(
  periodMonth: string,
  dayOfMonth?: number,
  timeZone?: string
): Date {
  const tz = getAccountingTimezone(timeZone);
  const match = PURE_PERIOD_RE.exec(periodMonth.trim());
  if (!match) {
    throw new Error(`periodMonth must be in YYYY-MM format (got "${periodMonth}").`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  validateYmd(year, month, 1);
  const lastDay = daysInMonth(year, month);
  const day = dayOfMonth === undefined ? lastDay : Math.max(1, Math.min(lastDay, dayOfMonth));
  return zonedWallTimeToUtc(year, month, day, 12, 0, 0, 0, tz);
}

/**
 * Returns the trailing `count` accounting months ending with the accounting
 * month of `now`, ordered chronologically oldest -> newest.
 */
export function accountingTrailingMonths(
  count: number,
  now: Date = new Date(),
  timeZone?: string
): Array<{
  year: number;
  month: number;
  period: string;
  shortMonth: string;
  start: Date;
  end: Date;
}> {
  const tz = getAccountingTimezone(timeZone);
  const current = getAccountingDateParts(now, tz);
  const result: Array<{
    year: number;
    month: number;
    period: string;
    shortMonth: string;
    start: Date;
    end: Date;
  }> = [];

  const totalMonths = current.year * 12 + (current.month - 1);
  for (let offset = count - 1; offset >= 0; offset--) {
    const idx = totalMonths - offset;
    const year = Math.floor(idx / 12);
    const month = (idx % 12) + 1;
    const range = accountingMonthRange(year, month, tz);
    result.push({
      year,
      month,
      period: range.period,
      shortMonth: SHORT_MONTHS[month - 1],
      start: range.start,
      end: range.end,
    });
  }
  return result;
}

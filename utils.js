export const RATE_LIMIT_MS = 1000;
export const DEFAULT_MONTH_WINDOW = 6;

const pad = (value) => value.toString().padStart(2, "0");

export const toISODate = (date) => {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
    throw new Error("Invalid date provided to toISODate");
  }

  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
};

export const parseDateInput = (value) => {
  if (!value) {
    return null;
  }

  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(parsed.getTime()) ? null : toISODate(parsed);
};

export const getDefaultDateRange = (monthsBack = DEFAULT_MONTH_WINDOW) => {
  const end = new Date();
  const start = new Date(end);
  start.setUTCMonth(start.getUTCMonth() - monthsBack);

  return normalizeRange({
    startDate: toISODate(start),
    endDate: toISODate(end)
  });
};

export const normalizeRange = (range) => {
  const today = toISODate(new Date());

  let { startDate, endDate } = range;

  if (!startDate || !endDate) {
    throw new Error("Both startDate and endDate are required");
  }

  if (startDate > endDate) {
    [startDate, endDate] = [endDate, startDate];
  }

  if (endDate > today) {
    endDate = today;
  }

  if (startDate > today) {
    startDate = today;
  }

  return { startDate, endDate };
};

export const createMonthlyChunks = (startDate, endDate) => {
  const start = new Date(`${startDate}T00:00:00Z`);
  const end = new Date(`${endDate}T00:00:00Z`);

  const chunks = [];
  let cursor = new Date(start);

  while (cursor <= end) {
    const chunkStart = new Date(cursor);
    const next = new Date(cursor);
    next.setUTCDate(1);
    next.setUTCMonth(next.getUTCMonth() + 1);
    const chunkEnd = new Date(Math.min(next.getTime() - 1, end.getTime()));

    chunks.push({
      from: toISODate(chunkStart),
      to: toISODate(chunkEnd)
    });

    cursor = next;
  }

  return chunks;
};

export const diffInDays = (startDate, endDate) => {
  const start = new Date(`${startDate}T00:00:00Z`);
  const end = new Date(`${endDate}T00:00:00Z`);
  const diffMs = end.getTime() - start.getTime();
  return Math.floor(diffMs / (1000 * 60 * 60 * 24)) + 1;
};

export const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export const formatDateForDisplay = (isoString) => {
  if (!isoString) {
    return "";
  }

  const [year, month, day] = isoString.split("-");
  return `${year}-${month}-${day}`;
};

export const parseRangeFromInputs = (startInput, endInput) => {
  const startDate = parseDateInput(startInput);
  const endDate = parseDateInput(endInput);

  if (!startDate || !endDate) {
    throw new Error("Invalid start or end date");
  }

  return normalizeRange({ startDate, endDate });
};

export const humanizeRange = (range) => {
  const { startDate, endDate } = normalizeRange(range);
  return `${formatDateForDisplay(startDate)} → ${formatDateForDisplay(endDate)}`;
};

export const generateFilename = (prefix, startDate, endDate) => {
  const safePrefix = prefix.replace(/[^a-z0-9_-]/gi, "_").toLowerCase();
  return `${safePrefix}_${startDate}_${endDate}.json`;
};

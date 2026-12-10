/**
 * Zap activity time-series builder and smooth cubic spline path helper for the
 * NotificationPanel chart, modeled on Amethyst's NotificationSummaryState &
 * Vico cubic line chart.
 */

import type { Notification } from "../stores/notificationStore";

export type ZapChartPeriod = "24h" | "7d";

export interface ZapChartBucket {
  /** Short axis label ("Mon", "6p", "Now"). */
  label: string;
  /** Descriptive label for hover/screen-reader readout ("Tue, Dec 8", "2 PM – 3 PM"). */
  fullLabel: string;
  /** Number of zaps received in this bucket. */
  count: number;
  /** Total sats received in this bucket. */
  sats: number;
}

export interface ZapChartSeries {
  period: ZapChartPeriod;
  buckets: ZapChartBucket[];
  totalCount: number;
  totalSats: number;
  maxCount: number;
  maxSats: number;
}

const SECONDS_PER_HOUR = 3600;
const PERIOD_KEY = "wwz_zap_chart_period";
const OPEN_KEY = "wwz_zap_chart_open";

function formatShortHour(hour24: number): string {
  const h = ((hour24 % 24) + 24) % 24;
  if (h === 0) return "12a";
  if (h < 12) return `${h}a`;
  if (h === 12) return "12p";
  return `${h - 12}p`;
}

function formatHourRange(startSec: number, isCurrentHour: boolean): string {
  if (isCurrentHour) return "This hour";
  const start = new Date(startSec * 1000);
  const end = new Date((startSec + SECONDS_PER_HOUR) * 1000);
  const fmt = (d: Date) =>
    d.toLocaleTimeString(undefined, { hour: "numeric" });
  return `${fmt(start)} – ${fmt(end)}`;
}

function localDayKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Bucket incoming zap notifications into either the last 24 hours (hourly) or
 * the last 7 local calendar days (daily), matching Amethyst's 24h / 7d windows.
 */
export function buildZapChartSeries(
  notifications: Notification[],
  period: ZapChartPeriod,
  nowSec: number = Math.floor(Date.now() / 1000),
): ZapChartSeries {
  if (period === "24h") {
    const currentEpochHour = Math.floor(nowSec / SECONDS_PER_HOUR);
    const minEpochHour = currentEpochHour - 23;
    const counts = new Array<number>(24).fill(0);
    const sats = new Array<number>(24).fill(0);

    for (const n of notifications) {
      if (n.type !== "zap") continue;
      const bucketIdx = Math.floor(n.createdAt / SECONDS_PER_HOUR) - minEpochHour;
      if (bucketIdx < 0 || bucketIdx >= 24) continue;
      counts[bucketIdx] += 1;
      sats[bucketIdx] += n.amount ?? 0;
    }

    const buckets: ZapChartBucket[] = counts.map((count, i) => {
      const epochHour = minEpochHour + i;
      const startSec = epochHour * SECONDS_PER_HOUR;
      const isCurrent = i === 23;
      const date = new Date(startSec * 1000);
      return {
        label: isCurrent ? "Now" : formatShortHour(date.getHours()),
        fullLabel: formatHourRange(startSec, isCurrent),
        count,
        sats: sats[i],
      };
    });

    const totalCount = counts.reduce((a, b) => a + b, 0);
    const totalSats = sats.reduce((a, b) => a + b, 0);
    return {
      period,
      buckets,
      totalCount,
      totalSats,
      maxCount: Math.max(0, ...counts),
      maxSats: Math.max(0, ...sats),
    };
  }

  // 7d: step calendar days from today - 6 through today (local noon avoids DST edges).
  const nowDate = new Date(nowSec * 1000);
  const dayKeys: string[] = [];
  const dayDates: Date[] = [];
  for (let offset = -6; offset <= 0; offset++) {
    const d = new Date(
      nowDate.getFullYear(),
      nowDate.getMonth(),
      nowDate.getDate() + offset,
      12,
      0,
      0,
    );
    dayKeys.push(localDayKey(d));
    dayDates.push(d);
  }
  const indexByKey = new Map(dayKeys.map((k, idx) => [k, idx]));
  const counts = new Array<number>(7).fill(0);
  const sats = new Array<number>(7).fill(0);

  for (const n of notifications) {
    if (n.type !== "zap") continue;
    const key = localDayKey(new Date(n.createdAt * 1000));
    const idx = indexByKey.get(key);
    if (idx === undefined) continue;
    counts[idx] += 1;
    sats[idx] += n.amount ?? 0;
  }

  const buckets: ZapChartBucket[] = dayDates.map((date, i) => ({
    label: date.toLocaleDateString(undefined, { weekday: "short" }),
    fullLabel:
      i === 6
        ? "Today"
        : i === 5
          ? "Yesterday"
          : date.toLocaleDateString(undefined, {
              weekday: "short",
              month: "short",
              day: "numeric",
            }),
    count: counts[i],
    sats: sats[i],
  }));

  const totalCount = counts.reduce((a, b) => a + b, 0);
  const totalSats = sats.reduce((a, b) => a + b, 0);
  return {
    period,
    buckets,
    totalCount,
    totalSats,
    maxCount: Math.max(0, ...counts),
    maxSats: Math.max(0, ...sats),
  };
}

export interface ChartPoint {
  x: number;
  y: number;
}

/**
 * Build a smooth, overshoot-free monotone cubic spline (Fritsch-Carlson) for
 * SVG line and area fill rendering.
 */
export function buildSmoothSplinePaths(
  points: ChartPoint[],
  baselineY: number,
): { linePath: string; areaPath: string } {
  const n = points.length;
  if (n === 0) return { linePath: "", areaPath: "" };
  const fmt = (v: number) => Number(v.toFixed(2));
  if (n === 1) {
    const p = points[0];
    const linePath = `M ${fmt(p.x)} ${fmt(p.y)}`;
    return { linePath, areaPath: `${linePath} L ${fmt(p.x)} ${fmt(baselineY)} Z` };
  }

  const dx: number[] = [];
  const slopes: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    const d = points[i + 1].x - points[i].x;
    dx.push(d);
    slopes.push(d === 0 ? 0 : (points[i + 1].y - points[i].y) / d);
  }

  const tangents = new Array<number>(n).fill(0);
  tangents[0] = slopes[0];
  tangents[n - 1] = slopes[n - 2];

  for (let i = 1; i < n - 1; i++) {
    const m0 = slopes[i - 1];
    const m1 = slopes[i];
    if (m0 * m1 <= 0) {
      tangents[i] = 0;
    } else {
      const w0 = 2 * dx[i] + dx[i - 1];
      const w1 = dx[i] + 2 * dx[i - 1];
      tangents[i] = (w0 + w1) / (w0 / m0 + w1 / m1);
    }
  }

  // Clamp endpoint tangents to prevent overshoot past neighboring segment slopes.
  if (slopes[0] === 0) {
    tangents[0] = 0;
  } else if (tangents[0] / slopes[0] > 3) {
    tangents[0] = 3 * slopes[0];
  }
  if (slopes[n - 2] === 0) {
    tangents[n - 1] = 0;
  } else if (tangents[n - 1] / slopes[n - 2] > 3) {
    tangents[n - 1] = 3 * slopes[n - 2];
  }

  let linePath = `M ${fmt(points[0].x)} ${fmt(points[0].y)}`;
  for (let i = 0; i < n - 1; i++) {
    const p0 = points[i];
    const p1 = points[i + 1];
    const h = dx[i] / 3;
    const cp1x = p0.x + h;
    const cp1y = p0.y + tangents[i] * h;
    const cp2x = p1.x - h;
    const cp2y = p1.y - tangents[i + 1] * h;
    linePath += ` C ${fmt(cp1x)} ${fmt(cp1y)}, ${fmt(cp2x)} ${fmt(cp2y)}, ${fmt(p1.x)} ${fmt(p1.y)}`;
  }

  const last = points[n - 1];
  const first = points[0];
  const areaPath = `${linePath} L ${fmt(last.x)} ${fmt(baselineY)} L ${fmt(first.x)} ${fmt(baselineY)} Z`;
  return { linePath, areaPath };
}

/** Compact sats formatter ("21", "1.2k", "14k", "1.5M"). */
export function formatCompactSats(sats: number): string {
  if (sats >= 1_000_000) {
    const v = sats / 1_000_000;
    return `${v >= 10 ? Math.round(v) : Number(v.toFixed(1))}M`;
  }
  if (sats >= 1_000) {
    const v = sats / 1_000;
    return `${v >= 10 ? Math.round(v) : Number(v.toFixed(1))}k`;
  }
  return sats.toLocaleString();
}

export function savedZapChartPeriod(): ZapChartPeriod {
  try {
    const v = localStorage.getItem(PERIOD_KEY);
    if (v === "24h" || v === "7d") return v;
  } catch {
    /* ignore */
  }
  return "24h";
}

export function saveZapChartPeriod(period: ZapChartPeriod): void {
  try {
    localStorage.setItem(PERIOD_KEY, period);
  } catch {
    /* ignore */
  }
}

export function savedZapChartOpen(): boolean {
  try {
    const v = localStorage.getItem(OPEN_KEY);
    if (v === "0") return false;
  } catch {
    /* ignore */
  }
  return true;
}

export function saveZapChartOpen(open: boolean): void {
  try {
    localStorage.setItem(OPEN_KEY, open ? "1" : "0");
  } catch {
    /* ignore */
  }
}

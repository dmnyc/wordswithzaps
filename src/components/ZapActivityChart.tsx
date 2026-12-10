import { useId, useMemo, useState } from "react";
import type { Notification } from "../stores/notificationStore";
import {
  buildSmoothSplinePaths,
  buildZapChartSeries,
  formatCompactSats,
  type ZapChartPeriod,
} from "../utils/zapActivityChart";
import "./ZapActivityChart.css";

/**
 * Miniature curved spline + soft area fill icon, modeled on Amethyst's
 * SplineChartIcon toggle in UserReactionsRow.kt.
 */
export function SplineChartIcon({ className }: { className?: string }) {
  const gradId = useId();
  return (
    <svg
      viewBox="0 0 20 20"
      width="17"
      height="17"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="currentColor" stopOpacity="0.32" />
          <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path
        d="M 1.6 14.4 C 4.8 14.4 5.2 4.8 8.4 5.6 C 11.2 6.4 11.6 13.6 14.4 12.4 C 16.8 11.2 17.2 4.4 18.8 3.6 L 18.8 17.6 L 1.6 17.6 Z"
        fill={`url(#${gradId})`}
      />
      <path
        d="M 1.6 16.4 C 5.6 15.6 7.2 10.4 10.8 11.6 C 14 12.8 15.6 15.2 18.8 9.6"
        fill="none"
        stroke="currentColor"
        strokeOpacity="0.4"
        strokeWidth="1.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M 1.6 14.4 C 4.8 14.4 5.2 4.8 8.4 5.6 C 11.2 6.4 11.6 13.6 14.4 12.4 C 16.8 11.2 17.2 4.4 18.8 3.6"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** Compact `24h | 7d` segmented toggle modeled on Amethyst's NotificationSummaryPeriodToggle. */
export function ZapPeriodToggle({
  period,
  onChange,
}: {
  period: ZapChartPeriod;
  onChange: (period: ZapChartPeriod) => void;
}) {
  return (
    <div className="zap-period-toggle" role="tablist" aria-label="Zap chart timeframe">
      <button
        type="button"
        role="tab"
        aria-selected={period === "24h"}
        aria-label="Last 24 hours"
        title="Last 24 hours"
        className={`zap-period-segment${period === "24h" ? " active" : ""}`}
        onClick={() => onChange("24h")}
      >
        24h
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={period === "7d"}
        aria-label="Last 7 days"
        title="Last 7 days"
        className={`zap-period-segment${period === "7d" ? " active" : ""}`}
        onClick={() => onChange("7d")}
      >
        7d
      </button>
    </div>
  );
}

const VIEW_W = 360;
const VIEW_H = 92;
const PAD_LEFT = 24;
const PAD_RIGHT = 10;
const PAD_TOP = 10;
const PAD_BOTTOM = 20;
const PLOT_W = VIEW_W - PAD_LEFT - PAD_RIGHT;
const PLOT_H = VIEW_H - PAD_TOP - PAD_BOTTOM;
const BASELINE_Y = PAD_TOP + PLOT_H;

interface ZapActivityChartProps {
  notifications: Notification[];
  period: ZapChartPeriod;
}

export default function ZapActivityChart({
  notifications,
  period,
}: ZapActivityChartProps) {
  const gradId = useId();
  const [activeIndex, setActiveIndex] = useState<number | null>(null);

  const series = useMemo(
    () => buildZapChartSeries(notifications, period),
    [notifications, period],
  );

  const yMax = Math.max(1, series.maxCount);
  const yTicks = useMemo(() => {
    if (yMax === 1) return [0, 1];
    const mid = Math.round(yMax / 2);
    return mid > 0 && mid < yMax ? [0, mid, yMax] : [0, yMax];
  }, [yMax]);

  const points = useMemo(() => {
    const count = series.buckets.length;
    return series.buckets.map((bucket, i) => {
      const x =
        count > 1
          ? PAD_LEFT + (i / (count - 1)) * PLOT_W
          : PAD_LEFT + PLOT_W / 2;
      const ratio = bucket.count / yMax;
      const y = BASELINE_Y - ratio * PLOT_H;
      return { x, y };
    });
  }, [series.buckets, yMax]);

  const { linePath, areaPath } = useMemo(
    () => buildSmoothSplinePaths(points, BASELINE_Y),
    [points],
  );

  const xTickIndices = useMemo(() => {
    if (period === "7d") return [0, 1, 2, 3, 4, 5, 6];
    return [0, 6, 12, 18, 23];
  }, [period]);

  const safeActiveIndex =
    activeIndex !== null && activeIndex >= 0 && activeIndex < series.buckets.length
      ? activeIndex
      : null;
  const activeBucket = safeActiveIndex !== null ? series.buckets[safeActiveIndex] : null;
  const activePoint = safeActiveIndex !== null ? points[safeActiveIndex] : null;

  const handlePointer = (clientX: number, svgEl: SVGSVGElement) => {
    const rect = svgEl.getBoundingClientRect();
    if (rect.width <= 0) return;
    const svgX = ((clientX - rect.left) / rect.width) * VIEW_W;
    const clamped = Math.max(PAD_LEFT, Math.min(PAD_LEFT + PLOT_W, svgX));
    const ratio = (clamped - PAD_LEFT) / PLOT_W;
    const idx = Math.round(ratio * (series.buckets.length - 1));
    setActiveIndex(idx);
  };

  const shownCount = activeBucket ? activeBucket.count : series.totalCount;
  const shownSats = activeBucket ? activeBucket.sats : series.totalSats;
  const shownContext = activeBucket
    ? activeBucket.fullLabel
    : period === "24h"
      ? "Last 24h"
      : "Last 7 days";

  return (
    <div
      className="zap-chart"
      aria-label={`Zap count over the ${period === "24h" ? "last 24 hours" : "last 7 days"}: ${series.totalCount} ${series.totalCount === 1 ? "zap" : "zaps"}, ${series.totalSats.toLocaleString()} sats`}
    >
      <div className="zap-chart-head">
        <div className="zap-chart-stat">
          <span className="zap-chart-bolt" aria-hidden="true">
            {"⚡"}
          </span>
          <span className="zap-chart-count">
            {shownCount.toLocaleString()} {shownCount === 1 ? "zap" : "zaps"}
          </span>
          {shownSats > 0 && (
            <span className="zap-chart-sats">
              {"· "}
              {formatCompactSats(shownSats)} sats
            </span>
          )}
        </div>
        <span className={`zap-chart-context${activeBucket ? " active" : ""}`}>
          {shownContext}
        </span>
      </div>

      <svg
        className="zap-chart-svg"
        viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
        role="img"
        aria-hidden="true"
        onPointerMove={(e) => handlePointer(e.clientX, e.currentTarget)}
        onPointerDown={(e) => handlePointer(e.clientX, e.currentTarget)}
        onPointerLeave={() => setActiveIndex(null)}
      >
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#ffcc00" stopOpacity="0.34" />
            <stop offset="100%" stopColor="#ffcc00" stopOpacity="0" />
          </linearGradient>
        </defs>

        {yTicks.map((tick) => {
          const y = BASELINE_Y - (tick / yMax) * PLOT_H;
          return (
            <g key={tick}>
              <line
                x1={PAD_LEFT}
                y1={y}
                x2={VIEW_W - PAD_RIGHT}
                y2={y}
                className={`zap-chart-grid${tick === 0 ? " baseline" : ""}`}
              />
              <text
                x={PAD_LEFT - 6}
                y={y + 3}
                textAnchor="end"
                className="zap-chart-axis-label"
              >
                {tick}
              </text>
            </g>
          );
        })}

        {series.maxCount > 0 && (
          <path d={areaPath} fill={`url(#${gradId})`} className="zap-chart-area" />
        )}
        <path
          d={linePath}
          fill="none"
          className={`zap-chart-line${series.maxCount === 0 ? " empty" : ""}`}
        />

        {period === "7d" &&
          points.map((pt, i) =>
            series.buckets[i].count > 0 && safeActiveIndex !== i ? (
              <circle
                key={i}
                cx={pt.x}
                cy={pt.y}
                r={2.5}
                className="zap-chart-dot"
              />
            ) : null,
          )}

        {activePoint && (
          <g className="zap-chart-cursor">
            <line
              x1={activePoint.x}
              y1={PAD_TOP}
              x2={activePoint.x}
              y2={BASELINE_Y}
              className="zap-chart-guide"
            />
            <circle
              cx={activePoint.x}
              cy={activePoint.y}
              r={5.5}
              className="zap-chart-dot-halo"
            />
            <circle
              cx={activePoint.x}
              cy={activePoint.y}
              r={3}
              className="zap-chart-dot active"
            />
          </g>
        )}

        {xTickIndices.map((idx) => {
          const pt = points[idx];
          const bucket = series.buckets[idx];
          if (!pt || !bucket) return null;
          const anchor =
            idx === 0
              ? "start"
              : idx === series.buckets.length - 1
                ? "end"
                : "middle";
          return (
            <text
              key={idx}
              x={pt.x}
              y={VIEW_H - 4}
              textAnchor={anchor}
              className={`zap-chart-axis-label${safeActiveIndex === idx ? " active" : ""}`}
            >
              {bucket.label}
            </text>
          );
        })}
      </svg>
    </div>
  );
}

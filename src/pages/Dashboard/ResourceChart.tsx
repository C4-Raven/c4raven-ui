/**
 * The small chart in a Resource usage box: a value axis with units on the left, clock
 * times along the bottom and a tooltip with the exact time and value. The time window
 * and the value scale come from the caller and stay fixed, so the line only creeps left
 * as samples arrive. No entry animation.
 */
import { LineChart, type ChartReferenceLineProps } from '@mantine/charts';
import { format } from 'date-fns';
import { bucketPoints, type SparkPoint } from './Sparkline';
import classes from './Dashboard.module.css';

const CHART_H = 190;

export interface ChartSeries {
    /** Data key; also what the tooltip and legend show, via `label`. */
    name: string;
    label: string;
    color: string;
    points: SparkPoint[];
    dash?: string;
}

type Row = Record<string, number | null>;

/**
 * One row per bucket with every series' mean, plus an empty row inside each pause
 * longer than gapMs, so the line breaks there instead of drawing across it.
 * Exported for tests.
 */
export function chartRows(series: ChartSeries[], bucketMs: number, gapMs: number): Row[] {
    const bucketed = series.map((s) => bucketPoints(s.points, bucketMs));
    const length = Math.min(...bucketed.map((b) => b.length));
    const rows: Row[] = [];
    let prevT: number | null = null;
    for (let i = 0; i < length; i += 1) {
        const time = bucketed[0][i].t;
        if (prevT !== null && time - prevT > gapMs) {
            const gap: Row = { time: (prevT + time) / 2 };
            series.forEach((s) => { gap[s.name] = null; });
            rows.push(gap);
        }
        const row: Row = { time };
        series.forEach((s, j) => { row[s.name] = bucketed[j][i].v; });
        rows.push(row);
        prevT = time;
    }
    return rows;
}

/** Tick spacing for a window: whole minutes up to 10 min, then 5 and 10 min steps. */
function tickStep(span: number): number {
    if (span <= 10 * 60_000) { return 60_000; }
    if (span <= 30 * 60_000) { return 5 * 60_000; }
    return 10 * 60_000;
}

/** Whole-minute clock ticks across the window (or its ends, when under two would show). */
export function minuteTicks(start: number, end: number): number[] {
    const step = tickStep(end - start);
    const ticks: number[] = [];
    for (let t = Math.ceil(start / step) * step; t <= end; t += step) {
        ticks.push(t);
    }
    return ticks.length >= 2 ? ticks : [start, end];
}

export function ResourceChart({
    title, series, start, end, max, yTicks, unit, bucketMs, gapMs, label, referenceLines, withLegend = false,
}: {
    /** What is plotted, with its unit, e.g. "CPU used (%)". */
    title: string;
    series: ChartSeries[];
    start: number;
    end: number;
    max: number;
    yTicks: number[];
    /** A value with its unit, for the axis and the tooltip. */
    unit: (value: number) => string;
    bucketMs: number;
    gapMs: number;
    /** What a screen reader hears, e.g. "CPU, last 60 minutes, now 12%". */
    label: string;
    referenceLines?: ChartReferenceLineProps[];
    withLegend?: boolean;
}) {
    const data = chartRows(series, bucketMs, gapMs);
    return (
        <div className={classes.chart}>
            <div className={classes.chartTitle}>{title}</div>
            <div role="img" aria-label={label}>
                <LineChart
                    h={CHART_H}
                    data={data}
                    dataKey="time"
                    series={series.map((s) => ({ name: s.name, label: s.label, color: s.color, strokeDasharray: s.dash }))}
                    curveType="linear"
                    withDots={false}
                    connectNulls={false}
                    strokeWidth={2}
                    lineProps={{ isAnimationActive: false }}
                    withLegend={withLegend}
                    legendProps={{ verticalAlign: 'top', height: 24 }}
                    withTooltip
                    tooltipAnimationDuration={0}
                    tooltipProps={{
                        labelFormatter: (v) => (typeof v === 'number' ? format(new Date(v), 'HH:mm:ss') : v),
                    }}
                    valueFormatter={unit}
                    gridAxis="xy"
                    strokeDasharray="2 4"
                    xAxisProps={{
                        type: 'number',
                        scale: 'time',
                        domain: [start, end],
                        ticks: minuteTicks(start, end),
                        tickFormatter: (v: number) => format(new Date(v), 'HH:mm'),
                        allowDataOverflow: true,
                    }}
                    yAxisProps={{
                        domain: [0, max],
                        ticks: yTicks,
                        width: 64,
                        tickFormatter: unit,
                        allowDataOverflow: true,
                    }}
                    referenceLines={referenceLines}
                />
            </div>
        </div>
    );
}

/**
 * Plain-SVG hairline sparkline. The time window and the vertical scale come from the
 * caller and stay fixed, so the line only creeps left as samples arrive: no rescaling,
 * no entry animation. The viewBox stretches to the card's width while
 * `vector-effect: non-scaling-stroke` keeps every stroke a hairline.
 */
import classes from './Dashboard.module.css';

const VIEW_W = 300;
const PAD = 1.5;

export interface SparkPoint {
    t: number;
    v: number | null;
}

export interface SparkSeries {
    points: SparkPoint[];
    color: string;
    /** SVG stroke-dasharray, so a second line differs by shape and not only colour. */
    dash?: string;
}

interface Scale {
    start: number;
    end: number;
    max: number;
    height: number;
    /** A pause longer than this between two samples breaks the line. */
    gapMs: number;
}

const fmt = (n: number) => (Math.round(n * 10) / 10).toString();

/** The SVG path for one series in a VIEW_W x height box; '' when nothing is in the window. */
export function sparkPath(points: SparkPoint[], { start, end, max, height, gapMs }: Scale): string {
    const span = end - start;
    if (span <= 0 || max <= 0) { return ''; }
    const parts: string[] = [];
    let prevT: number | null = null;
    for (const p of points) {
        if (p.t < start || p.t > end || p.v === null || !Number.isFinite(p.v)) {
            prevT = null;
            continue;
        }
        const x = ((p.t - start) / span) * VIEW_W;
        const ratio = Math.min(1, Math.max(0, p.v / max));
        const y = PAD + (1 - ratio) * (height - 2 * PAD);
        const joined = prevT !== null && p.t - prevT <= gapMs;
        parts.push(`${joined ? 'L' : 'M'}${fmt(x)} ${fmt(y)}`);
        prevT = p.t;
    }
    return parts.join(' ');
}

/**
 * Means of the points per fixed time bucket (aligned to multiples of bucketMs, so a
 * finished bucket never changes). A bucket whose values are all unknown stays unknown.
 */
export function bucketPoints(points: SparkPoint[], bucketMs: number): SparkPoint[] {
    if (bucketMs <= 0) { return points; }
    const out: SparkPoint[] = [];
    let key: number | null = null;
    let sum = 0;
    let n = 0;
    let tSum = 0;
    let count = 0;
    const flush = () => {
        if (key === null || count === 0) { return; }
        // Placed at the mean sample time, so the newest bucket ends where the data does
        out.push({ t: tSum / count, v: n ? sum / n : null });
    };
    for (const p of points) {
        const k = Math.floor(p.t / bucketMs);
        if (k !== key) {
            flush();
            key = k;
            sum = 0;
            n = 0;
            tSum = 0;
            count = 0;
        }
        tSum += p.t;
        count += 1;
        if (p.v !== null && Number.isFinite(p.v)) {
            sum += p.v;
            n += 1;
        }
    }
    flush();
    return out;
}

/** The next 1 / 2 / 5 x 10^n at or above `value`, never below `floor`: a scale that steps, not jitters. */
export function niceCeil(value: number, floor: number): number {
    if (!Number.isFinite(value) || value <= floor) { return floor; }
    const power = 10 ** Math.floor(Math.log10(value));
    for (const m of [1, 2, 5, 10]) {
        if (m * power >= value) { return m * power; }
    }
    return 10 * power;
}

export function Sparkline({ series, start, end, max, height = 36, gapMs, bucketMs = 0, guides = [], label }: {
    series: SparkSeries[];
    start: number;
    end: number;
    max: number;
    height?: number;
    gapMs: number;
    /** Draw the mean per bucket of this many ms (0: every point). */
    bucketMs?: number;
    /** Values to mark with a faint dotted line (e.g. the High and Critical thresholds). */
    guides?: number[];
    /** What a screen reader hears, e.g. "CPU, last 5 minutes, now 12%". */
    label: string;
}) {
    const scale = { start, end, max, height, gapMs };
    const guideY = (v: number) => PAD + (1 - Math.min(1, v / max)) * (height - 2 * PAD);
    return (
        <svg
            className={classes.spark}
            role="img"
            aria-label={label}
            width="100%"
            height={height}
            viewBox={`0 0 ${VIEW_W} ${height}`}
            preserveAspectRatio="none"
            focusable="false"
        >
            <line className={classes.sparkBase} x1={0} x2={VIEW_W} y1={height - 0.5} y2={height - 0.5} />
            {guides.map((g) => (
                <line key={g} className={classes.sparkGuide} x1={0} x2={VIEW_W} y1={guideY(g)} y2={guideY(g)} />
            ))}
            {series.map((s, i) => (
                <path
                    key={i}
                    d={sparkPath(bucketPoints(s.points, bucketMs), scale)}
                    fill="none"
                    stroke={s.color}
                    strokeWidth={1.5}
                    strokeDasharray={s.dash}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                    vectorEffect="non-scaling-stroke"
                />
            ))}
        </svg>
    );
}

/** A short sample of a series' line, for a legend next to its value. */
export function LineSwatch({ color, dash }: { color: string; dash?: string }) {
    return (
        <svg width={18} height={8} aria-hidden focusable="false" className={classes.swatch}>
            <line x1={1} x2={17} y1={4} y2={4} stroke={color} strokeWidth={1.5} strokeDasharray={dash} strokeLinecap="round" />
        </svg>
    );
}

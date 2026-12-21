import type { CSSProperties, ReactNode } from 'react';
import { Link } from 'react-router';
import {
    ArrowSwap20Regular,
    CheckmarkCircle12Regular,
    DeveloperBoard20Regular,
    ErrorCircle12Regular,
    HardDrive20Regular,
    QuestionCircle12Regular,
    Ram20Regular,
    Warning12Regular,
} from '@fluentui/react-icons';
import { useTranslation } from 'react-i18next';
import { formatByteRate, formatBytes } from '../../bytes_formatter';
import { CRITICAL_PERCENT, HIGH_PERCENT, usageState, type UsageState } from './serverStatus';
import { HISTORY_WINDOW_MS, type StatusState, type UsagePoint } from './statusStore';
import { LineSwatch, niceCeil, type SparkPoint } from './Sparkline';
import { ResourceChart } from './ResourceChart';
import classes from './Dashboard.module.css';

type CardState = UsageState | 'unknown';

const STATE_COLOR: Record<CardState, string> = {
    normal: 'var(--rm-live)',
    high: 'var(--rm-stale)',
    critical: 'var(--rm-lost)',
    unknown: 'var(--raven-text-muted)',
};
// Network: two clearly different hues; Up also dashed, so it reads without colour too
const DOWN_SERIES = 'var(--mantine-color-blue-5)';
const SECOND_SERIES = 'var(--mantine-color-orange-5)';
const SECOND_DASH = '6 3';
/**
 * An hour of samples (1 s live polls, 10 s server history) is more points than a card has
 * pixels: draw 15 s means. Wider than the server's 10 s step, so no bucket of its history
 * is ever empty.
 */
const BUCKET_MS = 15_000;
/** Breaks the line only where samples really stopped (raven restarted, server unreachable). */
const GAP_MS = 25_000;
/** Network scale never goes below 100 kb/s, so an idle link draws a calm line near zero. */
const NET_FLOOR = 12_500;
const percentUnit = (v: number) => `${Math.round(v)}%`;
const PERCENT_TICKS = [0, 25, 50, 75, 100];
/** 0, the middle and the top, leaving out a middle that isn't a whole count. */

function StateWord({ state }: { state: CardState }) {
    const { t } = useTranslation();
    const words: Record<CardState, string> = {
        normal: t('Normal'),
        high: t('High'),
        critical: t('Critical'),
        unknown: t('No reply'),
    };
    const icons: Record<CardState, ReactNode> = {
        normal: <CheckmarkCircle12Regular />,
        high: <Warning12Regular />,
        critical: <ErrorCircle12Regular />,
        unknown: <QuestionCircle12Regular />,
    };
    return (
        <span className={classes.state} data-state-word={state}>
            <span aria-hidden style={{ display: 'inline-flex', color: STATE_COLOR[state] }}>{icons[state]}</span>
            {words[state]}
        </span>
    );
}

function Card({ icon, tone, label, to, state, value, detail, chart }: {
    icon: ReactNode;
    /** Mantine colour for the icon chip, as on the Network map's device cards. */
    tone: string;
    label: string;
    to?: string;
    /** Omitted for resources without a busy threshold (EUDs, network). */
    state?: CardState;
    value: ReactNode;
    detail?: ReactNode;
    chart: ReactNode;
}) {
    return (
        <section className={classes.card} data-state={state} aria-label={label}>
            <div className={classes.cardHead}>
                <span
                    aria-hidden
                    className={classes.chip}
                    style={{
                        '--chip-bg': `var(--mantine-color-${tone}-light)`,
                        '--chip-fg': `var(--mantine-color-${tone}-light-color)`,
                    } as CSSProperties}
                >
                    {icon}
                </span>
                <span className={classes.cardLabel}>
                    {to ? <Link to={to} className={classes.cardLink}>{label}</Link> : label}
                </span>
                <span className={classes.value}>{value}</span>
                {detail && <span className={classes.detail}>{detail}</span>}
                {state && <StateWord state={state} />}
            </div>
            {chart}
        </section>
    );
}

const series = (history: UsagePoint[], key: keyof Omit<UsagePoint, 'time'>): SparkPoint[] =>
    history.map((p) => ({ t: p.time, v: p[key] }));

/** CPU, memory, disk and network: value, state, detail and the last hour. */
export function ResourceCards({ state }: { state: StatusState }) {
    const { t } = useTranslation();
    const { status, live, history, network } = state;
    const end = history.length ? history[history.length - 1].time : 0;
    const frame = { start: end - HISTORY_WINDOW_MS, end, gapMs: GAP_MS, bucketMs: BUCKET_MS };
    const minutes = HISTORY_WINDOW_MS / 60000;
    const known = status !== null;
    const stateOf = (percent: number): CardState | undefined => {
        if (!known) { return undefined; }
        return live === false ? 'unknown' : usageState(percent);
    };
    const percentText = (v: number) => (known ? `${Math.round(v)}%` : '—');
    const sparkLabel = (name: string, now: string) =>
        t('{{name}}, last {{minutes}} minutes, now {{value}}', { name, minutes, value: now });

    const percentCard = (
        key: 'cpu' | 'memory' | 'disk',
        label: string,
        title: string,
        icon: ReactNode,
        tone: string,
        percent: number,
        detail: ReactNode,
    ) => {
        const cardState = stateOf(percent);
        return (
            <Card
                icon={icon}
                tone={tone}
                label={label}
                state={cardState}
                value={percentText(percent)}
                detail={detail}
                chart={(
                    <ResourceChart
                        {...frame}
                        title={title}
                        max={100}
                        yTicks={PERCENT_TICKS}
                        unit={percentUnit}
                        referenceLines={[
                            { y: HIGH_PERCENT, color: 'var(--rm-stale)', label: t('High'), labelPosition: 'insideTopRight', strokeDasharray: '4 3' },
                            { y: CRITICAL_PERCENT, color: 'var(--rm-lost)', label: t('Critical'), labelPosition: 'insideBottomRight', strokeDasharray: '4 3' },
                        ]}
                        series={[{ name: key, label, points: series(history, key), color: STATE_COLOR[cardState ?? 'normal'] }]}
                        label={sparkLabel(label, percentText(percent))}
                    />
                )}
            />
        );
    };

    const netMax = niceCeil(Math.max(0, ...history.flatMap((p) => [p.netRecv ?? 0, p.netSent ?? 0])), NET_FLOOR);
    const down = network ? formatByteRate(network.recvRate, 1) : '—';
    const up = network ? formatByteRate(network.sentRate, 1) : '—';
    const memory = status?.memory;
    const cpuPeak = known && history.length
        ? t('Peak {{value}}', { value: `${Math.round(Math.max(...history.map((p) => p.cpu)))}%` })
        : null;
    const disk = status?.disk;

    return (
        <div className={classes.cards}>
            {percentCard('cpu', t('CPU'), t('CPU used (%)'), <DeveloperBoard20Regular />, 'orange', status?.cpuPercent ?? 0, cpuPeak)}
            {percentCard(
                'memory',
                t('Memory'),
                t('Memory used (%)'),
                <Ram20Regular />,
                'teal',
                memory?.percent ?? 0,
                memory ? `${formatBytes(memory.used)} / ${formatBytes(memory.total)}` : null,
            )}
            {percentCard(
                'disk',
                t('Disk'),
                t('Disk space used (%)'),
                <HardDrive20Regular />,
                'grape',
                disk?.percent ?? 0,
                disk ? t('{{free}} free of {{total}}', { free: formatBytes(disk.free), total: formatBytes(disk.total) }) : null,
            )}
            <Card
                icon={<ArrowSwap20Regular />}
                tone="cyan"
                label={t('Network')}
                state={known && live === false ? 'unknown' : undefined}
                value={(
                    <>
                        <LineSwatch color={DOWN_SERIES} />
                        <span>↓ {down}</span>
                    </>
                )}
                detail={(
                    <>
                        <LineSwatch color={SECOND_SERIES} dash={SECOND_DASH} />
                        <span>↑ {up}</span>
                    </>
                )}
                chart={(
                    <ResourceChart
                        {...frame}
                        title={t('Network traffic (per second)')}
                        max={netMax}
                        yTicks={[0, netMax / 2, netMax]}
                        unit={(v) => formatByteRate(v, 0)}
                        withLegend
                        series={[
                            { name: 'netRecv', label: t('Down'), points: series(history, 'netRecv'), color: DOWN_SERIES },
                            { name: 'netSent', label: t('Up'), points: series(history, 'netSent'), color: SECOND_SERIES, dash: SECOND_DASH },
                        ]}
                        label={t('Network, last {{minutes}} minutes, now {{down}} down, {{up}} up', { minutes, down, up })}
                    />
                )}
            />
        </div>
    );
}

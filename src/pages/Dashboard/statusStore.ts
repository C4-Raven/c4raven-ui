import { useSyncExternalStore } from 'react';
import axios from '../../axios_config';
import { apiRoutes } from '../../apiRoutes';
import { createLiveStore } from './liveStore';
import { parseServerStatus, type ServerStatus } from './serverStatus';

export const POLL_INTERVAL_MS = 1000;
/**
 * The charts always show this much time, so they never rescale sideways. The server keeps
 * the same hour of samples (/api/status/history), so a hidden tab leaves no hole.
 */
export const HISTORY_WINDOW_MS = 60 * 60 * 1000;
/** A longer pause between two replies (tab hidden, page left) restarts the rate baseline. */
const NET_BASELINE_MAX_GAP_MS = 5000;
/** A request that hangs counts as a failed one, so polling goes on and "Live" goes out. */
export const STATUS_TIMEOUT_MS = 5000;

export interface UsagePoint {
    time: number;
    euds: number;
    cpu: number;
    memory: number;
    disk: number;
    /** Bytes per second; null where there was no fresh baseline to compare with. */
    netRecv: number | null;
    netSent: number | null;
}

export interface StatusState {
    /** The last reply, null before the first one. */
    status: ServerStatus | null;
    /** null until the first request settles; false after a failed one. */
    live: boolean | null;
    history: UsagePoint[];
    /** The newest download / upload rate in bytes per second, when known. */
    network: { recvRate: number; sentRate: number } | null;
    netBase: { received: number; sent: number; at: number } | null;
    /**
     * Since when the graphs have history without a hole (ms), null before the first reply:
     * the server's recording start once its history has loaded. Without that history it
     * restarts once a pause leaves nothing in the window, so it never claims a gap.
     */
    startedAt: number | null;
}

const INITIAL: StatusState = { status: null, live: null, history: [], network: null, netBase: null, startedAt: null };

/** Folds one /api/status reply into the state. Exported for tests. */
export function applyStatus(prev: StatusState, body: unknown, at: number): StatusState {
    const status = parseServerStatus(body);
    let network: StatusState['network'] = null;
    let netBase: StatusState['netBase'] = null;
    if (status.netTotals) {
        // Byte counters only ever grow; the rate is the growth since the last reply.
        const base = prev.netBase;
        const seconds = base ? (at - base.at) / 1000 : 0;
        if (base && seconds > 0 && at - base.at <= NET_BASELINE_MAX_GAP_MS) {
            network = {
                recvRate: Math.max(0, (status.netTotals.received - base.received) / seconds),
                sentRate: Math.max(0, (status.netTotals.sent - base.sent) / seconds),
            };
        }
        netBase = { ...status.netTotals, at };
    }
    const point: UsagePoint = {
        time: at,
        euds: status.onlineEuds,
        cpu: status.cpuPercent,
        memory: status.memory.percent,
        disk: status.disk.percent,
        netRecv: network?.recvRate ?? null,
        netSent: network?.sentRate ?? null,
    };
    const since = at - HISTORY_WINDOW_MS;
    const kept = prev.history.filter((p) => p.time > since);
    const startedAt = kept.length && prev.startedAt !== null ? prev.startedAt : at;
    return { status, live: true, history: [...kept, point], network, netBase, startedAt };
}

const finite = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/**
 * Folds an /api/status/history reply (the server's last hour, sampled in the background)
 * into the state: its samples replace local points between its oldest and newest, local
 * points outside that span stay (older ones matter when raven restarted while watching). Server times are moved onto this browser's clock using server_now.
 * Exported for tests.
 */
export function applyHistory(prev: StatusState, body: any, at: number): StatusState {
    const serverNow = finite(body?.server_now);
    const raw: unknown[] = Array.isArray(body?.samples) ? body.samples : [];
    if (serverNow === null || raw.length === 0) { return prev; }
    const offset = at - serverNow * 1000;
    const euds = prev.status?.onlineEuds ?? 0;
    const points: UsagePoint[] = [];
    raw.forEach((s: any) => {
        const time = finite(s?.time);
        const cpu = finite(s?.cpu);
        if (time === null || cpu === null) { return; }
        points.push({
            time: time * 1000 + offset,
            euds,
            cpu,
            memory: finite(s?.memory) ?? 0,
            disk: finite(s?.disk) ?? 0,
            netRecv: finite(s?.net_recv),
            netSent: finite(s?.net_sent),
        });
    });
    if (points.length === 0) { return prev; }
    points.sort((a, b) => a.time - b.time);
    const oldest = points[0].time;
    const newest = points[points.length - 1].time;
    const since = at - HISTORY_WINDOW_MS;
    const history = [
        ...prev.history.filter((p) => p.time < oldest),
        ...points,
        ...prev.history.filter((p) => p.time > newest),
    ].filter((p) => p.time > since);
    if (history.length === 0) { return prev; }
    const recording = finite(body?.recording_since);
    // Older local points (from before a raven restart) are separated by a hole: not counted
    const startedAt = recording === null ? history[0].time : recording * 1000 + offset;
    return { ...prev, history, startedAt };
}

export const statusStore = createLiveStore<StatusState>({
    initial: INITIAL,
    intervalMs: POLL_INTERVAL_MS,
    fetch: () => axios.get(apiRoutes.serverStatus, { timeout: STATUS_TIMEOUT_MS }).then((r) => {
        if (r.status !== 200) { throw new Error(`HTTP ${r.status}`); }
        return r.data;
    }),
    onData: applyStatus,
    onError: (prev) => (prev.live === false ? prev : { ...prev, live: false }),
    // An older server without the history endpoint simply leaves the live polls alone
    resume: {
        afterGapMs: 15_000,
        fetch: () => axios.get(`${apiRoutes.serverStatus}/history`, { timeout: STATUS_TIMEOUT_MS }).then((r) => {
            if (r.status !== 200) { throw new Error(`HTTP ${r.status}`); }
            return r.data;
        }),
        onData: applyHistory,
    },
});

/** The live server status; polling runs while at least one component uses this. */
export function useServerStatus(): StatusState {
    return useSyncExternalStore(statusStore.subscribe, statusStore.getSnapshot);
}

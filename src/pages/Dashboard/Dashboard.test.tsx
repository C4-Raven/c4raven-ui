import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n, { type TFunction } from 'i18next';
import { initReactI18next } from 'react-i18next';
import { MemoryRouter } from 'react-router';
import { act, render, screen, within } from '@test-utils';

const api = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('../../axios_config', () => ({ default: api }));
vi.mock('../../features', () => ({ useFeatures: () => ({ takServer: false }) }));

import Dashboard from './Dashboard';
import { trafficStore } from './MessageTraffic';
import { formatElapsed } from './RecordingFor';
import { applyHistory, applyStatus, HISTORY_WINDOW_MS, statusStore, type StatusState } from './statusStore';

i18n.use(initReactI18next).init({
    lng: 'en',
    resources: {},
    keySeparator: false,
    nsSeparator: false,
    interpolation: { escapeValue: false },
});

const EMPTY: StatusState = { status: null, live: null, history: [], network: null, netBase: null, startedAt: null };

function statusBody(over: Record<string, unknown> = {}) {
    return {
        online_euds: 4,
        cpu_percent: 12,
        memory: { used: 2 * 1024 ** 3, total: 8 * 1024 ** 3, percent: 80 },
        disk_usage: { used: 90, free: 10 * 1024 ** 3, total: 100 * 1024 ** 3, percent: 93 },
        server_version: '2.5.29',
        python_version: '3.12.3',
        server_uptime: 3600,
        server_start_time: '2026-12-20T08:00:00Z',
        system_uptime: 90000,
        system_boot_time: '2026-12-19T07:00:00Z',
        uname: { node: 'raven-box', system: 'Linux', release: '7.0.0-48-generic', version: '#48-Ubuntu SMP PREEMPT_DYNAMIC', machine: 'x86_64' },
        os_release: { NAME: 'Ubuntu', PRETTY_NAME: 'Ubuntu 26.04 LTS', VERSION: '26.04 LTS (Resolute Raccoon)', VERSION_CODENAME: 'resolute' },
        network: { bytes_recv: 1000, bytes_sent: 500 },
        ...over,
    };
}

describe('applyStatus', () => {
    it('works out the network rate from counter growth', () => {
        const a = applyStatus(EMPTY, statusBody(), 10_000);
        expect(a.network).toBeNull();
        expect(a.history[0].netRecv).toBeNull();
        const b = applyStatus(a, statusBody({ network: { bytes_recv: 3000, bytes_sent: 1500 } }), 12_000);
        expect(b.network).toEqual({ recvRate: 1000, sentRate: 500 });
        expect(b.history.map((p) => p.netRecv)).toEqual([null, 1000]);
    });

    it('restarts the rate baseline after a long pause instead of averaging over it', () => {
        const a = applyStatus(EMPTY, statusBody(), 10_000);
        const b = applyStatus(a, statusBody({ network: { bytes_recv: 900_000, bytes_sent: 1500 } }), 70_000);
        expect(b.network).toBeNull();
        expect(b.netBase).toEqual({ received: 900_000, sent: 1500, at: 70_000 });
    });

    it('keeps an hour of history by time', () => {
        let s = EMPTY;
        for (let at = 0; at <= HISTORY_WINDOW_MS + 10_000; at += 1000) {
            s = applyStatus(s, statusBody(), at);
        }
        expect(s.history[0].time).toBeGreaterThan(s.history[s.history.length - 1].time - HISTORY_WINDOW_MS);
        expect(s.history).toHaveLength(HISTORY_WINDOW_MS / 1000);
        expect(s.live).toBe(true);
    });
});

describe('formatElapsed', () => {
    const t = i18n.t.bind(i18n) as unknown as TFunction;
    it('reads in seconds, then minutes and seconds, then hours and minutes', () => {
        expect(formatElapsed(t, 0)).toBe('0 s');
        expect(formatElapsed(t, 45_900)).toBe('45 s');
        expect(formatElapsed(t, (12 * 60 + 5) * 1000)).toBe('12 min 05 s');
        expect(formatElapsed(t, (65 * 60 + 59) * 1000)).toBe('1 h 05 min');
        expect(formatElapsed(t, -5000)).toBe('0 s');
    });
});

describe('applyStatus recording start', () => {
    it('keeps the first sample time while samples keep coming, and restarts after a long pause', () => {
        let s = applyStatus(EMPTY, statusBody(), 10_000);
        expect(s.startedAt).toBe(10_000);
        for (let at = 11_000; at <= HISTORY_WINDOW_MS + 60_000; at += 1000) {
            s = applyStatus(s, statusBody(), at);
        }
        // Older samples have left the window, but the recording has been going since the start
        expect(s.startedAt).toBe(10_000);
        const later = HISTORY_WINDOW_MS * 3;
        s = applyStatus(s, statusBody(), later);
        expect(s.startedAt).toBe(later);
    });
});

describe('applyHistory', () => {
    const serverHistory = (over: Record<string, unknown> = {}) => ({
        server_now: 5000,
        interval: 10,
        window: 3600,
        recording_since: 1000,
        samples: [
            { time: 4980, cpu: 30, memory: 40, disk: 50, net_recv: null, net_sent: null },
            { time: 4990, cpu: 31, memory: 41, disk: 51, net_recv: 100, net_sent: 50 },
        ],
        ...over,
    });

    it('moves server samples onto the browser clock and fills the hole before the live points', () => {
        // The browser clock runs 7 s ahead of the server's
        const at = 5_007_000;
        let s = applyStatus(EMPTY, statusBody(), 4_900_000); // a local point before the server's history
        s = applyStatus(s, statusBody(), 5_006_000);
        const next = applyHistory(s, serverHistory(), at);
        // The older local point stays (from before a raven restart); the line breaks after it
        expect(next.history.map((p) => p.time)).toEqual([4_900_000, 4_987_000, 4_997_000, 5_006_000]);
        expect(next.history[2]).toMatchObject({ cpu: 31, memory: 41, disk: 51, netRecv: 100, netSent: 50 });
        // Recording since the server's sampler started, on the browser clock
        expect(next.startedAt).toBe(1_007_000);
        expect(next.status).toBe(s.status);
    });

    it('counts the recording from the server start, not from local points before a restart', () => {
        const s = applyStatus(EMPTY, statusBody(), 4_900_000);
        const next = applyHistory(s, serverHistory({ recording_since: 4970 }), 5_000_000);
        expect(next.startedAt).toBe(4_970_000);
    });

    it('replaces local points inside the span the server history covers', () => {
        let s = applyStatus(EMPTY, statusBody(), 4_985_000);
        s = applyStatus(s, statusBody(), 4_986_000);
        const next = applyHistory(s, serverHistory(), 5_000_000);
        expect(next.history.map((p) => p.time)).toEqual([4_980_000, 4_990_000]);
    });

    it('keeps live points that arrive while the history request is in flight', () => {
        let s = applyStatus(EMPTY, statusBody(), 4_995_000);
        s = applyStatus(s, statusBody(), 4_996_000);
        const next = applyHistory(s, serverHistory(), 5_000_000);
        expect(next.history.map((p) => p.time)).toEqual([4_980_000, 4_990_000, 4_995_000, 4_996_000]);
    });

    it('stays as it was for an empty or broken reply', () => {
        const s = applyStatus(EMPTY, statusBody(), 10_000);
        expect(applyHistory(s, serverHistory({ samples: [] }), 11_000)).toBe(s);
        expect(applyHistory(s, { nope: true }, 11_000)).toBe(s);
        expect(applyHistory(s, null, 11_000)).toBe(s);
    });

    it('drops samples older than the window', () => {
        const old = { time: 5000 - HISTORY_WINDOW_MS / 1000 - 10, cpu: 1, memory: 1, disk: 1, net_recv: null, net_sent: null };
        const next = applyHistory(EMPTY, serverHistory({ samples: [old, ...serverHistory().samples] }), 5_000_000);
        expect(next.history.map((p) => p.time)).toEqual([4_980_000, 4_990_000]);
    });

    it('lets later live polls keep the server recording start', () => {
        const s = applyHistory(EMPTY, serverHistory(), 5_000_000);
        const next = applyStatus(s, statusBody(), 5_001_000);
        expect(next.startedAt).toBe(1_000_000);
        expect(next.history).toHaveLength(3);
    });
});

describe('Dashboard', () => {
    beforeEach(() => {
        vi.useFakeTimers({ shouldAdvanceTime: false });
        statusStore.reset();
        trafficStore.reset();
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
        api.get.mockReset();
        api.get.mockImplementation((url: string) => {
            if (url === '/api/status') { return Promise.resolve({ status: 200, data: statusBody() }); }
            return Promise.reject(new Error('not in this test'));
        });
    });
    afterEach(() => {
        vi.useRealTimers();
    });

    const show = () => render(<MemoryRouter><Dashboard /></MemoryRouter>);

    it('shows state words for each threshold and the trimmed server details', async () => {
        show();
        await act(() => vi.advanceTimersByTimeAsync(0));

        const card = (name: string) => screen.getByRole('region', { name });
        expect(within(card('CPU')).getByText('Normal')).toBeInTheDocument();
        expect(within(card('CPU')).getByText('12%')).toBeInTheDocument();
        expect(within(card('Memory')).getByText('High')).toBeInTheDocument();
        expect(within(card('Memory')).getByText('2 GiB / 8 GiB')).toBeInTheDocument();
        expect(within(card('Disk')).getByText('Critical')).toBeInTheDocument();
        expect(within(card('Disk')).getByText('10 GiB free of 100 GiB')).toBeInTheDocument();
        expect(card('Disk')).toHaveAttribute('data-state', 'critical');
        expect(screen.queryByRole('region', { name: 'Online EUDs' })).not.toBeInTheDocument();
        expect(screen.getByRole('link', { name: '4 EUDs online' })).toHaveAttribute('href', '/euds');
        expect(screen.getByRole('img', { name: 'CPU, last 60 minutes, now 12%' })).toBeInTheDocument();

        expect(screen.getByText('2.5.29')).toBeInTheDocument();
        expect(screen.getByText('Ubuntu 26.04 LTS')).toBeInTheDocument();
        expect(screen.getByText('7.0.0-48-generic')).toBeInTheDocument();
        expect(screen.getByText('x86_64')).toBeInTheDocument();
        expect(screen.getAllByText('raven-box').length).toBeGreaterThan(0);
        expect(screen.getByText('Up 1 hour')).toBeInTheDocument();
        // Removed: kernel build string, OS code name, UI commit row, Python row
        expect(screen.queryByText(/PREEMPT_DYNAMIC/)).not.toBeInTheDocument();
        expect(screen.queryByText(/resolute/i)).not.toBeInTheDocument();
        expect(screen.queryByText(/Raccoon/)).not.toBeInTheDocument();
        expect(screen.queryByText('UI commit')).not.toBeInTheDocument();
        expect(screen.queryByText('Python')).not.toBeInTheDocument();
        expect(screen.queryByText('Code name')).not.toBeInTheDocument();
    });

    it('shows the last values at once when coming back, without a new empty state', async () => {
        const first = show();
        await act(() => vi.advanceTimersByTimeAsync(2000));
        const statusCalls = () => api.get.mock.calls.filter(([url]) => url === '/api/status').length;
        expect(statusCalls()).toBe(3); // at 0, 1 and 2 s
        first.unmount();

        const calls = api.get.mock.calls.length;
        await act(() => vi.advanceTimersByTimeAsync(10_000));
        // Nothing polls while the page is away
        expect(api.get.mock.calls.length).toBe(calls);

        api.get.mockImplementation(() => new Promise(() => {})); // the next reply never comes
        show();
        expect(within(screen.getByRole('region', { name: 'CPU' })).getByText('12%')).toBeInTheDocument();
        expect(screen.getByText('Live')).toBeInTheDocument();
        expect(screen.getByText('2.5.29')).toBeInTheDocument();
    });

    it('says how long the resource graphs have been recording, and keeps counting', async () => {
        show();
        await act(() => vi.advanceTimersByTimeAsync(0));
        expect(screen.getByTestId('recording-for')).toHaveTextContent('Recording for 0 s');
        await act(() => vi.advanceTimersByTimeAsync(65_000));
        expect(screen.getByTestId('recording-for')).toHaveTextContent('Recording for 1 min 05 s');
    });

    it('loads the server history on open, so the charts and recording time have no hole', async () => {
        vi.setSystemTime(new Date('2026-12-20T10:00:00Z'));
        const now = Date.now() / 1000;
        api.get.mockImplementation((url: string) => {
            if (url === '/api/status') { return Promise.resolve({ status: 200, data: statusBody() }); }
            if (url === '/api/status/history') {
                return Promise.resolve({
                    status: 200,
                    data: {
                        server_now: now,
                        recording_since: now - 2 * 3600,
                        samples: [{ time: now - 20, cpu: 50, memory: 60, disk: 70, net_recv: 1, net_sent: 2 }],
                    },
                });
            }
            return Promise.reject(new Error('not in this test'));
        });
        show();
        await act(() => vi.advanceTimersByTimeAsync(0));
        expect(api.get.mock.calls.filter(([url]) => url === '/api/status/history')).toHaveLength(1);
        expect(screen.getByTestId('recording-for')).toHaveTextContent('Recording for 2 h 00 min');
        // Peak comes from the server sample, taken while the page was closed
        expect(within(screen.getByRole('region', { name: 'CPU' })).getByText('Peak 50%')).toBeInTheDocument();
        await act(() => vi.advanceTimersByTimeAsync(5000));
        expect(api.get.mock.calls.filter(([url]) => url === '/api/status/history')).toHaveLength(1);
    });

    it('gives the status request a timeout, so a hung reply cannot stop polling', async () => {
        show();
        await act(() => vi.advanceTimersByTimeAsync(0));
        const call = api.get.mock.calls.find(([url]) => url === '/api/status');
        expect(call?.[1]).toMatchObject({ timeout: 5000 });
    });

    it('marks values as stale when the server stops answering', async () => {
        show();
        await act(() => vi.advanceTimersByTimeAsync(0));
        api.get.mockImplementation(() => Promise.reject(new Error('down')));
        await act(() => vi.advanceTimersByTimeAsync(1000));
        expect(screen.getByText('Server not responding')).toBeInTheDocument();
        expect(within(screen.getByRole('region', { name: 'CPU' })).getByText('No reply')).toBeInTheDocument();
        expect(within(screen.getByRole('region', { name: 'CPU' })).queryByText('Normal')).not.toBeInTheDocument();
    });

    it('keeps message traffic across visits', async () => {
        const summary = {
            totals: {
                cot_received: 120, cot_sent: 80, bytes_received: 1024, bytes_sent: 2048, cot_dropped: 0, auth_failures: 0,
                connections_accepted: 3, cot_parsed: 120, cot_parse_errors: 0, data_package_uploads: 1, data_package_downloads: 2,
            },
            received_by_category: {}, sent_by_category: {}, dropped_by_reason: {}, connections: { tls: 2 },
            euds_connected: 2, rate: { received_per_minute: 30, sent_per_minute: 20 },
            history: [
                { timestamp: '2026-12-20T10:00:00Z', received: 10, sent: 5, euds_connected: 2 },
                { timestamp: '2026-12-20T10:01:00Z', received: 30, sent: 20, euds_connected: 2 },
            ],
            history_minutes: 60, queue_depth: 0, video_streams_active: null, database_size: null, sources: [],
        };
        api.get.mockImplementation((url: string) => Promise.resolve({
            status: 200,
            data: url === '/api/status' ? statusBody() : summary,
        }));
        vi.setSystemTime(new Date('2026-12-20T10:05:30Z'));
        const first = show();
        await act(() => vi.advanceTimersByTimeAsync(0));
        expect(screen.getByText('30/min')).toBeInTheDocument();
        // Counted from the oldest traffic sample (10:00:00), next to the resource label
        const traffic = () => screen.getAllByTestId('recording-for')
            .find((el) => el.getAttribute('datetime') === '2026-12-20T10:00:00.000Z');
        expect(traffic()).toHaveTextContent('Recording for 5 min 30 s');
        await act(() => vi.advanceTimersByTimeAsync(1000));
        expect(traffic()).toHaveTextContent('Recording for 5 min 31 s');
        first.unmount();

        api.get.mockImplementation(() => new Promise(() => {}));
        show();
        expect(screen.getByText('Message traffic')).toBeInTheDocument();
        expect(screen.getByText('30/min')).toBeInTheDocument();
    });
});

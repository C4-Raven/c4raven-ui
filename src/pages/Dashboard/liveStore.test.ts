import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLiveStore } from './liveStore';

let hidden = false;
const setHidden = (value: boolean) => {
    hidden = value;
    document.dispatchEvent(new Event('visibilitychange'));
};

function makeStore() {
    let n = 0;
    const fetch = vi.fn(() => Promise.resolve(++n));
    const store = createLiveStore<number[]>({
        initial: [],
        intervalMs: 1000,
        fetch,
        onData: (prev, data) => [...prev, data as number],
    });
    return { store, fetch };
}

describe('createLiveStore', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        hidden = false;
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    });
    afterEach(() => {
        vi.useRealTimers();
    });

    it('does not poll without a subscriber', async () => {
        const { fetch } = makeStore();
        await vi.advanceTimersByTimeAsync(5000);
        expect(fetch).not.toHaveBeenCalled();
    });

    it('polls at once on subscribe, then every interval, and stops after the last unsubscribe', async () => {
        const { store, fetch } = makeStore();
        const off = store.subscribe(() => {});
        await vi.advanceTimersByTimeAsync(0);
        expect(fetch).toHaveBeenCalledTimes(1);
        await vi.advanceTimersByTimeAsync(3000);
        expect(fetch).toHaveBeenCalledTimes(4);
        off();
        await vi.advanceTimersByTimeAsync(5000);
        expect(fetch).toHaveBeenCalledTimes(4);
    });

    it('keeps its data across unsubscribe and resubscribe', async () => {
        const { store } = makeStore();
        const off = store.subscribe(() => {});
        await vi.advanceTimersByTimeAsync(2000);
        const before = store.getSnapshot();
        expect(before).toEqual([1, 2, 3]);
        off();
        // Remounting right away: the same snapshot, no reset and no duplicate poll
        const off2 = store.subscribe(() => {});
        expect(store.getSnapshot()).toBe(before);
        await vi.advanceTimersByTimeAsync(0);
        expect(store.getSnapshot()).toBe(before);
        await vi.advanceTimersByTimeAsync(1000);
        expect(store.getSnapshot()).toEqual([1, 2, 3, 4]);
        off2();
    });

    it('pauses while the tab is hidden and polls at once when it is shown again', async () => {
        const { store, fetch } = makeStore();
        const off = store.subscribe(() => {});
        await vi.advanceTimersByTimeAsync(0);
        expect(fetch).toHaveBeenCalledTimes(1);
        setHidden(true);
        await vi.advanceTimersByTimeAsync(10_000);
        expect(fetch).toHaveBeenCalledTimes(1);
        setHidden(false);
        await vi.advanceTimersByTimeAsync(0);
        expect(fetch).toHaveBeenCalledTimes(2);
        off();
    });

    it('does not start polling when subscribed in a hidden tab', async () => {
        const { store, fetch } = makeStore();
        hidden = true;
        const off = store.subscribe(() => {});
        await vi.advanceTimersByTimeAsync(3000);
        expect(fetch).not.toHaveBeenCalled();
        off();
    });

    it('never has two requests in flight', async () => {
        let release: (v: number) => void = () => {};
        const fetch = vi.fn(() => new Promise<number>((r) => { release = r; }));
        const store = createLiveStore<number | null>({ initial: null, intervalMs: 1000, fetch, onData: (_p, d) => d as number });
        const off = store.subscribe(() => {});
        await vi.advanceTimersByTimeAsync(3500);
        expect(fetch).toHaveBeenCalledTimes(1);
        release(7);
        await vi.advanceTimersByTimeAsync(1000);
        expect(store.getSnapshot()).toBe(7);
        expect(fetch).toHaveBeenCalledTimes(2);
        off();
    });

    it('notifies subscribers only when the state changes', async () => {
        const fetch = vi.fn(() => Promise.resolve('same'));
        const store = createLiveStore<string>({ initial: 'same', intervalMs: 1000, fetch, onData: (prev) => prev });
        const listener = vi.fn();
        const off = store.subscribe(listener);
        await vi.advanceTimersByTimeAsync(3000);
        expect(listener).not.toHaveBeenCalled();
        off();
    });

    it('runs the resume request when polling starts and after a hidden tab, not on every poll', async () => {
        const fetch = vi.fn(() => Promise.resolve('live'));
        const resumeFetch = vi.fn(() => Promise.resolve('history'));
        const store = createLiveStore<string[]>({
            initial: [],
            intervalMs: 1000,
            fetch,
            onData: (prev, d) => [...prev, d as string],
            resume: { fetch: resumeFetch, onData: (prev, d) => [...prev, d as string] },
        });
        const off = store.subscribe(() => {});
        await vi.advanceTimersByTimeAsync(3000);
        expect(resumeFetch).toHaveBeenCalledTimes(1);
        expect(store.getSnapshot()).toContain('history');
        setHidden(true);
        await vi.advanceTimersByTimeAsync(10_000);
        setHidden(false);
        await vi.advanceTimersByTimeAsync(0);
        expect(resumeFetch).toHaveBeenCalledTimes(2);
        // A quick remount (StrictMode, route hop) does not fetch it again
        off();
        const off2 = store.subscribe(() => {});
        await vi.advanceTimersByTimeAsync(0);
        expect(resumeFetch).toHaveBeenCalledTimes(2);
        off2();
    });

    it('also catches up when a reply comes long after the previous one in a visible tab', async () => {
        let up = true;
        const fetch = vi.fn(() => (up ? Promise.resolve(1) : Promise.reject(new Error('down'))));
        const resumeFetch = vi.fn(() => Promise.resolve(0));
        const store = createLiveStore<number[]>({
            initial: [],
            intervalMs: 1000,
            fetch,
            onData: (prev, d) => [...prev, d as number],
            onError: (prev) => prev,
            resume: { afterGapMs: 5000, fetch: resumeFetch, onData: (prev) => prev },
        });
        const off = store.subscribe(() => {});
        await vi.advanceTimersByTimeAsync(3000);
        expect(resumeFetch).toHaveBeenCalledTimes(1);
        up = false;
        await vi.advanceTimersByTimeAsync(10_000);
        expect(resumeFetch).toHaveBeenCalledTimes(1);
        up = true;
        await vi.advanceTimersByTimeAsync(1000);
        expect(resumeFetch).toHaveBeenCalledTimes(2);
        await vi.advanceTimersByTimeAsync(3000);
        expect(resumeFetch).toHaveBeenCalledTimes(2);
        off();
    });

    it('keeps polling when the resume request fails', async () => {
        const fetch = vi.fn(() => Promise.resolve(1));
        const onError = vi.fn((prev: number[]) => prev);
        const store = createLiveStore<number[]>({
            initial: [],
            intervalMs: 1000,
            fetch,
            onData: (prev, d) => [...prev, d as number],
            onError,
            resume: { fetch: () => Promise.reject(new Error('404')), onData: (prev) => prev },
        });
        const off = store.subscribe(() => {});
        await vi.advanceTimersByTimeAsync(2000);
        expect(store.getSnapshot()).toEqual([1, 1, 1]);
        expect(onError).not.toHaveBeenCalled();
        off();
    });
});

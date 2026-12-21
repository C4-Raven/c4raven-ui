/**
 * A tiny polled store for useSyncExternalStore. It lives at module level, so the last
 * values and history survive route changes: leaving the Dashboard and coming back shows
 * them straight away instead of an empty page that fills in again.
 *
 * It polls only while something is subscribed and the browser tab is visible. When the
 * tab becomes visible again (or the first subscriber mounts) it polls at once, unless the
 * last attempt is younger than one interval (StrictMode's mount/unmount/mount, quick
 * route hops). After such a pause it can also run an optional `resume` request, to fill
 * in what happened while nobody was looking.
 */
export interface LiveStore<S> {
    subscribe: (listener: () => void) => () => void;
    getSnapshot: () => S;
    /** Tests only: stop polling and forget everything. */
    reset: () => void;
}

export interface LiveStoreOptions<S> {
    initial: S;
    intervalMs: number;
    fetch: () => Promise<unknown>;
    /** The next state from a reply; `at` is when it arrived (ms). */
    onData: (prev: S, data: unknown, at: number) => S;
    /** The next state after a failed request (keep the last values). */
    onError?: (prev: S, error: unknown) => S;
    /**
     * Fetched once each time polling starts again after a pause (first subscriber, tab
     * visible again). Its failure is ignored: the live polls go on as before.
     */
    resume?: {
        /**
         * Also fetched when a reply comes this long after the previous one although the tab
         * stayed visible (laptop asleep, server unreachable for a while).
         */
        afterGapMs?: number;
        fetch: () => Promise<unknown>;
        onData: (prev: S, data: unknown, at: number) => S;
    };
}

export function createLiveStore<S>(options: LiveStoreOptions<S>): LiveStore<S> {
    const { initial, intervalMs, fetch, onData, onError, resume } = options;
    const listeners = new Set<() => void>();
    let state = initial;
    let timer: ReturnType<typeof setInterval> | null = null;
    let inFlight = false;
    let resumeInFlight = false;
    let lastAttempt = 0;
    let lastReply = 0;
    // Bumped by reset() so a reply to an earlier generation is ignored.
    let generation = 0;

    const set = (next: S) => {
        if (next === state) { return; }
        state = next;
        listeners.forEach((l) => l());
    };

    const catchUp = () => {
        if (!resume || resumeInFlight) { return; }
        resumeInFlight = true;
        const gen = generation;
        resume.fetch()
            .then((data) => { if (gen === generation) { set(resume.onData(state, data, Date.now())); } })
            .catch(() => {})
            .finally(() => { if (gen === generation) { resumeInFlight = false; } });
    };

    const tick = () => {
        if (inFlight) { return; }
        inFlight = true;
        lastAttempt = Date.now();
        const gen = generation;
        fetch()
            .then((data) => {
                if (gen !== generation) { return; }
                const at = Date.now();
                const gap = resume?.afterGapMs;
                if (gap !== undefined && lastReply > 0 && at - lastReply > gap) { catchUp(); }
                lastReply = at;
                set(onData(state, data, at));
            })
            .catch((err) => { if (gen === generation && onError) { set(onError(state, err)); } })
            .finally(() => { if (gen === generation) { inFlight = false; } });
    };

    const stop = () => {
        // start() catches up after this pause itself
        lastReply = 0;
        if (timer !== null) {
            clearInterval(timer);
            timer = null;
        }
    };

    const start = () => {
        if (document.hidden || timer !== null) { return; }
        timer = setInterval(tick, intervalMs);
        if (Date.now() - lastAttempt >= intervalMs) {
            catchUp();
            tick();
        }
    };

    const onVisibility = () => (document.hidden ? stop() : start());

    // Stable function identities: useSyncExternalStore resubscribes when they change.
    const subscribe = (listener: () => void) => {
        listeners.add(listener);
        if (listeners.size === 1) {
            document.addEventListener('visibilitychange', onVisibility);
            start();
        }
        return () => {
            listeners.delete(listener);
            if (listeners.size === 0) {
                stop();
                document.removeEventListener('visibilitychange', onVisibility);
            }
        };
    };

    const reset = () => {
        stop();
        document.removeEventListener('visibilitychange', onVisibility);
        listeners.clear();
        state = initial;
        inFlight = false;
        resumeInFlight = false;
        lastAttempt = 0;
        lastReply = 0;
        generation += 1;
    };

    return { subscribe, getSnapshot: () => state, reset };
}

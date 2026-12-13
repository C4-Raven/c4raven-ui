import { useCallback, useMemo, useState } from 'react';
import type { PingResult } from './types';

/** The server allows one ping per device every 15 s. */
export const COOLDOWN_S = 15;
/** Results kept per device for the session. */
export const KEEP_RESULTS = 5;

export interface PingLog {
    /** Newest first, at most 5 per device. */
    results: (uid: string) => PingResult[];
    /** The newest result of each device (for the table's Last ping column). */
    latest: ReadonlyMap<string, PingResult>;
    record: (uid: string, result: PingResult) => void;
    /** When the next ping to this device is allowed (local ms epoch), or 0. */
    cooldownUntil: (uid: string) => number;
    startCooldown: (uid: string, seconds?: number) => void;
}

/**
 * Ping results and cooldowns, per device, kept at page level so they survive closing and
 * reopening the drawer and feed the table. Ping-all results are recorded here too.
 */
export function usePingLog(): PingLog {
    const [byUid, setByUid] = useState<ReadonlyMap<string, PingResult[]>>(() => new Map());
    const [cooldowns, setCooldowns] = useState<ReadonlyMap<string, number>>(() => new Map());

    const record = useCallback((uid: string, result: PingResult) => {
        setByUid((prev) => {
            const list = prev.get(uid) ?? [];
            // The same result seen twice (a ping-all job polled again) is kept once
            if (list.some((r) => r.at === result.at && r.method === result.method)) { return prev; }
            const next = new Map(prev);
            next.set(uid, [result, ...list].slice(0, KEEP_RESULTS));
            return next;
        });
    }, []);

    const startCooldown = useCallback((uid: string, seconds: number = COOLDOWN_S) => {
        setCooldowns((prev) => new Map(prev).set(uid, Date.now() + Math.max(0, seconds) * 1000));
    }, []);

    const latest = useMemo(() => {
        const out = new Map<string, PingResult>();
        byUid.forEach((list, uid) => { if (list[0]) { out.set(uid, list[0]); } });
        return out;
    }, [byUid]);

    const results = useCallback((uid: string) => byUid.get(uid) ?? [], [byUid]);
    const cooldownUntil = useCallback((uid: string) => cooldowns.get(uid) ?? 0, [cooldowns]);

    return { results, latest, record, cooldownUntil, startCooldown };
}

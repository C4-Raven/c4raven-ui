import { useCallback, useEffect, useRef, useState } from 'react';
import { apiErrorOf, fetchNetworks, fetchTopology } from './api';
import type { NetworksResponse, Topology } from './types';

/** How often the topology and the networks are re-read. */
export const POLL_MS = 10_000;

export interface RadioData {
    topology: Topology | null;
    networks: NetworksResponse | null;
    /** Local time (ms) the last fully successful poll arrived; null before the first. */
    updatedAt: number | null;
    /** The last poll failed (the data shown is from `updatedAt`). */
    failed: boolean;
    /** The server answered 404 not_available: TAK Server mode. */
    notAvailable: boolean;
    /** Nothing has arrived yet and the first poll is still running. */
    loading: boolean;
    /** Re-read now (after a change), and restart the 10 s clock. */
    reload: () => Promise<void>;
}

/**
 * Polls GET /api/radio/topology and /api/radio/networks together every 10 s. A slow answer
 * never overlaps the next one (a timeout is set only after each round). A failed round keeps
 * whatever was known and says so; it is retried on the next tick.
 */
export function useRadioData(enabled = true): RadioData {
    const [topology, setTopology] = useState<Topology | null>(null);
    const [networks, setNetworks] = useState<NetworksResponse | null>(null);
    const [updatedAt, setUpdatedAt] = useState<number | null>(null);
    const [failed, setFailed] = useState(false);
    const [notAvailable, setNotAvailable] = useState(false);
    const [loading, setLoading] = useState(enabled);
    const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const alive = useRef(true);
    const round = useRef(0);

    const poll = useCallback(async () => {
        clearTimeout(timer.current);
        const mine = ++round.current;
        const [topo, nets] = await Promise.allSettled([fetchTopology(), fetchNetworks()]);
        // A newer round (a reload during this one) owns the state now
        if (!alive.current || mine !== round.current) { return; }
        if (topo.status === 'fulfilled') { setTopology(topo.value); }
        if (nets.status === 'fulfilled') { setNetworks(nets.value); }
        const errors = [topo, nets].flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
        const gone = errors.some((e) => {
            const { status, body } = apiErrorOf(e);
            return status === 404 && body?.error === 'not_available';
        });
        if (gone) {
            setNotAvailable(true);
            setLoading(false);
            return;
        }
        setFailed(errors.length > 0);
        if (errors.length === 0) { setUpdatedAt(Date.now()); }
        setLoading(false);
        timer.current = setTimeout(() => { void poll(); }, POLL_MS);
    }, []);

    useEffect(() => {
        alive.current = true;
        if (enabled) { void poll(); }
        return () => {
            alive.current = false;
            clearTimeout(timer.current);
        };
    }, [enabled, poll]);

    return { topology, networks, updatedAt, failed, notAvailable, loading: loading && !topology, reload: poll };
}

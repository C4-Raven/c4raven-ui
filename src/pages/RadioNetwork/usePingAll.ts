import { useCallback, useEffect, useRef, useState } from 'react';
import { cancelJob, fetchJob, startPingAll } from './api';
import type { JobResult, PingJob, PingResult } from './types';

/** How often a running ping-all job is re-read. */
export const JOB_POLL_MS = 1000;

export interface PingAllRun {
    networkId: number;
    networkName: string;
    job: PingJob;
}

export interface PingAll {
    run: PingAllRun | null;
    running: boolean;
    /** Starts the job; throws the request error (busy, offline…) for the caller to show. */
    start: (networkId: number, networkName: string) => Promise<void>;
    cancel: () => Promise<void>;
    /** Hide a finished run's progress bar. */
    dismiss: () => void;
}

const asResult = (r: JobResult): PingResult | null =>
    r.outcome && r.method && r.at
        ? {
            method: r.method,
            outcome: r.outcome,
            ok: r.ok ?? (r.outcome === 'pong' || r.outcome === 'reply'),
            rtt_ms: r.rtt_ms ?? null,
            sent: r.sent ?? 1,
            lost: r.lost ?? 0,
            at: r.at,
            measured_via: r.measured_via ?? null,
        }
        : null;

/**
 * One ping-all job at a time: POST /networks/<id>/ping_all, then GET /jobs/<id> every second
 * until it finishes or is cancelled. Each device's result is handed to `onResult` as it lands.
 */
export function usePingAll(onResult: (uid: string, result: PingResult) => void): PingAll {
    const [run, setRun] = useState<PingAllRun | null>(null);
    const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const alive = useRef(true);
    const resultRef = useRef(onResult);
    resultRef.current = onResult;

    useEffect(() => {
        alive.current = true;
        return () => {
            alive.current = false;
            clearTimeout(timer.current);
        };
    }, []);

    const absorb = useCallback((job: PingJob) => {
        job.results.forEach((r) => {
            const result = asResult(r);
            if (result) { resultRef.current(r.uid, result); }
        });
        setRun((prev) => (prev && prev.job.job_id === job.job_id ? { ...prev, job } : prev));
    }, []);

    const poll = useCallback((jobId: string) => {
        clearTimeout(timer.current);
        timer.current = setTimeout(() => {
            fetchJob(jobId)
                .then((job) => {
                    if (!alive.current) { return; }
                    absorb(job);
                    if (!job.finished) { poll(jobId); }
                })
                .catch(() => {
                    // A missed poll is retried; the job keeps running on the server
                    if (alive.current) { poll(jobId); }
                });
        }, JOB_POLL_MS);
    }, [absorb]);

    const start = useCallback(async (networkId: number, networkName: string) => {
        const { job_id } = await startPingAll(networkId);
        if (!alive.current) { return; }
        setRun({
            networkId,
            networkName,
            job: {
                job_id,
                network_id: networkId,
                total: 0,
                done: 0,
                current: null,
                results: [],
                skipped: 0,
                finished: false,
                cancelled: false,
            },
        });
        poll(job_id);
    }, [poll]);

    const cancel = useCallback(async () => {
        if (!run || run.job.finished) { return; }
        clearTimeout(timer.current);
        try {
            const job = await cancelJob(run.job.job_id);
            if (alive.current) {
                absorb(job);
                // The server stops after the device it is on: keep reading until it says so
                if (!job.finished) { poll(job.job_id); }
            }
        } catch {
            // Already gone or finished: show it as stopped
            if (alive.current) {
                setRun((prev) => (prev ? { ...prev, job: { ...prev.job, finished: true, cancelled: true, current: null } } : prev));
            }
        }
    }, [run, absorb, poll]);

    const dismiss = useCallback(() => {
        clearTimeout(timer.current);
        setRun(null);
    }, []);

    return { run, running: !!run && !run.job.finished, start, cancel, dismiss };
}

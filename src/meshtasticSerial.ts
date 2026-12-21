/**
 * Meshtastic gateway over USB, relayed by this page.
 *
 * The page opens the radio with Web Serial (Chrome and Edge on a computer) and only moves bytes:
 * it cuts the radio's serial stream into frames (0x94 0xC3, a 16-bit big-endian length, then a
 * FromRadio protobuf) and posts them to the server, and writes back the ToRadio protobufs the
 * server returns, framed the same way. The server decodes everything (raven/meshtastic_relay.py).
 *
 * One relay runs for the whole app (usbRelay below), not for the Meshtastic page: moving to another
 * page keeps it going. It ticks from a worker, which background tabs don't slow down, and it
 * reopens the radio by itself when the radio restarts (setting it up restarts it).
 */
import { useSyncExternalStore } from 'react';
import axios from './axios_config';
import { apiRoutes } from './apiRoutes';

const START1 = 0x94;
const START2 = 0xc3;
export const MAX_FRAME = 512;
const MAX_PENDING = 400;
const BATCH = 200;

// --------------------------------------------------------------------------- framing

/** Turns raw serial chunks into frame payloads, skipping the radio's log text between frames. */
export class FrameReader {
    private buf: number[] = [];

    push(chunk: Uint8Array): Uint8Array[] {
        for (const b of chunk) {this.buf.push(b);}
        const frames: Uint8Array[] = [];
        for (;;) {
            // Drop everything before a frame start
            let start = -1;
            for (let i = 0; i + 1 < this.buf.length; i++) {
                if (this.buf[i] === START1 && this.buf[i + 1] === START2) {
                    start = i;
                    break;
                }
            }
            if (start < 0) {
                // Keep a trailing START1: its START2 may be in the next chunk
                this.buf = this.buf.length && this.buf[this.buf.length - 1] === START1 ? [START1] : [];
                return frames;
            }
            if (start > 0) {this.buf.splice(0, start);}
            if (this.buf.length < 4) {return frames;}
            const len = (this.buf[2] << 8) | this.buf[3];
            if (len > MAX_FRAME) {
                // Not a real frame (log text that happened to contain the start bytes): resync
                this.buf.splice(0, 1);
                continue;
            }
            if (this.buf.length < 4 + len) {return frames;}
            frames.push(Uint8Array.from(this.buf.slice(4, 4 + len)));
            this.buf.splice(0, 4 + len);
        }
    }
}

export function frame(payload: Uint8Array): Uint8Array {
    const out = new Uint8Array(4 + payload.length);
    out[0] = START1;
    out[1] = START2;
    out[2] = (payload.length >> 8) & 0xff;
    out[3] = payload.length & 0xff;
    out.set(payload, 4);
    return out;
}

export function toBase64(bytes: Uint8Array): string {
    let s = '';
    for (const b of bytes) {s += String.fromCharCode(b);}
    return btoa(s);
}

export function fromBase64(text: string): Uint8Array {
    const s = atob(text);
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) {out[i] = s.charCodeAt(i);}
    return out;
}

// --------------------------------------------------------------------------- Web Serial

/** The slice of the Web Serial API used here (TypeScript's DOM types don't include it yet). */
export interface SerialPortLike {
    open: (options: { baudRate: number }) => Promise<void>;
    close: () => Promise<void>;
    readable: ReadableStream<Uint8Array> | null;
    writable: WritableStream<Uint8Array> | null;
    getInfo?: () => { usbVendorId?: number; usbProductId?: number };
}
interface SerialLike {
    requestPort: (options?: object) => Promise<SerialPortLike>;
    getPorts: () => Promise<SerialPortLike[]>;
}

export function serialSupported(): boolean {
    return typeof navigator !== 'undefined' && 'serial' in navigator;
}

function serial(): SerialLike {
    return (navigator as unknown as { serial: SerialLike }).serial;
}

/** A port the browser already lets this site use that looks like the same device (a radio with
 * native USB comes back as a new port after it restarts). */
async function findSameDevice(like: { usbVendorId?: number; usbProductId?: number } | undefined): Promise<SerialPortLike | null> {
    if (!serialSupported()) {return null;}
    const ports = await serial().getPorts();
    const match = ports.find((p) => {
        const info = p.getInfo?.() ?? {};
        return like?.usbVendorId === undefined || (info.usbVendorId === like.usbVendorId && info.usbProductId === like.usbProductId);
    });
    return match ?? null;
}

/** Calls fn every ms from a worker (a background tab slows its own timers to once a minute, which
 * would end the session), or from setInterval where workers aren't available. */
function startTicker(ms: number, fn: () => void): () => void {
    if (typeof Worker !== 'undefined' && typeof Blob !== 'undefined' && typeof URL.createObjectURL === 'function') {
        try {
            const url = URL.createObjectURL(new Blob([`setInterval(() => postMessage(0), ${ms});`], { type: 'text/javascript' }));
            const worker = new Worker(url);
            let fallback: ReturnType<typeof setInterval> | null = null;
            worker.onmessage = () => fn();
            worker.onerror = () => {
                worker.terminate();
                if (!fallback) {fallback = setInterval(fn, ms);}
            };
            return () => {
                worker.terminate();
                URL.revokeObjectURL(url);
                if (fallback) {clearInterval(fallback);}
            };
        } catch { /* fall through */ }
    }
    const id = setInterval(fn, ms);
    return () => clearInterval(id);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// --------------------------------------------------------------------------- relay

export interface RelayChannel {
    index: number;
    name: string;
    uplink: boolean;
    downlink: boolean;
}

export type RelayProblem = 'mqtt_off' | 'proxy_off' | 'encryption_on' | 'no_uplink' | 'no_matching_downlink' | 'managed';

export interface RelayStatus {
    node_id: string | null;
    long_name: string;
    short_name: string;
    ready: boolean;
    channels: RelayChannel[];
    uplinked: number;
    downlinked: number;
    refused: number;
    problems: RelayProblem[];
    /** What setting the radio up would change now (mqtt_on, proxy_on, encryption_off, json_off, address_local, channel:<name>) */
    fixable?: string[];
    /** How many of the radio's channels are on the Meshtastic page */
    matching_channels?: number;
}

export type RelayState = 'idle' | 'connecting' | 'running' | 'reconnecting' | 'error';

export interface RelayEvents {
    onState: (state: RelayState, error?: string) => void;
    onStatus: (status: RelayStatus) => void;
}

export interface RelayOptions {
    /** How long to keep trying to reopen a radio that went away (it may just be restarting) */
    reconnectMs?: number;
    reconnectEveryMs?: number;
    findPort?: (like: { usbVendorId?: number; usbProductId?: number } | undefined) => Promise<SerialPortLike | null>;
    /** After a setup, how long to wait before asking the restarted radio for its config, and again */
    rehelloMs?: number;
    /** The first of those waits: the radio saves its settings, then restarts */
    firstRehelloMs?: number;
}

function apiError(err: unknown): string {
    const e = err as { response?: { data?: { error?: string } }; message?: string };
    return e?.response?.data?.error || e?.message || String(err);
}

const WAKE = new Uint8Array(32).fill(START2);
// A radio that restarts after a setup is back in 10 to 30 seconds
const RESTART_WINDOW_MS = 90_000;

export class SerialRelay {
    private port: SerialPortLike | null = null;
    private portInfo: { usbVendorId?: number; usbProductId?: number } | undefined;
    private reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
    private writer: WritableStreamDefaultWriter<Uint8Array> | null = null;
    private session: string | null = null;
    private pending: string[] = [];
    private stopTicker: (() => void) | null = null;
    private polling = false;
    private stopped = false;
    private failures = 0;
    private heartbeat = '';
    private heartbeatEvery = 60;
    private ticks = 0;
    private ready = false;
    private restartingUntil = 0;
    private nextHelloAt = 0;
    // After a setup: true until the radio has been asked for its config again (until then the
    // server still reports the settings it had before)
    private awaitingHandshake = false;
    private options: Required<RelayOptions>;

    constructor(
        private events: RelayEvents,
        private requestPort: () => Promise<SerialPortLike> = () => serial().requestPort(),
        options: RelayOptions = {},
    ) {
        this.options = {
            reconnectMs: options.reconnectMs ?? 60_000,
            reconnectEveryMs: options.reconnectEveryMs ?? 2_000,
            findPort: options.findPort ?? findSameDevice,
            rehelloMs: options.rehelloMs ?? 8_000,
            firstRehelloMs: options.firstRehelloMs ?? 15_000,
        };
    }

    get restarting(): boolean {
        return this.restartingUntil > Date.now();
    }

    async start(): Promise<void> {
        this.stopped = false;
        this.events.onState('connecting');
        try {
            // Must run straight from the click: the browser asks the user to pick the radio
            this.port = await this.requestPort();
            this.portInfo = this.port.getInfo?.();
            await this.openPort();
            const opened = await axios.post(apiRoutes.meshtasticRelay, {});
            this.session = opened.data.session;
            // Wake the radio's serial API, then ask for its config (the server's want_config)
            await this.writer?.write(WAKE);
            await this.writeFrames(opened.data.frames ?? []);
            this.heartbeat = opened.data.heartbeat;
            const pollMs: number = opened.data.poll_ms ?? 1000;
            this.heartbeatEvery = Math.max(1, Math.round((opened.data.heartbeat_ms ?? 60000) / pollMs));
            this.stopTicker = startTicker(pollMs, () => this.tick());
            this.readLoop();
            this.events.onState('running');
        } catch (err) {
            const cancelled = (err as { name?: string })?.name === 'NotFoundError';
            await this.stop();
            this.events.onState(cancelled ? 'idle' : 'error', cancelled ? undefined : apiError(err));
        }
    }

    private async openPort(): Promise<void> {
        if (!this.port) {throw new Error('No radio');}
        await this.port.open({ baudRate: 115200 });
        if (!this.port.writable || !this.port.readable) {throw new Error('The radio\'s serial port is not usable');}
        this.writer = this.port.writable.getWriter();
    }

    async stop(): Promise<void> {
        this.stopped = true;
        this.stopTicker?.();
        this.stopTicker = null;
        const session = this.session;
        this.session = null;
        if (session) {
            axios.delete(`${apiRoutes.meshtasticRelay}/${encodeURIComponent(session)}`).catch(() => undefined);
        }
        await this.releasePort();
        this.port = null;
        this.pending = [];
        this.restartingUntil = 0;
        this.awaitingHandshake = false;
    }

    private async releasePort(): Promise<void> {
        try {
            await this.reader?.cancel();
        } catch { /* already closed */ }
        try {
            this.reader?.releaseLock();
        } catch { /* already released */ }
        try {
            this.writer?.releaseLock();
        } catch { /* already released */ }
        try {
            await this.port?.close();
        } catch { /* unplugged */ }
        this.reader = null;
        this.writer = null;
    }

    private tick(): void {
        this.ticks++;
        if (this.heartbeat && this.ticks % this.heartbeatEvery === 0) {
            this.writeFrames([this.heartbeat]).catch(() => undefined);
        }
        if (this.restartingUntil && Date.now() >= this.nextHelloAt) {
            if (Date.now() > this.restartingUntil) {
                this.restartingUntil = 0;
            } else if ((this.awaitingHandshake || !this.ready) && this.writer) {
                // The radio restarted after a setup and its serial API is asleep again
                this.nextHelloAt = Date.now() + this.options.rehelloMs;
                this.rehello().catch(() => undefined);
            }
        }
        this.poll();
    }

    private async readLoop(): Promise<void> {
        const framer = new FrameReader();
        let problem = '';
        try {
            if (!this.port?.readable) {return;}
            this.reader = this.port.readable.getReader();
            for (;;) {
                const { value, done } = await this.reader.read();
                if (done) {break;}
                if (value) {
                    for (const f of framer.push(value)) {
                        this.pending.push(toBase64(f));
                    }
                    if (this.pending.length > MAX_PENDING) {
                        this.pending.splice(0, this.pending.length - MAX_PENDING);
                    }
                }
            }
        } catch (err) {
            problem = apiError(err);
        }
        if (this.stopped) {return;}
        try {
            this.reader?.releaseLock();
        } catch { /* already released */ }
        this.reader = null;
        if (this.port?.readable && problem) {
            // A recoverable read error (a framing glitch while the radio restarts): read on
            this.readLoop();
            return;
        }
        await this.reconnect(problem);
    }

    /** The radio went away (unplugged, or restarting with native USB): try to get it back. */
    private async reconnect(problem: string): Promise<void> {
        this.events.onState('reconnecting');
        this.ready = false;
        await this.releasePort();
        const deadline = Date.now() + this.options.reconnectMs;
        while (!this.stopped && Date.now() < deadline) {
            await sleep(this.options.reconnectEveryMs);
            if (this.stopped) {return;}
            try {
                const port = await this.options.findPort(this.portInfo);
                if (!port) {continue;}
                this.port = port;
                await this.openPort();
                this.readLoop();
                await this.rehello();
                this.events.onState('running');
                return;
            } catch {
                await this.releasePort();
            }
        }
        if (!this.stopped) {
            await this.stop();
            this.events.onState('error', problem ? `The radio was disconnected (${problem})` : 'The radio was disconnected');
        }
    }

    /** Wakes the radio's serial API and asks it for its config again. */
    async rehello(): Promise<void> {
        if (!this.session) {return;}
        await this.writer?.write(WAKE);
        const r = await axios.post(`${apiRoutes.meshtasticRelay}/${encodeURIComponent(this.session)}/hello`, {});
        this.awaitingHandshake = false;
        this.ready = false;
        await this.writeFrames(r.data.frames ?? []);
    }

    /** Sets the radio up for the relay (the server decides what). Returns what changed. */
    async setup(): Promise<string[]> {
        if (!this.session) {throw new Error('The relay is not running');}
        const r = await axios.post(`${apiRoutes.meshtasticRelay}/${encodeURIComponent(this.session)}/setup`, {});
        const changes: string[] = r.data.changes ?? [];
        if (r.data.restarting) {
            this.restartingUntil = Date.now() + RESTART_WINDOW_MS;
            this.nextHelloAt = Date.now() + this.options.firstRehelloMs;
            // The settings go out with the next exchange, and the radio restarts once it saves them
            this.awaitingHandshake = true;
            await this.poll();
        }
        return changes;
    }

    private async writeFrames(frames: string[]): Promise<void> {
        for (const f of frames) {
            await this.writer?.write(frame(fromBase64(f)));
        }
    }

    /** One exchange with the server: send what the radio said, write back what the mesh gets. */
    async poll(): Promise<void> {
        if (this.polling || !this.session) {return;}
        this.polling = true;
        const batch = this.pending.slice(0, BATCH);
        try {
            const r = await axios.post(`${apiRoutes.meshtasticRelay}/${encodeURIComponent(this.session)}`, { frames: batch });
            this.pending.splice(0, batch.length);
            this.failures = 0;
            if (r.data.wake) {
                // The radio said it restarted: the server is asking it for its config again
                this.awaitingHandshake = false;
                await this.writer?.write(WAKE);
            }
            await this.writeFrames(r.data.frames ?? []);
            if (r.data.status) {
                this.ready = Boolean(r.data.status.ready);
                if (this.ready && this.restartingUntil && !this.awaitingHandshake) {
                    // Back after its restart, with its settings read again
                    this.restartingUntil = 0;
                }
                this.events.onStatus(r.data.status);
            }
        } catch (err) {
            const status = (err as { response?: { status?: number } })?.response?.status;
            if (status === 404 || status === 403 || status === 401) {
                await this.stop();
                this.events.onState('error', apiError(err));
            } else if (++this.failures >= 30) {
                // Thirty seconds without the server: keep the radio, but say so
                this.events.onState('error', apiError(err));
                await this.stop();
            }
        } finally {
            this.polling = false;
        }
    }
}

// --------------------------------------------------------------------------- the app's one relay

export interface UsbRelaySnapshot {
    state: RelayState;
    error: string;
    status: RelayStatus | null;
    /** Setting the radio up: sent, waiting for it to restart and report back */
    settingUp: boolean;
    /** What the last setup changed (null: none this connection) */
    changes: string[] | null;
    setupError: string;
    autoSetup: boolean;
}

const AUTO_SETUP_KEY = 'raven.meshtasticUsbAutoSetup';

function readAutoSetup(): boolean {
    try {
        return localStorage.getItem(AUTO_SETUP_KEY) !== 'off';
    } catch {
        return true;
    }
}

export class UsbRelayStore {
    private relay: SerialRelay | null = null;
    private listeners = new Set<() => void>();
    private autoTried = false;
    private snap: UsbRelaySnapshot = {
        state: 'idle', error: '', status: null, settingUp: false, changes: null, setupError: '', autoSetup: readAutoSetup(),
    };

    constructor(private options: RelayOptions = {}) {}

    subscribe = (listener: () => void) => {
        this.listeners.add(listener);
        return () => {
            this.listeners.delete(listener);
        };
    };

    getSnapshot = () => this.snap;

    private set(patch: Partial<UsbRelaySnapshot>) {
        this.snap = { ...this.snap, ...patch };
        this.listeners.forEach((l) => l());
    }

    setAutoSetup(on: boolean) {
        try {
            localStorage.setItem(AUTO_SETUP_KEY, on ? 'on' : 'off');
        } catch { /* private mode */ }
        this.set({ autoSetup: on });
    }

    async start(requestPort?: () => Promise<SerialPortLike>) {
        if (this.relay) {return;}
        this.autoTried = false;
        this.set({ error: '', status: null, settingUp: false, changes: null, setupError: '' });
        const relay = new SerialRelay(
            {
                onState: (state, error) => {
                    if (this.relay !== relay) {return;}
                    if (state === 'idle' || state === 'error') {this.relay = null;}
                    this.set({ state, error: error ?? (state === 'error' ? this.snap.error : ''), settingUp: state === 'error' ? false : this.snap.settingUp });
                },
                onStatus: (status) => {
                    if (this.relay !== relay) {return;}
                    this.onStatus(status);
                },
            },
            requestPort,
            this.options,
        );
        this.relay = relay;
        await relay.start();
    }

    private onStatus(status: RelayStatus) {
        const fixable = status.fixable ?? [];
        let { settingUp, setupError } = this.snap;
        if (settingUp && status.ready && !this.relay?.restarting) {
            settingUp = false;
            if (fixable.length) {setupError = 'The radio did not keep all the settings. Check it in the Meshtastic app.';}
        }
        this.set({ status, settingUp, setupError });
        // Not without a shared channel: the radio would restart for nothing (the button still can)
        if (status.ready && fixable.length && (status.matching_channels ?? 0) > 0 && this.snap.autoSetup && !this.autoTried && !settingUp) {
            this.autoTried = true;
            this.setup();
        }
    }

    async setup() {
        if (!this.relay) {return;}
        this.autoTried = true;
        this.set({ settingUp: true, setupError: '' });
        try {
            const changes = await this.relay.setup();
            this.set({ changes, settingUp: changes.length > 0 });
        } catch (err) {
            this.set({ settingUp: false, setupError: apiError(err) });
        }
    }

    async stop() {
        const relay = this.relay;
        this.relay = null;
        await relay?.stop();
        this.set({ state: 'idle', status: null, settingUp: false });
    }
}

/** The relay for the whole app: it keeps running while the admin moves between pages. */
export const usbRelay = new UsbRelayStore();

export function useUsbRelay(store: UsbRelayStore = usbRelay): UsbRelaySnapshot {
    return useSyncExternalStore(store.subscribe, store.getSnapshot);
}

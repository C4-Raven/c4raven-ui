import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), delete: vi.fn() }));
vi.mock('./axios_config', () => ({ default: api }));

import { FrameReader, SerialRelay, UsbRelayStore, frame, fromBase64, toBase64, type SerialPortLike } from './meshtasticSerial';

const bytes = (...b: number[]) => Uint8Array.from(b);

describe('FrameReader', () => {
    it('reads a frame and skips log text around it', () => {
        const r = new FrameReader();
        const log = new TextEncoder().encode('INFO | booting\r\n');
        const out = r.push(Uint8Array.from([...log, 0x94, 0xc3, 0x00, 0x02, 0x08, 0x01, ...log]));
        expect(out).toEqual([bytes(0x08, 0x01)]);
    });

    it('joins a frame split across chunks, even between the start bytes', () => {
        const r = new FrameReader();
        expect(r.push(bytes(0x94))).toEqual([]);
        expect(r.push(bytes(0xc3, 0x00))).toEqual([]);
        expect(r.push(bytes(0x03, 0x0a))).toEqual([]);
        expect(r.push(bytes(0x0b, 0x0c, 0x94, 0xc3, 0x00, 0x00))).toEqual([bytes(0x0a, 0x0b, 0x0c), bytes()]);
    });

    it('resyncs after start bytes with an impossible length', () => {
        const r = new FrameReader();
        expect(r.push(bytes(0x94, 0xc3, 0xff, 0xff, 0x94, 0xc3, 0x00, 0x01, 0x07))).toEqual([bytes(0x07)]);
    });

    it('frames what it is given', () => {
        expect(frame(bytes(1, 2, 3))).toEqual(bytes(0x94, 0xc3, 0x00, 0x03, 1, 2, 3));
        expect(fromBase64(toBase64(bytes(0, 255, 128)))).toEqual(bytes(0, 255, 128));
    });
});

/** A serial port whose readable side is fed by the test and whose writes are recorded. */
function fakePort() {
    let push: (chunk: Uint8Array) => void = () => undefined;
    let end: () => void = () => undefined;
    const written: Uint8Array[] = [];
    const port: SerialPortLike = {
        open: vi.fn().mockResolvedValue(undefined),
        close: vi.fn().mockResolvedValue(undefined),
        readable: new ReadableStream<Uint8Array>({
            start(controller) {
                push = (c) => controller.enqueue(c);
                end = () => controller.close();
            },
        }),
        writable: new WritableStream<Uint8Array>({
            write(chunk) {
                written.push(chunk);
            },
        }),
    };
    return { port, written, push: (c: Uint8Array) => push(c), end: () => end() };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe('SerialRelay', () => {
    beforeEach(() => {
        api.post.mockReset();
        api.delete.mockReset().mockResolvedValue({ data: { success: true } });
    });

    it('opens a session, wakes the radio, relays frames both ways and closes', async () => {
        const fake = fakePort();
        api.post.mockImplementation((url: string) => {
            if (url === '/api/meshtastic/relay') {
                return Promise.resolve({ data: { session: 's1', frames: [toBase64(bytes(0x18, 0x05))], heartbeat: toBase64(bytes(0x3a, 0x00)), heartbeat_ms: 60000, poll_ms: 1000000 } });
            }
            return Promise.resolve({ data: { frames: [toBase64(bytes(0x32, 0x01))], status: { ready: true } } });
        });
        const states: string[] = [];
        const onStatus = vi.fn();
        const relay = new SerialRelay({ onState: (s) => states.push(s), onStatus }, () => Promise.resolve(fake.port));
        await relay.start();
        expect(states).toEqual(['connecting', 'running']);
        expect(fake.port.open).toHaveBeenCalledWith({ baudRate: 115200 });
        // 32 wake bytes, then the want_config frame from the server
        expect(fake.written[0]).toEqual(new Uint8Array(32).fill(0xc3));
        expect(fake.written[1]).toEqual(bytes(0x94, 0xc3, 0x00, 0x02, 0x18, 0x05));

        fake.push(bytes(0x94, 0xc3, 0x00, 0x01, 0x42));
        await tick();
        await relay.poll();
        expect(api.post).toHaveBeenLastCalledWith('/api/meshtastic/relay/s1', { frames: [toBase64(bytes(0x42))] });
        expect(fake.written[2]).toEqual(bytes(0x94, 0xc3, 0x00, 0x02, 0x32, 0x01));
        expect(onStatus).toHaveBeenCalledWith({ ready: true });

        await relay.stop();
        expect(api.delete).toHaveBeenCalledWith('/api/meshtastic/relay/s1');
        expect(fake.port.close).toHaveBeenCalled();
    });

    it('stops with an error when the session has ended on the server', async () => {
        const fake = fakePort();
        api.post.mockImplementation((url: string) => url === '/api/meshtastic/relay'
            ? Promise.resolve({ data: { session: 's2', frames: [], heartbeat: '', poll_ms: 1000000, heartbeat_ms: 1000000 } })
            : Promise.reject(Object.assign(new Error('gone'), { response: { status: 404, data: { error: 'This USB gateway session has ended.' } } })));
        const states: [string, string | undefined][] = [];
        const relay = new SerialRelay({ onState: (s, e) => states.push([s, e]), onStatus: vi.fn() }, () => Promise.resolve(fake.port));
        await relay.start();
        await relay.poll();
        expect(states.at(-1)).toEqual(['error', 'This USB gateway session has ended.']);
        expect(fake.port.close).toHaveBeenCalled();
    });

    it('reports an unplugged radio', async () => {
        const fake = fakePort();
        api.post.mockResolvedValue({ data: { session: 's3', frames: [], heartbeat: '', poll_ms: 1000000, heartbeat_ms: 1000000 } });
        const states: string[] = [];
        // Nothing comes back in time
        const relay = new SerialRelay({ onState: (s) => states.push(s), onStatus: vi.fn() }, () => Promise.resolve(fake.port), { reconnectMs: 0 });
        await relay.start();
        fake.end();
        await tick();
        await tick();
        expect(states.at(-1)).toBe('error');
    });

    it('goes back to idle when the user cancels the port picker', async () => {
        const states: string[] = [];
        const relay = new SerialRelay(
            { onState: (s) => states.push(s), onStatus: vi.fn() },
            () => Promise.reject(Object.assign(new Error('No port selected'), { name: 'NotFoundError' })),
        );
        await relay.start();
        expect(states).toEqual(['connecting', 'idle']);
        expect(api.post).not.toHaveBeenCalled();
    });

    it('reopens a radio that comes back after going away, and reads it again', async () => {
        const first = fakePort();
        const second = fakePort();
        api.post.mockImplementation((url: string) => {
            if (url === '/api/meshtastic/relay') {return Promise.resolve({ data: { session: 's4', frames: [], heartbeat: '', poll_ms: 1000000, heartbeat_ms: 1000000 } });}
            if (url === '/api/meshtastic/relay/s4/hello') {return Promise.resolve({ data: { frames: [toBase64(bytes(0x18, 0x07))] } });}
            return Promise.resolve({ data: { frames: [] } });
        });
        const states: string[] = [];
        const findPort = vi.fn().mockResolvedValueOnce(null).mockResolvedValue(second.port);
        const relay = new SerialRelay({ onState: (s) => states.push(s), onStatus: vi.fn() }, () => Promise.resolve(first.port),
            { reconnectMs: 5000, reconnectEveryMs: 1, findPort });
        await relay.start();
        first.end();
        await vi.waitFor(() => expect(states.slice(states.indexOf('reconnecting'))).toEqual(['reconnecting', 'running']));
        expect(second.port.open).toHaveBeenCalled();
        expect(second.written[0]).toEqual(new Uint8Array(32).fill(0xc3));
        expect(second.written[1]).toEqual(bytes(0x94, 0xc3, 0x00, 0x02, 0x18, 0x07));
        await relay.stop();
    });

    it('wakes the radio when the server says it restarted', async () => {
        const fake = fakePort();
        api.post.mockImplementation((url: string) => url === '/api/meshtastic/relay'
            ? Promise.resolve({ data: { session: 's5', frames: [], heartbeat: '', poll_ms: 1000000, heartbeat_ms: 1000000 } })
            : Promise.resolve({ data: { wake: true, frames: [toBase64(bytes(0x18, 0x09))] } }));
        const relay = new SerialRelay({ onState: vi.fn(), onStatus: vi.fn() }, () => Promise.resolve(fake.port));
        await relay.start();
        const before = fake.written.length;
        await relay.poll();
        expect(fake.written[before]).toEqual(new Uint8Array(32).fill(0xc3));
        expect(fake.written[before + 1]).toEqual(bytes(0x94, 0xc3, 0x00, 0x02, 0x18, 0x09));
        await relay.stop();
    });

    it('sets the radio up and waits for it to restart', async () => {
        const fake = fakePort();
        api.post.mockImplementation((url: string) => {
            if (url === '/api/meshtastic/relay') {return Promise.resolve({ data: { session: 's6', frames: [], heartbeat: '', poll_ms: 1000000, heartbeat_ms: 1000000 } });}
            if (url === '/api/meshtastic/relay/s6/setup') {return Promise.resolve({ data: { changes: ['mqtt_on'], restarting: true } });}
            if (url === '/api/meshtastic/relay/s6/hello') {return Promise.resolve({ data: { frames: [] } });}
            return Promise.resolve({ data: { frames: [], status: { ready: true } } });
        });
        const relay = new SerialRelay({ onState: vi.fn(), onStatus: vi.fn() }, () => Promise.resolve(fake.port));
        await relay.start();
        expect(await relay.setup()).toEqual(['mqtt_on']);
        // The server still reports the old settings as ready: not done until the radio is read again
        await relay.poll();
        expect(relay.restarting).toBe(true);
        await relay.rehello();
        await relay.poll();
        expect(relay.restarting).toBe(false);
        await relay.stop();
    });
});

describe('UsbRelayStore', () => {
    beforeEach(() => {
        api.post.mockReset();
        api.delete.mockReset().mockResolvedValue({ data: { success: true } });
        localStorage.clear();
    });

    const fixableStatus = { ready: true, fixable: ['mqtt_on'], problems: ['mqtt_off'], channels: [], matching_channels: 1 };

    it('sets a radio up by itself once, when the radio needs it', async () => {
        const fake = fakePort();
        api.post.mockImplementation((url: string) => {
            if (url === '/api/meshtastic/relay') {return Promise.resolve({ data: { session: 's7', frames: [], heartbeat: '', poll_ms: 1000000, heartbeat_ms: 1000000 } });}
            if (url === '/api/meshtastic/relay/s7/setup') {return Promise.resolve({ data: { changes: ['mqtt_on'], restarting: true } });}
            return Promise.resolve({ data: { frames: [], status: fixableStatus } });
        });
        const store = new UsbRelayStore();
        await store.start(() => Promise.resolve(fake.port));
        expect(store.getSnapshot().state).toBe('running');
        // @ts-expect-error reaching the relay for the test
        await store.relay.poll();
        await vi.waitFor(() => expect(store.getSnapshot().changes).toEqual(['mqtt_on']));
        expect(store.getSnapshot().settingUp).toBe(true);
        const setups = () => api.post.mock.calls.filter(([u]) => u === '/api/meshtastic/relay/s7/setup').length;
        expect(setups()).toBe(1);
        // @ts-expect-error reaching the relay for the test
        await store.relay.poll();
        expect(setups()).toBe(1);
        await store.stop();
        expect(store.getSnapshot().state).toBe('idle');
    });

    it('leaves the radio alone with automatic setup off', async () => {
        const fake = fakePort();
        api.post.mockImplementation((url: string) => url === '/api/meshtastic/relay'
            ? Promise.resolve({ data: { session: 's8', frames: [], heartbeat: '', poll_ms: 1000000, heartbeat_ms: 1000000 } })
            : Promise.resolve({ data: { frames: [], status: fixableStatus } }));
        const store = new UsbRelayStore();
        store.setAutoSetup(false);
        expect(localStorage.getItem('raven.meshtasticUsbAutoSetup')).toBe('off');
        await store.start(() => Promise.resolve(fake.port));
        // @ts-expect-error reaching the relay for the test
        await store.relay.poll();
        expect(store.getSnapshot().status?.fixable).toEqual(['mqtt_on']);
        expect(api.post.mock.calls.some(([u]) => String(u).endsWith('/setup'))).toBe(false);
        await store.stop();
    });

    it('does not restart a radio that shares no channel with this page', async () => {
        const fake = fakePort();
        api.post.mockImplementation((url: string) => url === '/api/meshtastic/relay'
            ? Promise.resolve({ data: { session: 's9', frames: [], heartbeat: '', poll_ms: 1000000, heartbeat_ms: 1000000 } })
            : Promise.resolve({ data: { frames: [], status: { ...fixableStatus, matching_channels: 0 } } }));
        const store = new UsbRelayStore();
        await store.start(() => Promise.resolve(fake.port));
        // @ts-expect-error reaching the relay for the test
        await store.relay.poll();
        expect(api.post.mock.calls.some(([u]) => String(u).endsWith('/setup'))).toBe(false);
        await store.stop();
    });
});

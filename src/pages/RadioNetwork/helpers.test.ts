import { describe, expect, it } from 'vitest';
import i18n from 'i18next';
import { apiErrorOf, RADIO_ERROR_CODES, radioErrorFallback, radioErrorText, radioRoutes } from './api';
import { clusterName, deviceMatches, filtersActive, NO_FILTERS, pingSortKey, pingView, relayedBy } from './helpers';
import {
    ageSeconds,
    DEFAULT_THRESHOLDS,
    formatAge,
    healthCounts,
    healthOf,
    healthOfAge,
    isFlapping,
    isLowBattery,
    type PingResult,
    type RadioDevice,
    type RadioNetwork,
} from './types';

void i18n.init({ lng: 'en', resources: {}, keySeparator: false, nsSeparator: false, interpolation: { escapeValue: false } });
const t = i18n.t.bind(i18n);

import { ago, device, NOW } from './__fixtures__/radio';

const NETS: RadioNetwork[] = [{
    id: 1, name: 'MPU5 mesh', cidr: '10.20.0.0/16', single_address: false, radio_type: 'mpu5',
    devices: { total: 1, live: 1, stale: 0, lost: 0 },
}];

describe('health', () => {
    it('uses the fixed thresholds: live < 60 s, stale to 600 s, lost beyond', () => {
        expect(healthOfAge(0)).toBe('live');
        expect(healthOfAge(59)).toBe('live');
        expect(healthOfAge(60)).toBe('stale');
        expect(healthOfAge(600)).toBe('stale');
        expect(healthOfAge(601)).toBe('lost');
        expect(healthOfAge(null)).toBe('lost');
    });

    it('measures from last_heard and never goes negative', () => {
        expect(ageSeconds(ago(90), NOW)).toBe(90);
        expect(ageSeconds(new Date(NOW + 5000).toISOString(), NOW)).toBe(0);
        expect(ageSeconds('nonsense', NOW)).toBeNull();
        expect(ageSeconds(null, NOW)).toBeNull();
        expect(healthOf({ last_heard: ago(120) }, NOW)).toBe('stale');
        expect(healthCounts([{ last_heard: ago(1) }, { last_heard: ago(100) }, { last_heard: null }], NOW, DEFAULT_THRESHOLDS))
            .toEqual({ live: 1, stale: 1, lost: 1 });
    });

    it('flags flapping at 3 reconnects and low battery under 20 %', () => {
        expect(isFlapping({ reconnects_1h: 2 })).toBe(false);
        expect(isFlapping({ reconnects_1h: 3 })).toBe(true);
        expect(isLowBattery({ battery: 19 })).toBe(true);
        expect(isLowBattery({ battery: 20 })).toBe(false);
        expect(isLowBattery({ battery: null })).toBe(false);
    });

    it('formats ages compactly', () => {
        expect(formatAge(21)).toBe('21 s');
        expect(formatAge(185)).toBe('3 min');
        expect(formatAge(7300)).toBe('2 h');
        expect(formatAge(400000)).toBe('4 d');
    });
});

describe('filters', () => {
    const ctx = { now: NOW, thresholds: DEFAULT_THRESHOLDS, networks: NETS, t };
    const radio = device({ uid: 'R', callsign: 'GW-ALPHA', kind: 'gateway', cluster: '1', network_id: 1, ip: '10.20.3.11', user: null, platform: 'WinTAK' });
    const stale = device({ uid: 'S', callsign: 'SPECTRE', last_heard: ago(200) });

    it('is inactive with nothing set', () => {
        expect(filtersActive(NO_FILTERS)).toBe(false);
        expect(filtersActive({ ...NO_FILTERS, query: '  ' })).toBe(false);
        expect(filtersActive({ ...NO_FILTERS, kind: 'radio' })).toBe(true);
    });

    it('searches callsign, user, platform, network name and IP', () => {
        const q = (query: string, d: RadioDevice) => deviceMatches(d, { ...NO_FILTERS, query }, ctx);
        expect(q('alpha', radio)).toBe(true);
        expect(q('wintak', radio)).toBe(true);
        expect(q('mpu5', radio)).toBe(true);
        expect(q('10.20.3', radio)).toBe(true);
        expect(q('nguyen', stale)).toBe(true);
        expect(q('internet', stale)).toBe(true);
        expect(q('zzz', radio)).toBe(false);
    });

    it('filters by health, kind and network', () => {
        const f = (over: Partial<typeof NO_FILTERS>, d: RadioDevice) => deviceMatches(d, { ...NO_FILTERS, ...over }, ctx);
        expect(f({ health: 'problems' }, stale)).toBe(true);
        expect(f({ health: 'problems' }, radio)).toBe(false);
        expect(f({ health: 'live' }, radio)).toBe(true);
        expect(f({ health: 'lost' }, stale)).toBe(false);
        expect(f({ kind: 'gateway' }, radio)).toBe(true);
        expect(f({ kind: 'gateway' }, stale)).toBe(false);
        expect(f({ network: '1' }, radio)).toBe(true);
        expect(f({ network: 'internet' }, radio)).toBe(false);
    });

    it('names the clusters', () => {
        expect(clusterName('1', NETS, t)).toBe('MPU5 mesh');
        expect(clusterName('internet', NETS, t)).toBe('Internet & cellular');
        expect(clusterName('unmatched', NETS, t)).toBe('Radio port, no matching network');
    });

    it('finds relayed devices by relays and by relayed_by', () => {
        const gw = device({ uid: 'G', kind: 'gateway', relays: ['A'] });
        const a = device({ uid: 'A', relayed_by: 'G' });
        const b = device({ uid: 'B', relayed_by: 'G' });
        expect(relayedBy(gw, [gw, a, b, device({ uid: 'C' })]).map((d) => d.uid)).toEqual(['A', 'B']);
    });
});

describe('pingView', () => {
    const base: PingResult = { method: 'tak', outcome: 'pong', ok: true, rtt_ms: 681, sent: 1, lost: 0, at: ago(0), measured_via: null };

    it('reads a TAK pong', () => {
        const v = pingView(base, 'SPECTRE-25', t);
        expect(v).toMatchObject({ tone: 'ok', headline: '681 ms', method: 'TAK ping', detail: '1 of 1 answered, none lost' });
        expect(v.announce).toBe('TAK ping to SPECTRE-25: 681 milliseconds round trip, no loss.');
        expect(pingView({ ...base, measured_via: 'TW-GATEWAY' }, 'X', t).method).toBe('TAK ping via TW-GATEWAY');
    });

    it('reads "traffic" as amber, not a failure', () => {
        const v = pingView({ ...base, outcome: 'traffic', ok: false, rtt_ms: null, lost: 1 }, 'X', t);
        expect(v.tone).toBe('warn');
        expect(v.detail).toContain('it sent data during the check');
    });

    it('reads no reply for both methods', () => {
        expect(pingView({ ...base, outcome: 'none', ok: false, rtt_ms: null, lost: 1 }, 'X', t))
            .toMatchObject({ tone: 'bad', headline: 'No reply', detail: 'Waited 10 s, 1 of 1 lost' });
        expect(pingView({ ...base, method: 'icmp', outcome: 'no_reply', ok: false, rtt_ms: null, sent: 3, lost: 3 }, 'X', t))
            .toMatchObject({ tone: 'bad', detail: 'No reply · 3 of 3 lost' });
        expect(pingView({ ...base, method: 'icmp', outcome: 'reply', rtt_ms: 12, sent: 3, lost: 1 }, 'X', t))
            .toMatchObject({ tone: 'ok', headline: '12 ms', method: 'ICMP ping', detail: '2 of 3 answered, 1 lost' });
    });

    it('sorts failures first, then the slowest, never-pinged last', () => {
        const none = pingSortKey({ ...base, outcome: 'none' });
        const traffic = pingSortKey({ ...base, outcome: 'traffic' });
        const slow = pingSortKey({ ...base, rtt_ms: 900 });
        const fast = pingSortKey({ ...base, rtt_ms: 20 });
        expect([fast, pingSortKey(undefined), slow, traffic, none].sort((a, b) => a - b))
            .toEqual([none, traffic, slow, fast, pingSortKey(undefined)]);
    });
});

describe('api', () => {
    it('encodes uids in paths', () => {
        expect(radioRoutes.ping('ANDROID/1 2')).toBe('/api/radio/devices/ANDROID%2F1%202/ping');
        expect(radioRoutes.job('abc')).toBe('/api/radio/jobs/abc');
    });

    it('has plain-English words for every contract error code', () => {
        for (const code of RADIO_ERROR_CODES) {
            expect(radioErrorFallback(code, t), code).toBeTruthy();
        }
        expect(radioErrorFallback('made_up', t)).toBeNull();
    });

    it('prefers the server message, then our words, then the status', () => {
        const err = (status: number, data: unknown) => ({ response: { status, data } });
        expect(radioErrorText(err(409, { error: 'busy', message: 'Already pinging.' }), t)).toBe('Already pinging.');
        expect(radioErrorText(err(409, { error: 'busy' }), t)).toBe('A ping-all is already running for this network.');
        expect(radioErrorText(err(500, '<html>'), t)).toContain('error 500');
        expect(radioErrorText(new Error('Network Error'), t)).toContain('Couldn’t reach the server');
        expect(apiErrorOf(err(429, { error: 'rate_limited', retry_after_s: 12 }))).toEqual({
            status: 429, body: { error: 'rate_limited', retry_after_s: 12 },
        });
    });
});

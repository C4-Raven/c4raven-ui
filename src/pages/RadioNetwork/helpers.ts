/**
 * Pure helpers for the Network tab: words for kinds, health and radio types, the
 * device filters, cluster names, and how a ping result reads.
 */
import type { TFunction } from 'i18next';
import {
    CLUSTER_INTERNET,
    CLUSTER_UNMATCHED,
    type ClusterId,
    type DeviceKind,
    type Health,
    healthOf,
    type PingResult,
    type RadioDevice,
    type RadioNetwork,
    type RadioType,
    type Thresholds,
} from './types';

const RAW = { interpolation: { escapeValue: false } } as const;

export function kindLabel(kind: DeviceKind, t: TFunction): string {
    switch (kind) {
        case 'gateway': return t('Gateway');
        case 'relayed': return t('Relayed');
        case 'phone': return t('Phone');
        case 'radio':
        default: return t('Radio');
    }
}

/** "8 radios", "1 gateway"… for the stat tile breakdown. */
export function kindCount(kind: DeviceKind, n: number, t: TFunction): string {
    switch (kind) {
        case 'gateway': return n === 1 ? t('1 gateway') : t('{{n}} gateways', { n });
        case 'relayed': return t('{{n}} relayed', { n });
        case 'phone': return n === 1 ? t('1 phone') : t('{{n}} phones', { n });
        case 'radio':
        default: return n === 1 ? t('1 radio') : t('{{n}} radios', { n });
    }
}

/** Mantine colour of each kind, matching the existing radio badge (teal) and the map's tiles. */
export const KIND_COLOR: Record<DeviceKind, string> = {
    radio: 'teal',
    gateway: 'violet',
    relayed: 'cyan',
    phone: 'blue',
};

export function healthLabel(health: Health, t: TFunction): string {
    switch (health) {
        case 'stale': return t('Stale');
        case 'lost': return t('Lost');
        case 'live':
        default: return t('Live');
    }
}

export const HEALTH_COLOR: Record<Health, string> = { live: 'green', stale: 'yellow', lost: 'red' };

export function radioTypeLabel(type: RadioType | null, t: TFunction): string | null {
    switch (type) {
        case 'mpu5': return t('Persistent Systems MPU5');
        case 'silvus': return t('Silvus StreamCaster');
        case 'trellisware': return t('TrellisWare');
        case 'harris': return t('L3Harris');
        case 'other': return t('Other IP radio');
        default: return null;
    }
}

/** The cluster name the map and the table use for a device's group. */
export function clusterName(cluster: ClusterId, networks: RadioNetwork[], t: TFunction): string {
    if (cluster === CLUSTER_INTERNET) { return t('Internet & cellular'); }
    if (cluster === CLUSTER_UNMATCHED) { return t('Radio port, no matching network'); }
    return networks.find((n) => String(n.id) === cluster)?.name ?? t('Unknown network');
}

export type HealthFilter = 'all' | 'problems' | Health;

export interface DeviceFilters {
    query: string;
    health: HealthFilter;
    kind: 'all' | DeviceKind;
    network: 'all' | ClusterId;
}

/** Whether a health passes the health filter ("problems" = anything not live). */
export function healthPasses(h: Health, f: HealthFilter): boolean {
    if (f === 'all') { return true; }
    return f === 'problems' ? h !== 'live' : h === f;
}

export const NO_FILTERS: DeviceFilters = { query: '', health: 'all', kind: 'all', network: 'all' };

export const filtersActive = (f: DeviceFilters) =>
    f.query.trim() !== '' || f.health !== 'all' || f.kind !== 'all' || f.network !== 'all';

export interface MatchContext {
    now: number;
    thresholds: Thresholds;
    networks: RadioNetwork[];
    t: TFunction;
}

/** Whether a device passes the toolbar's search and selects. Search covers callsign, user,
 * platform, network name and (admins only: viewers never get one) the IP address. */
export function deviceMatches(d: RadioDevice, f: DeviceFilters, ctx: MatchContext): boolean {
    if (!healthPasses(healthOf(d, ctx.now, ctx.thresholds), f.health)) { return false; }
    if (f.kind !== 'all' && d.kind !== f.kind) { return false; }
    if (f.network !== 'all' && d.cluster !== f.network) { return false; }
    const q = f.query.trim().toLowerCase();
    if (!q) { return true; }
    return [d.callsign, d.user, d.platform, clusterName(d.cluster, ctx.networks, ctx.t), d.ip]
        .some((v) => v && v.toLowerCase().includes(q));
}

export type PingTone = 'ok' | 'warn' | 'bad';

export interface PingView {
    tone: PingTone;
    /** "681 ms" or "No reply". */
    headline: string;
    /** "TAK ping via GW-ALPHA" / "ICMP". */
    method: string;
    /** "1 of 1 answered, none lost" / "Waited 10 s, 1 of 1 lost" / the traffic explanation. */
    detail: string;
    /** Whole sentence for the live region. */
    announce: string;
}

/** How a ping result reads in the drawer, the table and the live region. */
export function pingView(r: PingResult, callsign: string, t: TFunction): PingView {
    const method = r.method === 'tak'
        ? (r.measured_via ? t('TAK ping via {{gateway}}', { gateway: r.measured_via, ...RAW }) : t('TAK ping'))
        : t('ICMP ping');
    const sent = r.sent || (r.method === 'tak' ? 1 : 3);
    const answered = Math.max(0, sent - (r.lost ?? 0));
    const target = { callsign, ...RAW };
    if (r.outcome === 'pong' || r.outcome === 'reply' || (r.ok && r.rtt_ms !== null)) {
        const ms = r.rtt_ms ?? 0;
        return {
            tone: 'ok',
            headline: t('{{ms}} ms', { ms }),
            method,
            detail: r.lost
                ? t('{{answered}} of {{sent}} answered, {{lost}} lost', { answered, sent, lost: r.lost })
                : t('{{answered}} of {{sent}} answered, none lost', { answered, sent }),
            announce: r.method === 'tak'
                ? t('TAK ping to {{callsign}}: {{ms}} milliseconds round trip, no loss.', { ...target, ms })
                : t('ICMP ping to {{callsign}}: {{ms}} milliseconds round trip, {{answered}} of {{sent}} answered.', { ...target, ms, answered, sent }),
        };
    }
    if (r.outcome === 'traffic') {
        return {
            tone: 'warn',
            headline: t('No ping reply'),
            method,
            detail: t('No ping reply, but it sent data during the check — it\'s on the network (this client may not answer server pings)'),
            announce: t('TAK ping to {{callsign}}: no ping reply, but it sent data during the check, so it is on the network.', target),
        };
    }
    return {
        tone: 'bad',
        headline: t('No reply'),
        method,
        detail: r.method === 'tak'
            ? t('Waited 10 s, {{sent}} of {{sent}} lost', { sent })
            : t('No reply · {{sent}} of {{sent}} lost', { sent }),
        announce: r.method === 'tak'
            ? t('TAK ping to {{callsign}}: no reply in 10 seconds.', target)
            : t('ICMP ping to {{callsign}}: no reply, {{sent}} of {{sent}} lost.', { ...target, sent }),
    };
}

/** Sort key for the table's "Last ping" column: failures first, then slowest, never pinged last. */
export function pingSortKey(r: PingResult | undefined): number {
    if (!r) { return Number.MAX_SAFE_INTEGER; }
    if (r.outcome === 'none' || r.outcome === 'no_reply') { return 0; }
    if (r.outcome === 'traffic') { return 1; }
    // Slowest replies next, so the worst links read first
    return 2 + Math.max(0, 1_000_000 - (r.rtt_ms ?? 0));
}

/** Devices relayed by `gateway`, from the topology (by `relays`, then `relayed_by`). */
export function relayedBy(gateway: RadioDevice, devices: RadioDevice[]): RadioDevice[] {
    const byUid = new Map(devices.map((d) => [d.uid, d]));
    const out = new Map<string, RadioDevice>();
    gateway.relays.forEach((uid) => { const d = byUid.get(uid); if (d) { out.set(uid, d); } });
    devices.forEach((d) => { if (d.relayed_by === gateway.uid) { out.set(d.uid, d); } });
    return [...out.values()];
}

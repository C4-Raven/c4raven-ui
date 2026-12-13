/** Test data for the radio map tests (not imported by the app). */
import type { DeviceKind, RadioDevice, RadioNetwork } from '../types';

export const NOW = Date.parse('2026-12-10T12:00:00Z');

/** ISO time `secondsAgo` before NOW. */
export function ago(secondsAgo: number): string {
    return new Date(NOW - secondsAgo * 1000).toISOString();
}

export function device(uid: string, over: Partial<RadioDevice> = {}): RadioDevice {
    const kind: DeviceKind = over.kind ?? 'radio';
    return {
        uid,
        callsign: uid.toUpperCase(),
        kind,
        platform: 'ATAK',
        user: null,
        transport: kind === 'phone' ? 'tls' : 'tcp',
        cluster: '1',
        network_id: 1,
        relayed_by: null,
        relays: [],
        ip: '10.20.0.5',
        last_heard: ago(5),
        connected_since: ago(600),
        reconnects_1h: 0,
        msg_rate_per_min: 2,
        battery: null,
        position: null,
        partners: [],
        can: { tak_ping: true, icmp_ping: true, disconnect: true },
        ...over,
    };
}

export function network(id: number, over: Partial<RadioNetwork> = {}): RadioNetwork {
    return {
        id,
        name: `Net ${id}`,
        cidr: `10.${id}.0.0/16`,
        single_address: false,
        radio_type: 'mpu5',
        devices: { total: 0, live: 0, stale: 0, lost: 0 },
        ...over,
    };
}

/** A gateway in `cluster` relaying `n` devices: [gateway, ...relayed]. */
export function family(gw: string, n: number, cluster = '1'): RadioDevice[] {
    const rel = Array.from({ length: n }, (_, i) => device(`${gw}-r${i}`, { kind: 'relayed', cluster, relayed_by: gw, ip: null }));
    return [device(gw, { kind: 'gateway', cluster, relays: rel.map((r) => r.uid) }), ...rel];
}

/**
 * About 200 devices over five networks plus the catch-all clusters, with gateways,
 * relayed devices, phones and a mix of health.
 */
export function bigFleet(): { devices: RadioDevice[]; networks: RadioNetwork[] } {
    const networks = [1, 2, 3, 4, 5].map((id) => network(id));
    const devices: RadioDevice[] = [];
    networks.forEach((n) => {
        const c = String(n.id);
        devices.push(...family(`gw${n.id}a`, 10, c), ...family(`gw${n.id}b`, 5, c));
        for (let i = 0; i < 14; i++) {
            devices.push(device(`n${n.id}d${i}`, { cluster: c, kind: i % 2 ? 'phone' : 'radio', last_heard: ago(i % 5 === 0 ? 900 : i % 3 === 0 ? 120 : 10) }));
        }
    });
    // A small network that stays open: a gateway with 3 relayed and 6 direct devices.
    networks.push(network(6));
    devices.push(...family('gw6', 3, '6'));
    for (let i = 0; i < 6; i++) { devices.push(device(`n6d${i}`, { cluster: '6', last_heard: ago(i * 150) })); }
    for (let i = 0; i < 12; i++) { devices.push(device(`un${i}`, { cluster: 'unmatched', network_id: null, ip: `10.99.4.${i + 1}` })); }
    for (let i = 0; i < 25; i++) { devices.push(device(`ph${i}`, { cluster: 'internet', network_id: null, kind: 'phone' })); }
    return { devices, networks };
}

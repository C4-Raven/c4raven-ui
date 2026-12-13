import type { NetworksResponse, RadioDevice, RadioNetwork, Topology } from '../types';

export const NOW = Date.parse('2026-12-11T12:00:00Z');
export const ago = (s: number) => new Date(NOW - s * 1000).toISOString();

export function device(over: Partial<RadioDevice> = {}): RadioDevice {
    return {
        uid: 'U1', callsign: 'VIPER-1', kind: 'phone', platform: 'ATAK', user: 'j.nguyen', transport: 'tls',
        cluster: 'internet', network_id: null, relayed_by: null, relays: [], ip: '203.0.113.9',
        last_heard: ago(5), connected_since: ago(300), reconnects_1h: 0, msg_rate_per_min: 4, battery: 80,
        position: null, partners: [], can: { tak_ping: true, icmp_ping: true, disconnect: true },
        ...over,
    };
}

export function network(over: Partial<RadioNetwork> = {}): RadioNetwork {
    return {
        id: 1, name: 'MPU5 mesh', cidr: '10.20.0.0/16', single_address: false, radio_type: 'mpu5',
        devices: { total: 3, live: 2, stale: 1, lost: 0 },
        ...over,
    };
}

/** A gateway with two relayed devices on MPU5 mesh, a meshtastic node, a stale phone and an internet phone. */
export function devices(): RadioDevice[] {
    return [
        device({ uid: 'GW', callsign: 'GW-ALPHA', kind: 'gateway', transport: 'tcp', cluster: '1', network_id: 1, ip: '10.20.3.11', relays: ['R1', 'R2'], reconnects_1h: 4, platform: 'WinTAK', user: null }),
        device({ uid: 'R1', callsign: 'SPECTRE-25', kind: 'relayed', transport: null, cluster: '1', network_id: 1, relayed_by: 'GW', ip: null, connected_since: null, can: { tak_ping: true, icmp_ping: false, disconnect: false } }),
        device({ uid: 'R2', callsign: 'MESH-7', kind: 'relayed', platform: 'Meshtastic', transport: null, cluster: '1', network_id: 1, relayed_by: 'GW', ip: null, last_heard: ago(200), can: { tak_ping: false, icmp_ping: false, disconnect: false } }),
        device({ uid: 'P1', callsign: 'BRAVO-2', cluster: 'internet', last_heard: ago(1200), user: 'k.ito' }),
    ];
}

export function topology(over: Partial<Topology> = {}): Topology {
    return {
        generated_at: new Date(NOW).toISOString(),
        thresholds: { stale_s: 60, lost_s: 600 },
        server: { tls_port: 8089, tcp_port: 8088 },
        icmp_available: true,
        summary: { online_by_kind: { radio: 0, gateway: 1, relayed: 2, phone: 1 }, stale: 1, lost: 1, networks: 1 },
        devices: devices(),
        ...over,
    };
}

export const networksResponse = (over: Partial<NetworksResponse> = {}): NetworksResponse => ({
    networks: [network()],
    can_edit: true,
    ...over,
});

/** What a read-only admin gets: no addresses, no ranges, no actions. */
export function redacted(topo: Topology, nets: NetworksResponse): [Topology, NetworksResponse] {
    return [
        { ...topo, devices: topo.devices.map((d) => ({ ...d, ip: null, can: { tak_ping: false, icmp_ping: false, disconnect: false } })) },
        { networks: nets.networks.map((n) => ({ ...n, cidr: null })), can_edit: false },
    ];
}

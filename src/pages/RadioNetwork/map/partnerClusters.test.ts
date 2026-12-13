import { describe, expect, it } from 'vitest';
import type { UserRoutes } from '../../FederationHub/routing/types';
import type { FederatedDevice } from '../types';
import { partnerClusterId, partnerClusters } from './partnerClusters';

function routes(over: Partial<UserRoutes> = {}): UserRoutes {
    return {
        partners: [
            { id: 'p1', name: 'Alpha TAK', enabled: true, status: 'connected', kind: null },
            { id: 'p2', name: 'Bravo Raven', enabled: false, status: null, kind: null },
        ],
        users: [{ id: 1, username: 'alice', active: true, partners: ['p1'] }],
        orphans: [],
        ...over,
    };
}

function fd(uid: string, from: string | null, over: Partial<FederatedDevice> = {}): FederatedDevice {
    return { uid, callsign: uid.toUpperCase(), user: null, from, from_id: null, last_heard: null, health: 'live', ...over };
}

describe('partnerClusters', () => {
    it('gives every routing partner a cluster, in the API order, even with nobody heard', () => {
        const { clusters, devices } = partnerClusters(routes(), [], new Set());
        expect(clusters.map((c) => [c.id, c.name, c.known])).toEqual([
            ['fed:alpha tak', 'Alpha TAK', true],
            ['fed:bravo raven', 'Bravo Raven', true],
        ]);
        expect(clusters[1].enabled).toBe(false);
        expect(devices).toEqual([]);
    });

    it('puts devices in their partner by name, ignoring case and spaces, and never lists our users', () => {
        const { devices } = partnerClusters(routes(), [fd('r1', ' alpha tak'), fd('r2', 'BRAVO RAVEN'), fd('alice-phone', 'Alpha TAK')], new Set(['alice-phone']));
        expect(devices.map((d) => [d.uid, d.cluster, d.server, d.kind])).toEqual([
            ['remote:r1', 'fed:alpha tak', 'Alpha TAK', 'phone'],
            ['remote:r2', 'fed:bravo raven', 'Bravo Raven', 'phone'],
        ]);
    });

    it('adds a cluster for any other server, by name, and "unknown" last; state unknown', () => {
        const { clusters } = partnerClusters(routes(), [fd('a', null), fd('b', 'Zulu'), fd('c', 'Echo')], new Set());
        expect(clusters.map((c) => c.id)).toEqual(['fed:alpha tak', 'fed:bravo raven', 'fed:echo', 'fed:zulu', partnerClusterId(null)]);
        expect(clusters.slice(2).every((c) => !c.known && c.status === null)).toBe(true);
        expect(clusters.at(-1)!.name).toBe('');
    });

    it('still draws clusters from device names when routing could not be read', () => {
        const { clusters, devices } = partnerClusters(null, [fd('a', 'Alpha TAK')], new Set());
        expect(clusters).toEqual([{ id: 'fed:alpha tak', name: 'Alpha TAK', status: null, enabled: true, known: false }]);
        expect(devices).toHaveLength(1);
    });

    it('falls back to the user name or uid for a card title and drops repeated uids', () => {
        const { devices } = partnerClusters(null, [fd('x', 'A', { callsign: null, user: 'bob' }), fd('y', 'A', { callsign: null }), fd('x', 'B')], new Set());
        expect(devices.map((d) => d.callsign)).toEqual(['bob', 'y']);
    });
});

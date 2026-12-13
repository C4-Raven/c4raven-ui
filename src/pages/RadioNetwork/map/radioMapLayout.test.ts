import { describe, expect, it } from 'vitest';
import {
    AUTO_COLLAPSE,
    CARD_CAP,
    CARD_H,
    CARD_W,
    cardDims,
    collapsedHeight,
    FEDERATED_CLUSTER,
    PARTNER_MERGE_OVER,
    cardPositions,
    clusterOrder,
    layoutMap,
    OWN_W,
    RELAYED_SHOWN,
    structureKey,
    trunkPath,
    type ClusterLayout,
} from './radioMapLayout';
import { ago, bigFleet, device, family } from './testFixtures';

const NETS = ['1', '2'];

function cluster(layout: ReturnType<typeof layoutMap>, id: string): ClusterLayout {
    const c = layout.clusters.find((x) => x.id === id);
    if (!c) { throw new Error(`no cluster ${id}`); }
    return c;
}

describe('clusterOrder', () => {
    it('lists every network, then unknown clusters, then unmatched and internet only when used', () => {
        expect(clusterOrder([], NETS)).toEqual(['1', '2']);
        const devs = [device('a', { cluster: 'internet' }), device('b', { cluster: '9' }), device('c', { cluster: 'unmatched' })];
        expect(clusterOrder(devs, NETS)).toEqual(['1', '2', '9', 'unmatched', 'internet']);
    });
});

describe('layoutMap', () => {
    it('gives an empty network a box and no cards', () => {
        const l = layoutMap([], { networkClusterIds: NETS });
        expect(l.clusters.map((c) => c.id)).toEqual(['1', '2']);
        l.clusters.forEach((c) => { expect(c.items).toEqual([]); expect(c.collapsed).toBe(false); });
    });

    it('puts clusters in two stacks either side of the server without overlaps', () => {
        const { devices, networks } = bigFleet();
        const l = layoutMap(devices, { networkClusterIds: networks.map((n) => String(n.id)) });
        const left = l.clusters.filter((c) => c.side < 0);
        const right = l.clusters.filter((c) => c.side > 0);
        expect(left.length).toBeGreaterThan(0);
        expect(right.length).toBeGreaterThan(0);
        left.forEach((c) => expect(c.x + c.w).toBeLessThan(-OWN_W / 2));
        right.forEach((c) => expect(c.x).toBeGreaterThan(OWN_W / 2));
        [left, right].forEach((stack) => {
            const sorted = [...stack].sort((a, b) => a.y - b.y);
            for (let i = 1; i < sorted.length; i++) { expect(sorted[i].y).toBeGreaterThanOrEqual(sorted[i - 1].y + sorted[i - 1].h); }
        });
        // Balanced: neither stack is more than the tallest box taller than the other.
        const height = (s: ClusterLayout[]) => s.reduce((t, c) => t + c.h, 0);
        const tallest = Math.max(...l.clusters.map((c) => c.h));
        expect(Math.abs(height(left) - height(right))).toBeLessThanOrEqual(tallest + 36);
    });

    it('fans a gateway out to at most six relayed cards, then "+N more"', () => {
        const l = layoutMap(family('gw', 9), { networkClusterIds: NETS });
        const c = cluster(l, '1');
        expect(c.items[0]).toMatchObject({ type: 'card', uid: 'gw', role: 'gateway' });
        const relayed = c.items.filter((it) => it.type === 'card' && it.role === 'relayed');
        expect(relayed).toHaveLength(RELAYED_SHOWN);
        expect(c.links).toHaveLength(RELAYED_SHOWN);
        expect(c.items.at(-1)).toMatchObject({ type: 'more', gatewayUid: 'gw', hidden: 3 });
        // The relayed column sits to the right of the gateway.
        relayed.forEach((it) => expect(it.x).toBeGreaterThan(c.items[0].x));
    });

    it('shows the whole family when expanded or when search hits a hidden device', () => {
        const devs = family('gw', 9);
        const opened = cluster(layoutMap(devs, { networkClusterIds: NETS, expandedFamilies: new Set(['gw']) }), '1');
        expect(opened.items.filter((it) => it.type === 'more')).toHaveLength(0);
        expect(opened.links).toHaveLength(9);
        const searched = cluster(layoutMap(devs, { networkClusterIds: NETS, searchHits: new Set(['gw-r8']) }), '1');
        expect(searched.links.map((x) => x.uid)).toContain('gw-r8');
    });

    it('puts direct devices in a grid, and a relayed device without its gateway among them', () => {
        const devs = [device('a'), device('b'), device('c'), device('d'), device('orphan', { kind: 'relayed', relayed_by: 'gone' })];
        const c = cluster(layoutMap(devs, { networkClusterIds: NETS }), '1');
        expect(c.items.map((it) => it.id)).toEqual(['a', 'b', 'c', 'd', 'orphan']);
        expect(c.links).toEqual([]);
        const rows = new Set(c.items.map((it) => it.y));
        expect(rows.size).toBeGreaterThan(1);
        expect(c.h).toBeGreaterThanOrEqual(CARD_H * rows.size);
    });
});

describe('stable order', () => {
    it('lays out the same whatever order the server lists devices in', () => {
        const { devices, networks } = bigFleet();
        const opts = { networkClusterIds: networks.map((n) => String(n.id)), collapsed: { 1: false, 2: false } };
        const shuffled = [...devices].reverse();
        shuffled.push(shuffled.splice(7, 1)[0]);
        const strip = (l: ReturnType<typeof layoutMap>) => l.clusters.map((c) => ({ id: c.id, x: c.x, y: c.y, members: c.members, items: c.items }));
        expect(strip(layoutMap(shuffled, opts))).toEqual(strip(layoutMap(devices, opts)));
        expect(structureKey(shuffled, opts)).toBe(structureKey(devices, opts));
    });

    it('sorts callsigns numerically', () => {
        const c = cluster(layoutMap([device('v10', { callsign: 'VIPER-10' }), device('v9', { callsign: 'VIPER-9' })], { networkClusterIds: NETS }), '1');
        expect(c.members).toEqual(['v9', 'v10']);
    });
});

describe('collapse', () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => device(`d${i}`));

    it(`starts collapsed over ${AUTO_COLLAPSE} devices, open at ${AUTO_COLLAPSE}`, () => {
        expect(cluster(layoutMap(many(AUTO_COLLAPSE), { networkClusterIds: NETS }), '1').collapsed).toBe(false);
        const c = cluster(layoutMap(many(AUTO_COLLAPSE + 1), { networkClusterIds: NETS }), '1');
        expect(c.collapsed).toBe(true);
        expect(c.items).toEqual([]);
        expect(c.members).toHaveLength(AUTO_COLLAPSE + 1);
        expect(c.kindCounts.radio).toBe(AUTO_COLLAPSE + 1);
    });

    it("follows the user's choice either way", () => {
        expect(cluster(layoutMap(many(20), { networkClusterIds: NETS, collapsed: { 1: false } }), '1').collapsed).toBe(false);
        expect(cluster(layoutMap(many(3), { networkClusterIds: NETS, collapsed: { 1: true } }), '1').collapsed).toBe(true);
    });

    it('opens for a search hit without forgetting it was collapsed', () => {
        const c = cluster(layoutMap(many(20), { networkClusterIds: NETS, searchHits: new Set(['d7']) }), '1');
        expect(c.collapsed).toBe(false);
        expect(c.openedBySearch).toBe(true);
    });
});

describe('structureKey', () => {
    it('ignores ages and health, but not membership or choices', () => {
        const a = [device('a'), device('b')];
        const opts = { networkClusterIds: NETS };
        const key = structureKey(a, opts);
        expect(structureKey([device('a', { last_heard: ago(5000) }), device('b', { battery: 3, reconnects_1h: 9 })], opts)).toBe(key);
        expect(structureKey([device('a'), device('b', { cluster: '2' })], opts)).not.toBe(key);
        expect(structureKey(a, { ...opts, collapsed: { 1: true } })).not.toBe(key);
        expect(structureKey(a, { ...opts, expandedFamilies: new Set(['a']) })).not.toBe(key);
        expect(structureKey(a, { ...opts, searchHits: new Set(['a']) })).not.toBe(key);
    });
});

describe('geometry helpers', () => {
    it('runs a trunk from the server edge facing the cluster', () => {
        const l = layoutMap([device('a'), device('b', { cluster: '2' })], { networkClusterIds: NETS });
        l.clusters.forEach((c) => {
            const p = trunkPath(c, l.own);
            expect(p.start.x).toBe(c.side < 0 ? l.own.x : l.own.x + l.own.w);
            expect(p.end.x).toBe(c.side < 0 ? c.x + c.w : c.x);
            expect(p.d.startsWith('M')).toBe(true);
        });
    });

    it('returns board positions of matching cards only', () => {
        const l = layoutMap([device('a'), device('b')], { networkClusterIds: NETS });
        const c = cluster(l, '1');
        expect(cardPositions(l, new Set(['b']))).toEqual([{ x: c.x + c.items[1].x, y: c.y + c.items[1].y }]);
    });
});

describe('partner server clusters (Federation layer)', () => {
    const remote = (uid: string, cluster: string) => ({ uid: `remote:${uid}`, callsign: uid.toUpperCase(), kind: 'phone' as const, cluster, relayed_by: null });

    it('come after the other clusters as partner boxes, empty ones included', () => {
        const l = layoutMap([device('a'), device('p', { cluster: 'internet', kind: 'phone' }), remote('r1', 'fed:alpha')], {
            networkClusterIds: NETS, partnerClusterIds: ['fed:alpha', 'fed:bravo'],
        });
        expect(l.clusters.map((c) => [c.id, c.kind])).toEqual([
            ['1', 'network'], ['2', 'network'], ['internet', 'internet'], ['fed:alpha', 'partner'], ['fed:bravo', 'partner'],
        ]);
        expect(cluster(l, 'fed:alpha')).toMatchObject({ networkId: null, members: ['remote:r1'] });
        expect(cluster(l, 'fed:alpha').items).toMatchObject([{ type: 'card', uid: 'remote:r1', role: 'direct' }]);
        expect(cluster(l, 'fed:bravo')).toMatchObject({ members: [], items: [], collapsed: false });
    });

    it('never turn into "unknown network" boxes, even when the list misses one', () => {
        expect(clusterOrder([remote('r1', 'fed:x'), device('b', { cluster: '9' })], NETS, [])).toEqual(['1', '2', '9', 'fed:x']);
    });

    it('share the balanced stacks with the radio networks, without overlaps', () => {
        const { devices, networks } = bigFleet();
        const remotes = Array.from({ length: 8 }, (_, i) => remote(`r${i}`, i < 5 ? 'fed:alpha' : 'fed:bravo'));
        const l = layoutMap([...devices, ...remotes], { networkClusterIds: networks.map((n) => String(n.id)), partnerClusterIds: ['fed:alpha', 'fed:bravo', 'fed:charlie'] });
        const partners = l.clusters.filter((c) => c.kind === 'partner');
        expect(partners).toHaveLength(3);
        [-1, 1].forEach((side) => {
            const stack = l.clusters.filter((c) => c.side === side).sort((a, b) => a.y - b.y);
            for (let i = 1; i < stack.length; i++) { expect(stack[i].y).toBeGreaterThanOrEqual(stack[i - 1].y + stack[i - 1].h); }
        });
        partners.forEach((c) => expect(c.side < 0 ? c.x + c.w < -OWN_W / 2 : c.x > OWN_W / 2).toBe(true));
    });

    it(`collapse over ${AUTO_COLLAPSE} users like any cluster`, () => {
        const many = Array.from({ length: AUTO_COLLAPSE + 1 }, (_, i) => remote(`r${i}`, 'fed:alpha'));
        const c = cluster(layoutMap(many, { networkClusterIds: NETS, partnerClusterIds: ['fed:alpha'] }), 'fed:alpha');
        expect(c.collapsed).toBe(true);
        expect(c.items).toEqual([]);
    });

    it('change the structure key', () => {
        const opts = { networkClusterIds: NETS };
        expect(structureKey([], { ...opts, partnerClusterIds: ['fed:alpha'] })).not.toBe(structureKey([], opts));
    });
});

describe('performance at 200 devices', () => {
    it('lays out in well under 50 ms and keeps the default view to about 150 cards', () => {
        const { devices, networks } = bigFleet();
        expect(devices.length).toBeGreaterThanOrEqual(200);
        const opts = { networkClusterIds: networks.map((n) => String(n.id)) };
        layoutMap(devices, opts); // warm up
        const t0 = performance.now();
        for (let i = 0; i < 10; i++) { layoutMap(devices, opts); }
        expect((performance.now() - t0) / 10).toBeLessThan(50);
        const cards = layoutMap(devices, opts).clusters.reduce((n, c) => n + c.items.length, 0);
        expect(cards).toBeGreaterThan(0);
        expect(cards).toBeLessThanOrEqual(150);
    });
});

describe('card cap', () => {
    const many = (n: number, cluster = '1') => Array.from({ length: n }, (_, i) => device(`d${i}`, { cluster }));

    it(`draws at most ${CARD_CAP} cards, then one "+N more" for the rest`, () => {
        const c = cluster(layoutMap(many(40), { networkClusterIds: NETS, collapsed: { 1: false } }), '1');
        expect(c.items.filter((it) => it.type === 'card')).toHaveLength(CARD_CAP);
        expect(c.items.at(-1)).toMatchObject({ type: 'overflow', id: 'overflow:1', hidden: 40 - CARD_CAP });
        expect(c.capped).toBe(40 - CARD_CAP);
        // Every device is still a member (health counts, the panel).
        expect(c.members).toHaveLength(40);
        const last = c.items.at(-1)!;
        expect(last.y + 26).toBeLessThanOrEqual(c.h);
    });

    it('has no "+N more" at the cap exactly', () => {
        const c = cluster(layoutMap(many(CARD_CAP), { networkClusterIds: NETS, collapsed: { 1: false } }), '1');
        expect(c.items.filter((it) => it.type === 'overflow')).toHaveLength(0);
        expect(c.capped).toBe(0);
    });

    it('still draws a search hit past the cap, so the search can frame it', () => {
        const l = layoutMap(many(40), { networkClusterIds: NETS, searchHits: new Set(['d39']) });
        const c = cluster(l, '1');
        expect(c.items.some((it) => it.type === 'card' && it.uid === 'd39')).toBe(true);
        expect(c.capped).toBe(40 - CARD_CAP - 1);
        expect(cardPositions(l, new Set(['d39']))).toHaveLength(1);
    });

    it('counts gateway families toward the cap and keeps whole families back', () => {
        const devs = [...family('gwa', 10), ...family('gwb', 10), ...family('gwc', 10), ...family('gwd', 10), ...family('gwe', 10)];
        const c = cluster(layoutMap(devs, { networkClusterIds: NETS, collapsed: { 1: false } }), '1');
        const cards = c.items.filter((it) => it.type === 'card');
        expect(cards.length).toBeLessThanOrEqual(CARD_CAP);
        expect(c.capped).toBe(11);
        expect(c.items.some((it) => it.type === 'card' && it.uid === 'gwe')).toBe(false);
        // An opened family is honoured in full.
        const opened = cluster(layoutMap(devs, { networkClusterIds: NETS, collapsed: { 1: false }, expandedFamilies: new Set(['gwa']) }), '1');
        expect(opened.links.filter((x) => x.gatewayUid === 'gwa')).toHaveLength(10);
    });

    it('counts a family as one block: opening it never pushes direct cards into "+N more"', () => {
        const direct = Array.from({ length: 12 }, (_, i) => device(`p${i}`, { cluster: '1' }));
        const devs = [...family('gwa', 20), ...direct];
        const opts = { networkClusterIds: NETS, collapsed: { 1: false } };
        const shownDirect = (c: ReturnType<typeof cluster>) => c.items.filter((it) => it.type === 'card' && it.role === 'direct').length;
        const closed = cluster(layoutMap(devs, opts), '1');
        const opened = cluster(layoutMap(devs, { ...opts, expandedFamilies: new Set(['gwa']) }), '1');
        expect(shownDirect(closed)).toBe(12);
        expect(shownDirect(opened)).toBe(12);
        expect(opened.links.filter((x) => x.gatewayUid === 'gwa')).toHaveLength(20);
        expect(opened.capped).toBe(0);
    });

    it('draws an opened family bigger than the cap in full, and caps the rest as if it were closed', () => {
        const direct = Array.from({ length: 30 }, (_, i) => device(`p${i}`, { cluster: '1' }));
        const devs = [...family('gwa', CARD_CAP + 6), ...direct];
        const c = cluster(layoutMap(devs, { networkClusterIds: NETS, collapsed: { 1: false }, expandedFamilies: new Set(['gwa']) }), '1');
        expect(c.links.filter((x) => x.gatewayUid === 'gwa')).toHaveLength(CARD_CAP + 6);
        // The family costs 1 + RELAYED_SHOWN (6), leaving 17 direct cards.
        expect(c.items.filter((it) => it.type === 'card' && it.role === 'direct')).toHaveLength(CARD_CAP - 7);
        expect(c.capped).toBe(30 - (CARD_CAP - 7));
    });
});

describe('compact (zoomed out)', () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => device(`d${i}`));

    it('lays out dots in a much smaller box, and keeps the cards the same', () => {
        const full = cluster(layoutMap(many(12), { networkClusterIds: NETS }), '1');
        const small = cluster(layoutMap(many(12), { networkClusterIds: NETS, compact: true }), '1');
        expect(small.items.map((it) => it.id)).toEqual(full.items.map((it) => it.id));
        expect(small.w * small.h).toBeLessThan(full.w * full.h / 2);
        const d = cardDims(true);
        expect(d.w).toBeLessThan(CARD_W / 4);
        const a = small.items[0];
        const b = small.items[1];
        expect(b.x - a.x).toBe(d.w + d.gridGap);
    });

    it('shrinks collapsed boxes to the header and count chips', () => {
        expect(collapsedHeight(30, true)).toBeLessThan(collapsedHeight(30, false));
        expect(cluster(layoutMap(many(30), { networkClusterIds: NETS, compact: true }), '1').h).toBe(collapsedHeight(30, true));
    });

    it('is part of the structure key', () => {
        expect(structureKey([], { networkClusterIds: NETS, compact: true })).not.toBe(structureKey([], { networkClusterIds: NETS }));
    });
});

describe('many partner servers', () => {
    const remote = (uid: string, cluster: string) => ({ uid: `remote:${uid}`, callsign: uid.toUpperCase(), kind: 'phone' as const, cluster, relayed_by: null });
    const ids = (n: number) => Array.from({ length: n }, (_, i) => `fed:p${i}`);

    it(`keeps a box each up to ${PARTNER_MERGE_OVER}`, () => {
        const l = layoutMap([], { networkClusterIds: NETS, partnerClusterIds: ids(PARTNER_MERGE_OVER) });
        expect(l.clusters.filter((c) => c.kind === 'partner')).toHaveLength(PARTNER_MERGE_OVER);
        expect(l.clusters.find((c) => c.id === FEDERATED_CLUSTER)).toBeUndefined();
    });

    it('merges more into one "Federated servers" box with a row per server', () => {
        const devs = [remote('a', 'fed:p0'), remote('b', 'fed:p4'), device('x')];
        const l = layoutMap(devs, { networkClusterIds: NETS, partnerClusterIds: ids(6) });
        expect(l.clusters.filter((c) => c.kind === 'partner')).toHaveLength(0);
        const f = cluster(l, FEDERATED_CLUSTER);
        expect(f.kind).toBe('federated');
        expect(f.items.map((it) => it.type === 'server' && it.partnerId)).toEqual(ids(6));
        expect(f.members.sort()).toEqual(['remote:a', 'remote:b']);
        expect(f.collapsed).toBe(false);
        expect(f.h).toBeGreaterThan(6 * 30);
    });

    it('draws the opened server as its own box beside the merged one', () => {
        const devs = [remote('a', 'fed:p0'), remote('b', 'fed:p4')];
        const l = layoutMap(devs, { networkClusterIds: NETS, partnerClusterIds: ids(6), expandedPartner: 'fed:p4' });
        const f = cluster(l, FEDERATED_CLUSTER);
        const p = cluster(l, 'fed:p4');
        expect(p.kind).toBe('partner');
        expect(p.side).toBe(f.side);
        expect(p.items).toMatchObject([{ type: 'card', uid: 'remote:b' }]);
        expect(f.members).toEqual(['remote:a']);
        expect(f.openPartners).toEqual(['fed:p4']);
        expect(structureKey(devs, { networkClusterIds: NETS, expandedPartner: 'fed:p4' })).not.toBe(structureKey(devs, { networkClusterIds: NETS }));
    });

    it('opens a server holding a search hit', () => {
        const l = layoutMap([remote('a', 'fed:p2')], { networkClusterIds: NETS, partnerClusterIds: ids(6), searchHits: new Set(['remote:a']) });
        expect(cluster(l, 'fed:p2').items).toHaveLength(1);
        expect(cardPositions(l, new Set(['remote:a']))).toHaveLength(1);
    });
});

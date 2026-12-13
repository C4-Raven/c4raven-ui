import '../../../../test-utils/i18n';
import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, userEvent, within } from '@test-utils';
import type { FederatedDevice, RadioDevice, RadioNetwork } from '../types';
import { RadioMap, type RadioMapProps } from './RadioMap';
import { AUTO_COLLAPSE } from './radioMapLayout';
import { ago, bigFleet, device, family, network, NOW } from './testFixtures';

const layoutSpy = vi.hoisted(() => ({ calls: 0 }));
vi.mock('./radioMapLayout', async (importOriginal) => {
    const orig = await importOriginal<typeof import('./radioMapLayout')>();
    return {
        ...orig,
        layoutMap: (...args: Parameters<typeof orig.layoutMap>) => { layoutSpy.calls += 1; return orig.layoutMap(...args); },
    };
});

function props(over: Partial<RadioMapProps> = {}): RadioMapProps {
    return {
        devices: [],
        networks: [network(1, { name: 'MPU5 mesh' })],
        now: NOW,
        matchUids: null,
        searchKey: '',
        canEdit: true,
        onOpenDevice: vi.fn(),
        onEditNetwork: vi.fn(),
        onAddRangeForIp: vi.fn(),
        onPingAll: vi.fn(),
        ...over,
    };
}

// test-utils' render wraps the first render in a fragment: rerender the same shape, or React remounts.
function renderMap(over: Partial<RadioMapProps> = {}) {
    const p = props(over);
    const utils = render(<RadioMap {...p} />);
    return { ...utils, p };
}

const card = (uid: string) => document.querySelector<HTMLElement>(`[data-rm-card="${uid}"]`)!;
const group = (id: string) => document.querySelector<HTMLElement>(`[data-cluster="${id}"]`)!;

describe('RadioMap layout and header', () => {
    it('draws the server, a box per network and the catch-all clusters with members', () => {
        renderMap({
            networks: [network(1, { name: 'MPU5 mesh', cidr: '10.20.0.0/16' }), network(2, { name: 'Harris team' })],
            devices: [device('a'), device('u1', { cluster: 'unmatched', ip: '10.99.4.17' }), device('p1', { cluster: 'internet', kind: 'phone' })],
            server: { tls_port: 8089, tcp_port: 8088 },
        });
        expect(screen.getByText('This Raven')).toBeInTheDocument();
        expect(screen.getByText('TLS 8089 · TCP 8088')).toBeInTheDocument();
        expect(screen.getByRole('group', { name: /^MPU5 mesh, 1 device/ })).toBeInTheDocument();
        expect(screen.getByRole('group', { name: /^Harris team, 0 devices/ })).toBeInTheDocument();
        expect(screen.getByRole('group', { name: /^Radio port, no matching network/ })).toBeInTheDocument();
        expect(screen.getByRole('group', { name: /^Internet & cellular/ })).toBeInTheDocument();
        expect(within(group('1')).getByText('10.20.0.0/16 · Persistent Systems MPU5')).toBeInTheDocument();
        expect(within(group('2')).getByText(/No devices heard from this network\. Is the range right\?/)).toBeInTheDocument();
    });

    it('wires edit, add range and ping all for admins', async () => {
        const { p } = renderMap({ devices: [device('a'), device('u1', { cluster: 'unmatched', ip: '10.99.4.17' })] });
        await userEvent.click(screen.getByRole('button', { name: 'Edit the range of MPU5 mesh' }));
        expect(p.onEditNetwork).toHaveBeenCalledWith(1);
        await userEvent.click(screen.getByRole('button', { name: 'Add a range for this address (10.99.4.17)' }));
        expect(p.onAddRangeForIp).toHaveBeenCalledWith('10.99.4.17');
        await userEvent.click(screen.getByRole('button', { name: /Ping every device in MPU5 mesh/ }));
        expect(p.onPingAll).toHaveBeenCalledWith(1);
    });

    it('copes with a device in a network the list does not know yet', () => {
        renderMap({ devices: [device('x', { cluster: '42' })] });
        expect(screen.getByRole('group', { name: /^Radio network, 1 device/ })).toBeInTheDocument();
    });
});

describe('read-only admins', () => {
    it('hide ranges and disable every change', () => {
        renderMap({
            canEdit: false,
            networks: [network(1, { name: 'MPU5 mesh', cidr: null }), network(2, { name: 'Empty', cidr: null })],
            devices: [device('a', { ip: null }), device('u1', { cluster: 'unmatched', ip: null })],
        });
        expect(within(group('1')).getByText('Address range hidden · Persistent Systems MPU5')).toBeInTheDocument();
        expect(screen.queryByText(/10\.1\.0\.0/)).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Edit the range of MPU5 mesh' })).toBeDisabled();
        expect(screen.getByRole('button', { name: /Ping every device in MPU5 mesh/ })).toBeDisabled();
        expect(screen.getByRole('button', { name: 'Add a range for this address' })).toBeDisabled();
        expect(within(group('2')).getByText('No devices heard from this network.')).toBeInTheDocument();
        expect(screen.queryByText(/Is the range right/)).not.toBeInTheDocument();
        // Looking around still works.
        expect(screen.getByRole('button', { name: /Collapse MPU5 mesh/ })).toBeEnabled();
    });
});

describe('collapse', () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => device(`d${i}`, { kind: i % 2 ? 'phone' : 'radio' }));

    it(`starts a cluster over ${AUTO_COLLAPSE} devices collapsed, with a summary`, async () => {
        renderMap({ devices: many(AUTO_COLLAPSE + 1) });
        expect(card('d0')).toBeNull();
        expect(within(group('1')).getByText('7 radios · 6 phones')).toBeInTheDocument();
        await userEvent.click(screen.getByRole('button', { name: 'Show 13 devices' }));
        expect(card('d0')).not.toBeNull();
        await userEvent.click(screen.getByRole('button', { name: 'Collapse MPU5 mesh' }));
        expect(card('d0')).toBeNull();
    });

    it('keeps a search-opened cluster open and says why the chevron is off', () => {
        renderMap({ devices: many(20), matchUids: new Set(['d3']), searchKey: 'd3' });
        expect(screen.getByRole('button', { name: 'Collapse MPU5 mesh' })).toBeDisabled();
    });

    it('opens a collapsed cluster and a family holding a search match', () => {
        renderMap({ devices: [...many(20), ...family('gw', 9)], matchUids: new Set(['gw-r8']), searchKey: 'r8' });
        expect(card('gw-r8')).not.toBeNull();
        expect(card('gw-r8').dataset.matched).toBe('true');
        expect(card('d3').dataset.dimmed).toBe('true');
        expect(screen.queryByText(/more relayed/)).not.toBeInTheDocument();
    });

    it('shows "+N more relayed" and opens the family on click', async () => {
        renderMap({ devices: family('gw', 9) });
        expect(card('gw-r6')).toBeNull();
        await userEvent.click(screen.getByRole('button', { name: '3 more relayed' }));
        expect(card('gw-r6')).not.toBeNull();
        expect(card('gw-r6')).toHaveFocus();
    });
});

describe('health styling', () => {
    const devs: RadioDevice[] = [
        ...family('gw', 0),
        device('rel-live', { kind: 'relayed', relayed_by: 'gw', last_heard: ago(10) }),
        device('rel-stale', { kind: 'relayed', relayed_by: 'gw', last_heard: ago(120) }),
        device('rel-lost', { kind: 'relayed', relayed_by: 'gw', last_heard: ago(1200) }),
        device('flappy', { reconnects_1h: 3, battery: 12 }),
        device('steady', { reconnects_1h: 2, battery: 20 }),
    ];

    it('marks each card with its health icon and word', () => {
        renderMap({ devices: devs });
        expect(card('rel-live').dataset.health).toBe('live');
        expect(card('rel-live')).toHaveTextContent('10 s ago · ATAK');
        expect(card('rel-stale')).toHaveTextContent('Stale · 2 min');
        expect(card('rel-lost')).toHaveTextContent('Lost · 20 min');
        expect(card('rel-lost').style.border).toContain('dashed');
        expect(card('rel-stale').getAttribute('aria-label')).toBe('REL-STALE, Relayed via GW, Stale, heard 2 min ago');
    });

    it('styles relay curves solid / dashed / dotted by the relayed device', () => {
        renderMap({ devices: devs });
        const path = (uid: string) => document.querySelector(`[data-relay="${uid}"]`)!;
        expect(path('rel-live').getAttribute('stroke-dasharray')).toBeNull();
        expect(path('rel-live').getAttribute('stroke')).toContain('--rm-live');
        expect(path('rel-stale').getAttribute('stroke-dasharray')).toBe('6 5');
        expect(path('rel-stale').getAttribute('stroke')).toContain('--rm-stale');
        expect(path('rel-lost').getAttribute('stroke-dasharray')).toBe('2 5');
        expect(path('rel-lost').getAttribute('stroke')).toContain('--rm-lost');
    });

    it('gives the trunk the best health in the cluster and a count chip', () => {
        renderMap({
            networks: [network(1, { name: 'A' }), network(2, { name: 'B' }), network(3, { name: 'C' })],
            devices: [device('a1', { last_heard: ago(900) }), device('a2', { last_heard: ago(5) }), device('b1', { cluster: '2', last_heard: ago(100) }), device('b2', { cluster: '2', last_heard: ago(1000) })],
        });
        const trunk = (id: string) => document.querySelector(`[data-trunk="${id}"]`)!;
        expect(trunk('1').getAttribute('data-health')).toBe('live');
        expect(trunk('2').getAttribute('data-health')).toBe('stale');
        expect(trunk('2').getAttribute('stroke-dasharray')).toBe('6 5');
        expect(trunk('3').getAttribute('data-health')).toBe('none');
        expect(screen.getByRole('img', { name: 'A: 1 live, 0 stale, 1 lost' })).toBeInTheDocument();
        expect(screen.getByRole('img', { name: 'C: no devices' })).toHaveTextContent('No devices');
    });

    it('flags flapping at 3 reconnects and low battery under 20%', () => {
        renderMap({ devices: devs });
        expect(card('flappy').querySelector('[data-flag="flapping"]')).not.toBeNull();
        expect(card('flappy').querySelector('[data-flag="battery"]')).not.toBeNull();
        expect(card('flappy').getAttribute('aria-label')).toMatch(/flapping, 3 reconnects in the last hour, battery 12%/);
        expect(card('steady').querySelector('[data-flag]')).toBeNull();
    });

    it('states the fixed thresholds in the legend', () => {
        renderMap();
        expect(screen.getAllByText('Thresholds fixed at 1 and 10 min').length).toBeGreaterThan(0);
        expect(screen.getAllByText('Live · heard under 1 min ago').length).toBeGreaterThan(0);
    });
});

describe('dimming', () => {
    it('dims filter non-matches without removing them', () => {
        renderMap({ devices: [device('a'), device('b')], matchUids: new Set(['a']) });
        expect(card('a').dataset.dimmed).toBeUndefined();
        expect(card('b').dataset.dimmed).toBe('true');
        expect(card('a').dataset.matched).toBeUndefined();
    });

    it('dims everything outside a hovered gateway family', () => {
        renderMap({ devices: [...family('gw', 2), device('other')] });
        fireEvent.pointerEnter(card('gw-r0'));
        expect(card('other').dataset.dimmed).toBe('true');
        expect(card('gw').dataset.dimmed).toBeUndefined();
        expect(card('gw-r1').dataset.dimmed).toBeUndefined();
        fireEvent.pointerLeave(card('gw-r0'));
        expect(card('other').dataset.dimmed).toBeUndefined();
    });
});

describe('keyboard', () => {
    const devs = [device('a'), device('b'), device('c'), device('x', { cluster: '2' }), device('y', { cluster: '2' })];
    const nets: RadioNetwork[] = [network(1, { name: 'One' }), network(2, { name: 'Two' })];

    it('offers a skip link to the table', async () => {
        const onShowTable = vi.fn();
        renderMap({ onShowTable });
        await userEvent.click(screen.getByRole('link', { name: 'Skip the map: show the device table' }));
        expect(onShowTable).toHaveBeenCalled();
    });

    it('has one tab stop per cluster and moves with arrows, Home and End', async () => {
        renderMap({ devices: devs, networks: nets });
        const stops = Array.from(document.querySelectorAll('[data-rm-card]')).filter((el) => el.getAttribute('tabindex') === '0');
        expect(stops.map((el) => (el as HTMLElement).dataset.rmCard)).toEqual(['a', 'x']);
        act(() => card('a').focus());
        await userEvent.keyboard('{ArrowRight}');
        expect(card('b')).toHaveFocus();
        expect(card('b').tabIndex).toBe(0);
        expect(card('a').tabIndex).toBe(-1);
        await userEvent.keyboard('{End}');
        expect(card('c')).toHaveFocus();
        await userEvent.keyboard('{ArrowDown}');
        expect(card('c')).toHaveFocus();
        await userEvent.keyboard('{Home}');
        expect(card('a')).toHaveFocus();
        await userEvent.keyboard('{ArrowLeft}');
        expect(card('a')).toHaveFocus();
    });

    it('Tab leaves the cluster: the next stops are the next cluster\'s header actions, then its one card stop', async () => {
        renderMap({ devices: devs, networks: nets });
        act(() => card('a').focus());
        await userEvent.tab();
        expect(screen.getByRole('button', { name: 'Edit the range of Two' })).toHaveFocus();
        await userEvent.tab();
        expect(screen.getByRole('button', { name: /Ping every device in Two/ })).toHaveFocus();
        await userEvent.tab();
        expect(screen.getByRole('button', { name: 'Collapse Two' })).toHaveFocus();
        await userEvent.tab();
        expect(card('x')).toHaveFocus();
    });

    it('Enter opens the device', async () => {
        const { p } = renderMap({ devices: devs, networks: nets });
        act(() => card('b').focus());
        await userEvent.keyboard('{Enter}');
        expect(p.onOpenDevice).toHaveBeenCalledWith('b');
    });

    it('keeps focus and the tab stop through a poll', async () => {
        const { rerender, p } = renderMap({ devices: devs, networks: nets });
        act(() => card('a').focus());
        await userEvent.keyboard('{ArrowRight}');
        const before = card('b');
        const polled = devs.map((d) => ({ ...d, last_heard: ago(30) }));
        rerender(<><RadioMap {...p} devices={polled} now={NOW + 10_000} /></>);
        expect(card('b')).toBe(before);
        expect(card('b')).toHaveFocus();
        expect(card('b').tabIndex).toBe(0);
    });
});

describe('performance at 200 devices', () => {
    it('re-runs the layout only when structure changes, not on a poll', () => {
        const { devices, networks } = bigFleet();
        expect(devices.length).toBeGreaterThanOrEqual(200);
        const p = props({ devices, networks });
        const t0 = performance.now();
        const { rerender } = render(<RadioMap {...p} />);
        const firstRender = performance.now() - t0;
        layoutSpy.calls = 0;
        for (let i = 1; i <= 3; i++) {
            const polled = devices.map((d) => ({ ...d, last_heard: ago(i * 7) }));
            rerender(<><RadioMap {...p} devices={polled} now={NOW + i * 10_000} /></>);
        }
        expect(layoutSpy.calls).toBe(0);
        // The server lists devices by last heard, so the order changes between polls: nothing moves.
        const pos = (uid: string) => `${card(uid)?.style.left},${card(uid)?.style.top}`;
        const before = pos('gw6-r1');
        rerender(<><RadioMap {...p} devices={[...devices].reverse()} now={NOW + 40_000} /></>);
        expect(layoutSpy.calls).toBe(0);
        expect(pos('gw6-r1')).toBe(before);
        // A structural change (a device moves network) does re-run it, once.
        const moved = devices.map((d) => (d.uid === 'n1d0' ? { ...d, cluster: '2' } : d));
        rerender(<><RadioMap {...p} devices={moved} /></>);
        expect(layoutSpy.calls).toBe(1);
        // Default collapse keeps the DOM small.
        expect(document.querySelectorAll('[data-rm-card]').length).toBeLessThanOrEqual(150);
        expect(firstRender).toBeLessThan(3000);
    });
});

describe('RadioMap federation layer', () => {
    const fedRoutes = {
        partners: [
            { id: 'p1', name: 'Alpha TAK', enabled: true, status: 'connected' as const, kind: null },
            { id: 'p2', name: 'Bravo Raven', enabled: true, status: 'waiting' as const, kind: null },
        ],
        users: [{ id: 1, username: 'alice', active: true, partners: ['p1'] }],
        orphans: [],
    };
    const red = (i: number, over: Partial<FederatedDevice> = {}): FederatedDevice => ({
        uid: `x${i}`, callsign: `RED-${i}`, user: `red${i}`, from: 'Alpha TAK', from_id: 'p1', last_heard: ago(5), health: 'live', ...over,
    });
    const partnerGroup = (name: string) => document.querySelector<HTMLElement>(`[data-cluster="fed:${name}"]`)!;

    it('draws nothing of the partners while the layer is off', () => {
        renderMap({ devices: [device('a')], federatedDevices: [red(1)] });
        expect(document.querySelector('[data-kind="partner"]')).toBeNull();
        expect(screen.queryByText('RED-1')).toBeNull();
        expect(document.querySelectorAll('[data-trunk]')).toHaveLength(1);
    });

    it('adds each partner server as a connection with its state and users', () => {
        renderMap({ devices: [device('a', { user: 'alice', kind: 'phone' })], federation: fedRoutes, federatedDevices: [red(1), red(2, { last_heard: ago(300) })] });
        const alpha = partnerGroup('alpha tak');
        expect(screen.getByRole('group', { name: /^Alpha TAK, 2 users\./ })).toBe(alpha);
        expect(within(alpha).getByText('Federated server · Connected')).toBeInTheDocument();
        expect(within(alpha).getByText('RED-1')).toBeInTheDocument();
        expect(within(alpha).getByText('Stale · 5 min')).toBeInTheDocument();
        expect(document.querySelector('[data-trunk="fed:alpha tak"]')).toHaveAttribute('data-health', 'live');
        expect(screen.getByRole('img', { name: 'Alpha TAK: 1 live, 1 stale, 0 lost' })).toBeInTheDocument();
        // Our own user is not repeated on the partner's side.
        expect(within(alpha).queryByText('A')).toBeNull();
        expect(within(partnerGroup('bravo raven')).getByText('Federated server · Waiting to connect')).toBeInTheDocument();
    });

    it('applies the health filter and search to partner cards, but not the kind or network filter', () => {
        const fed = [red(1), red(2, { last_heard: ago(300) })];
        const base = { devices: [device('a'), device('b')], federation: fedRoutes, federatedDevices: fed };
        // A kind or network filter (our devices only): partner cards stay lit.
        const { rerender, p } = renderMap({ ...base, matchUids: new Set(['a']) });
        expect(card('b').dataset.dimmed).toBe('true');
        expect(card('remote:x1').dataset.dimmed).toBeUndefined();
        expect(card('remote:x2').dataset.dimmed).toBeUndefined();
        // The health filter dims partner cards that don't pass it.
        rerender(<><RadioMap {...p} matchUids={new Set(['a'])} healthFilter="problems" /></>);
        expect(card('remote:x1').dataset.dimmed).toBe('true');
        expect(card('remote:x2').dataset.dimmed).toBeUndefined();
        // The search still has to match too.
        rerender(<><RadioMap {...p} matchUids={new Set()} healthFilter="problems" searchKey="RED-1" /></>);
        expect(card('remote:x2').dataset.dimmed).toBe('true');
    });

    it('re-fits when partner servers first arrive, but not after the user moved the view', async () => {
        const spy = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1000);
        const world = () => document.querySelector<HTMLElement>('[data-rm-world]')!.style.transform;
        try {
            const many = Array.from({ length: 8 }, (_, i) => ({ id: `p${i}`, name: `Partner ${i}`, enabled: true, status: 'connected' as const, kind: null }));
            // Saved on at page load: on, but Users routing not loaded yet.
            const { rerender, p } = renderMap({ devices: [device('a')], federation: null, federatedDevices: [] });
            const before = world();
            rerender(<><RadioMap {...p} federation={{ ...fedRoutes, partners: many.slice(0, 4) }} /></>);
            const afterArrive = world();
            expect(afterArrive).not.toBe(before);
            // The user zooms by hand: a later change in partners leaves the view alone.
            await userEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
            const moved = world();
            rerender(<><RadioMap {...p} federation={{ ...fedRoutes, partners: many }} /></>);
            expect(world()).toBe(moved);
            // Fit to view hands framing back to the map.
            await userEvent.click(screen.getByRole('button', { name: 'Fit to view' }));
            rerender(<><RadioMap {...p} federation={{ ...fedRoutes, partners: many.slice(0, 4) }} /></>);
            expect(world()).toBe(afterArrive);
        } finally { spy.mockRestore(); }
    });

    it('shows an empty partner and offers no edit, ping or add range there', () => {
        renderMap({ devices: [device('a')], federation: fedRoutes, federatedDevices: [] });
        const bravo = partnerGroup('bravo raven');
        expect(within(bravo).getByText('No users heard in 24 h')).toBeInTheDocument();
        expect(within(bravo).queryAllByRole('button')).toHaveLength(0);
        const alpha = partnerGroup('alpha tak');
        expect(within(alpha).queryByRole('button', { name: /Edit the range|Ping every|Add a range/ })).toBeNull();
    });

    it('does not open the device drawer for a remote card, and shows its details instead', async () => {
        const { p } = renderMap({ devices: [device('a')], federation: fedRoutes, federatedDevices: [red(1)] });
        await userEvent.click(card('remote:x1'));
        expect(p.onOpenDevice).not.toHaveBeenCalled();
        const tip = document.querySelector<HTMLElement>('[data-rm-tooltip]')!;
        expect(tip).toHaveTextContent('RED-1');
        expect(tip).toHaveTextContent('red1 · on Alpha TAK');
        expect(tip).toHaveTextContent('On a federated server: read only');
        await userEvent.click(card('a'));
        expect(p.onOpenDevice).toHaveBeenCalledWith('a');
    });

    it('still draws partners from the devices when routing could not be loaded', () => {
        renderMap({ devices: [device('a')], federation: null, federatedDevices: [red(1), red(2, { from: null })], federationError: 'Your account can’t see Federation Hub.' });
        expect(within(partnerGroup('alpha tak')).getByText('Federated server · State unknown')).toBeInTheDocument();
        expect(screen.getByRole('group', { name: /^Unknown server, 1 user\./ })).toBeInTheDocument();
        expect(screen.getByText('Your account can’t see Federation Hub.')).toBeInTheDocument();
    });

    it('shows state unknown while the latest Users routing poll failed', () => {
        renderMap({ devices: [device('a')], federation: fedRoutes, federatedDevices: [red(1)], federationError: 'Couldn’t load the federated servers.' });
        expect(within(partnerGroup('alpha tak')).getByText('Federated server · State unknown')).toBeInTheDocument();
    });

    it('collapses a partner with many users and opens it for a search hit', () => {
        const many = Array.from({ length: AUTO_COLLAPSE + 3 }, (_, i) => red(i));
        const { rerender, p } = renderMap({ devices: [device('a')], federation: fedRoutes, federatedDevices: many });
        expect(partnerGroup('alpha tak')).toHaveAttribute('data-collapsed', 'true');
        expect(within(partnerGroup('alpha tak')).getByText(`${AUTO_COLLAPSE + 3} users`, { selector: 'div' })).toBeInTheDocument();
        rerender(<><RadioMap {...p} matchUids={new Set<string>()} searchKey="red-7" /></>);
        expect(partnerGroup('alpha tak')).not.toHaveAttribute('data-collapsed');
        expect(card('remote:x7').dataset.matched).toBe('true');
        expect(card('remote:x7').dataset.dimmed).toBeUndefined();
        expect(card('remote:x1').dataset.dimmed).toBe('true');
    });
});

describe('scaling to many users', () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => device(`d${i}`));

    it('sums up a collapsed box as health chips and the devices that need attention, worst first', async () => {
        const devs = [
            ...many(16),
            device('s1', { last_heard: ago(120) }),
            device('s2', { last_heard: ago(300) }),
            device('l1', { last_heard: ago(1200) }),
            device('l2', { last_heard: ago(5000) }),
        ];
        const { p } = renderMap({ devices: devs });
        const g = group('1');
        expect(g).toHaveAttribute('data-collapsed', 'true');
        const chips = Array.from(g.querySelectorAll('[data-health-chip]')).map((el) => el.textContent);
        expect(chips).toEqual(['16 live', '2 stale', '2 lost']);
        const rows = Array.from(g.querySelectorAll<HTMLElement>('[data-rm-attention-row]')).map((el) => el.dataset.rmAttentionRow);
        expect(rows).toEqual(['l2', 'l1', 's2']);
        // No duplicate cards: the rows aren't cards.
        expect(card('l2')).toBeNull();
        await userEvent.click(within(g).getByRole('button', { name: /^L1, Radio, Lost/ }));
        expect(p.onOpenDevice).toHaveBeenCalledWith('l1');
    });

    it('says so when nothing in a collapsed box needs attention', () => {
        renderMap({ devices: many(20) });
        expect(within(group('1')).getByText('Every device is live, nothing needs attention')).toBeInTheDocument();
        expect(group('1').querySelectorAll('[data-rm-attention-row]')).toHaveLength(0);
    });

    it('caps an open box and lists everyone, searchable, in a side panel', async () => {
        const devs = [...many(38), device('lost1', { last_heard: ago(3000), user: 'bob' }), device('stale1', { last_heard: ago(200) })];
        const { p } = renderMap({ devices: devs });
        await userEvent.click(screen.getByRole('button', { name: 'Show 40 devices' }));
        expect(group('1').querySelectorAll('[data-rm-card]')).toHaveLength(24);
        await userEvent.click(screen.getByRole('button', { name: '16 more devices' }));
        const dialog = await screen.findByRole('dialog', { name: 'Everyone in MPU5 mesh' });
        const order = () => Array.from(dialog.querySelectorAll<HTMLElement>('[data-rm-panel-row]')).map((el) => el.dataset.rmPanelRow);
        expect(order()).toHaveLength(40);
        expect(order().slice(0, 2)).toEqual(['lost1', 'stale1']);
        await userEvent.type(within(dialog).getByRole('textbox', { name: 'Search this list' }), 'bob');
        expect(order()).toEqual(['lost1']);
        await userEvent.click(dialog.querySelector<HTMLElement>('[data-rm-panel-row="lost1"]')!);
        expect(p.onOpenDevice).toHaveBeenCalledWith('lost1');
    });

    it('draws a search match even when the cap would have hidden it', () => {
        renderMap({ devices: many(40), matchUids: new Set(['d39']), searchKey: 'd39' });
        expect(card('d39')).not.toBeNull();
        expect(card('d39').dataset.matched).toBe('true');
    });

    it('turns cards into health dots when zoomed out, and back when zoomed in', async () => {
        renderMap({ devices: [device('a'), device('b', { last_heard: ago(1200) })] });
        const zoomOut = screen.getByRole('button', { name: 'Zoom out' });
        for (let i = 0; i < 5; i++) { await userEvent.click(zoomOut); }
        expect(card('a')).toHaveAttribute('data-rm-dot');
        expect(card('a')).toHaveAttribute('title', 'A');
        expect(card('b').getAttribute('aria-label')).toMatch(/^B, Radio, Lost/);
        expect(card('b').style.border).toContain('dotted');
        // Still keyboard reachable, and still shows the tooltip.
        act(() => card('a').focus());
        await userEvent.keyboard('{ArrowRight}');
        expect(card('b')).toHaveFocus();
        fireEvent.pointerEnter(card('b'));
        expect(document.querySelector('[data-rm-tooltip]')).toHaveTextContent('B');
        fireEvent.pointerLeave(card('b'));
        const zoomIn = screen.getByRole('button', { name: 'Zoom in' });
        await userEvent.click(zoomIn);
        expect(card('a')).toHaveAttribute('data-rm-dot'); // 60%: inside the gap, no flicker
        await userEvent.click(zoomIn);
        expect(card('a')).not.toHaveAttribute('data-rm-dot');
    });
});

describe('many partner servers', () => {
    const names = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot'];
    const routes = {
        partners: names.map((n, i) => ({ id: `p${i}`, name: n, enabled: true, status: (i === 2 ? 'error' : 'connected') as 'error' | 'connected', kind: null })),
        users: [],
        orphans: [],
    };
    const fedDevs: FederatedDevice[] = [
        { uid: 'x1', callsign: 'ALPHA-1', user: 'a1', from: 'Alpha', from_id: 'p0', last_heard: ago(5), health: 'live' },
        { uid: 'x2', callsign: 'ECHO-1', user: 'e1', from: 'Echo', from_id: 'p4', last_heard: ago(5), health: 'live' },
        { uid: 'x3', callsign: 'DELTA-1', user: 'd1', from: 'Delta', from_id: 'p3', last_heard: ago(3000), health: 'lost' },
    ];

    it('merges more than four into one box with a row per server, and opens one beside it', async () => {
        renderMap({ devices: [device('a')], federation: routes, federatedDevices: fedDevs });
        expect(document.querySelectorAll('[data-kind="partner"]')).toHaveLength(0);
        const merged = group('federated');
        expect(merged).toHaveAttribute('data-kind', 'federated');
        expect(merged.querySelectorAll('[data-rm-server]')).toHaveLength(6);
        expect(within(merged).getByRole('button', { name: 'Charlie, Connection error, 0 users' })).toBeInTheDocument();
        // One line for all of them shows the worst partner (Delta: everyone lost).
        expect(document.querySelector('[data-trunk="federated"]')).toHaveAttribute('data-health', 'lost');
        expect(card('remote:x2')).toBeNull();

        await userEvent.click(within(merged).getByRole('button', { name: 'Echo, Connected, 1 user' }));
        expect(group('fed:echo')).toHaveAttribute('data-kind', 'partner');
        expect(card('remote:x2')).not.toBeNull();
        expect(within(merged).getByRole('button', { name: /^Echo,/ })).toHaveAttribute('aria-expanded', 'true');
        await userEvent.click(screen.getByRole('button', { name: 'Put Echo back in Federated servers' }));
        expect(group('fed:echo')).toBeNull();
        expect(card('remote:x2')).toBeNull();
    });

    it('keeps a box each with four or fewer', () => {
        renderMap({ devices: [device('a')], federation: { ...routes, partners: routes.partners.slice(0, 4) }, federatedDevices: fedDevs.slice(0, 1) });
        expect(group('federated')).toBeNull();
        expect(document.querySelectorAll('[data-kind="partner"]')).toHaveLength(4);
    });

    it('shows a remote "needs attention" row read-only', async () => {
        const lost = Array.from({ length: AUTO_COLLAPSE + 1 }, (_, i): FederatedDevice => ({ uid: `y${i}`, callsign: `RED-${i}`, user: `r${i}`, from: 'Alpha', from_id: 'p0', last_heard: ago(i ? 5 : 4000), health: 'live' }));
        const { p } = renderMap({ devices: [device('a')], federation: { ...routes, partners: routes.partners.slice(0, 1) }, federatedDevices: lost });
        await userEvent.click(within(group('fed:alpha')).getByRole('button', { name: /^RED-0, on Alpha, read only/ }));
        expect(p.onOpenDevice).not.toHaveBeenCalled();
        expect(document.querySelector('[data-rm-tooltip]')).toHaveTextContent('On a federated server: read only');
    });
});

describe('fitting with a real board width', () => {
    const zoomText = () => screen.getByText(/^\d+%$/).textContent;
    const world = () => document.querySelector<HTMLElement>('[data-rm-world]')!.style.transform;
    const anyDot = () => !!document.querySelector('[data-rm-dot]');

    it('picks the card mode as it fits, so Fit to view is stable', async () => {
        const spy = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1000);
        try {
            const { devices, networks } = bigFleet();
            renderMap({ devices, networks });
            const first = [zoomText(), anyDot(), world()];
            await userEvent.click(screen.getByRole('button', { name: 'Fit to view' }));
            expect([zoomText(), anyDot(), world()]).toEqual(first);
            await userEvent.click(screen.getByRole('button', { name: 'Fit to view' }));
            expect([zoomText(), anyDot(), world()]).toEqual(first);
        } finally { spy.mockRestore(); }
    });

    it('frames a search match where it is drawn, even starting zoomed out', async () => {
        const spy = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1000);
        try {
            const devs = Array.from({ length: 30 }, (_, i) => device(`d${i}`));
            const { rerender, p } = renderMap({ devices: devs });
            const zoomOut = screen.getByRole('button', { name: 'Zoom out' });
            while (!(zoomOut as HTMLButtonElement).disabled && parseInt(zoomText()!, 10) > 30) { await userEvent.click(zoomOut); }
            rerender(<><RadioMap {...p} matchUids={new Set(['d29'])} searchKey="d29" /></>);
            const m = /translate\(([-\d.]+)px, ([-\d.]+)px\) scale\(([\d.]+)\)/.exec(world())!;
            const [px, py, z] = [Number(m[1]), Number(m[2]), Number(m[3])];
            const c = card('d29');
            const box = c.closest<HTMLElement>('[data-cluster]')!;
            const x = (parseFloat(box.style.left) + parseFloat(c.style.left)) * z + px;
            const y = (parseFloat(box.style.top) + parseFloat(c.style.top)) * z + py;
            expect(x).toBeGreaterThanOrEqual(0);
            expect(x).toBeLessThan(1000);
            expect(y).toBeGreaterThanOrEqual(0);
            expect(y).toBeLessThan(640);
        } finally { spy.mockRestore(); }
    });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import { act, fireEvent, render, screen, userEvent, waitFor, within } from '@test-utils';
import type { NetworksResponse, Topology } from './types';
import { device, network, networksResponse, redacted, topology } from './__fixtures__/radio';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() }));
vi.mock('../../axios_config', () => ({ default: api }));

const notes = vi.hoisted(() => ({ success: vi.fn(), failure: vi.fn() }));
vi.mock('../pageUtils', async (orig) => ({
    ...(await orig<typeof import('../pageUtils')>()),
    notifySuccess: notes.success,
    notifyFailure: notes.failure,
}));

// The map is U1's; here a stand-in that shows what it was given and can call back
const mapProps = vi.hoisted(() => ({ last: null as any }));
vi.mock('./RadioMapSlot', () => ({
    RadioMapSlot: (props: any) => {
        mapProps.last = props;
        return (
            <div data-testid="radio-map">
                map:{props.devices.length}:{props.matchUids ? props.matchUids.size : 'all'}:{props.canEdit ? 'edit' : 'view'}
                <button type="button" onClick={() => props.onEditNetwork(1)}>map edit 1</button>
                <button type="button" onClick={() => props.onAddRangeForIp('10.99.4.17')}>map add ip</button>
                <button type="button" onClick={() => props.onPingAll(1)}>map ping all</button>
                <button type="button" onClick={() => props.onOpenDevice('GW')}>map open GW</button>
            </div>
        );
    },
}));

import RadioNetwork from './index';
import { resetFeatures } from '../../features';
import { storeAdminAccess } from '../../adminAccess';

i18n.use(initReactI18next).init({
    lng: 'en',
    resources: {},
    keySeparator: false,
    nsSeparator: false,
    interpolation: { escapeValue: false },
});

interface Server {
    topology: Topology | (() => Promise<never>);
    networks: NetworksResponse | (() => Promise<never>);
    features: Record<string, unknown>;
}
let server: Server;

const httpError = (status: number, data: unknown) => Object.assign(new Error(`HTTP ${status}`), { response: { status, data } });
const ok = (data: unknown) => Promise.resolve({ status: 200, data });

function answer(value: unknown) {
    return typeof value === 'function' ? (value as () => Promise<never>)() : ok(value);
}

function setup() {
    api.get.mockImplementation((url: string) => {
        if (url === '/api/features') { return ok(server.features); }
        if (url === '/api/me') { return ok({ roles: [] }); }
        if (url === '/api/radio/topology') { return answer(server.topology); }
        if (url === '/api/radio/networks') { return answer(server.networks); }
        return Promise.reject(new Error(`unmocked GET ${url}`));
    });
}

const radioGets = () => api.get.mock.calls.filter(([u]) => String(u).startsWith('/api/radio'));

async function renderPage() {
    render(<RadioNetwork />);
    await screen.findByRole('heading', { name: 'Networks' });
}

async function openTable() {
    await userEvent.click(screen.getByRole('radio', { name: /Table/ }));
    await screen.findByRole('button', { name: 'Open GW-ALPHA' });
}

const matchMedia = window.matchMedia;

beforeEach(() => {
    localStorage.clear();
    resetFeatures();
    storeAdminAccess({ roles: [{ name: 'administrator' }] });
    // mantine-datatable hides columns whose media query doesn't match; wide screen = Map view first
    window.matchMedia = ((query: string) => ({ ...matchMedia(query), matches: true })) as typeof window.matchMedia;
    server = { topology: topology(), networks: networksResponse(), features: { map: true, takServer: false } };
    for (const fn of Object.values(api)) { fn.mockReset(); }
    notes.success.mockReset();
    notes.failure.mockReset();
    mapProps.last = null;
    setup();
    Object.assign(navigator, { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } });
});

afterEach(() => {
    window.matchMedia = matchMedia;
    vi.useRealTimers();
});

describe('Radio network page: overview', () => {
    it('shows the header, live age, tiles and the network rows', async () => {
        await renderPage();
        expect(screen.getByRole('heading', { name: 'Network', level: 1 })).toBeInTheDocument();
        expect(screen.getByTestId('updated-age')).toHaveTextContent(/Updated just now · refreshes every 10 s/);
        expect(screen.getByRole('button', { name: '4 devices online. Show every device.' })).toHaveTextContent('1 gateway · 2 relayed · 1 phone');
        const row = screen.getByRole('listitem');
        expect(row).toHaveTextContent('MPU5 mesh');
        expect(row).toHaveTextContent('10.20.0.0/16');
        expect(row).toHaveTextContent('Persistent Systems MPU5');
        expect(within(row).getByText('3 devices: 2 live, 1 stale, 0 lost')).toBeInTheDocument();
    });

    it('switches to the table and focuses it from the map’s skip link', async () => {
        await renderPage();
        act(() => mapProps.last.onShowTable());
        await waitFor(() => expect(document.getElementById('radio-devices-table')).toHaveFocus());
        expect(screen.queryByTestId('radio-map')).toBeNull();
    });

    it('hands the map the devices, an edit flag and no filter', async () => {
        await renderPage();
        expect(screen.getByTestId('radio-map')).toHaveTextContent('map:4:all:edit');
        expect(mapProps.last.now).toBe(Date.parse(topology().generated_at));
        expect(mapProps.last.tableAnchorId).toBe('radio-devices-table');
    });

    it('filters to Stale from the tile, and the map dims the rest', async () => {
        await renderPage();
        const tile = screen.getByRole('button', { name: /stale\. Show only stale devices/ });
        expect(tile).toHaveAttribute('aria-pressed', 'false');
        await userEvent.click(tile);
        expect(tile).toHaveAttribute('aria-pressed', 'true');
        expect(screen.getByTestId('radio-map')).toHaveTextContent('map:4:1:edit');
        await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
        expect(screen.getByTestId('radio-map')).toHaveTextContent('map:4:all:edit');
    });

    it('polls topology and networks every 10 s', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        render(<RadioNetwork />);
        await screen.findByRole('heading', { name: 'Networks' });
        expect(radioGets()).toHaveLength(2);
        await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
        await waitFor(() => expect(radioGets()).toHaveLength(4));
        expect(radioGets().map(([u]) => u).sort()).toEqual([
            '/api/radio/networks', '/api/radio/networks', '/api/radio/topology', '/api/radio/topology',
        ]);
    });
});

describe('Radio network page: table', () => {
    it('lists devices with kind, network, IP and flags', async () => {
        await renderPage();
        await openTable();
        expect(document.querySelector('thead')).toHaveTextContent('IP address');
        const gwRow = screen.getByRole('button', { name: 'Open GW-ALPHA' }).closest('tr') as HTMLElement;
        expect(gwRow).toHaveTextContent('Gateway');
        expect(gwRow).toHaveTextContent('2 relayed');
        expect(gwRow).toHaveTextContent('10.20.3.11');
        expect(gwRow).toHaveTextContent('Flapping');
        const relayedRow = screen.getByRole('button', { name: 'Open SPECTRE-25' }).closest('tr') as HTMLElement;
        expect(relayedRow).toHaveTextContent('via GW-ALPHA');
        expect(relayedRow).toHaveTextContent('via gateway');
        const lostRow = screen.getByRole('button', { name: 'Open BRAVO-2' }).closest('tr') as HTMLElement;
        expect(lostRow).toHaveTextContent('Lost');
        expect(lostRow).toHaveTextContent('Internet & cellular');
    });

    it('searches and says when nothing matches', async () => {
        await renderPage();
        await openTable();
        await userEvent.type(screen.getByRole('textbox', { name: 'Search devices' }), 'k.ito');
        expect(screen.getByRole('button', { name: 'Open BRAVO-2' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Open GW-ALPHA' })).toBeNull();
        await userEvent.type(screen.getByRole('textbox', { name: 'Search devices' }), 'zzz');
        expect(await screen.findByText('No devices match these filters.')).toBeInTheDocument();
    });

    it('filters to a network from its row', async () => {
        await renderPage();
        await openTable();
        await userEvent.click(screen.getByRole('button', { name: 'Show only MPU5 mesh below' }));
        expect(screen.queryByRole('button', { name: 'Open BRAVO-2' })).toBeNull();
        expect(screen.getByRole('button', { name: 'Open SPECTRE-25' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Show only MPU5 mesh below' })).toHaveAttribute('aria-pressed', 'true');
    });
});

describe('Radio network page: editor', () => {
    beforeEach(() => {
        api.post.mockImplementation((url: string, body: any) => {
            if (url === '/api/radio/networks/preview') {
                return ok({
                    cidr: body.cidr, moves_in: 14, moves_in_relayed: 6,
                    overlaps: body.cidr === '10.20.16.0/20' ? [{ id: 1, name: 'MPU5 mesh', cidr: '10.20.0.0/16', winner: 'this' }] : [],
                    warnings: [], error: null,
                });
            }
            if (url === '/api/radio/networks') {
                return ok({ network: network({ id: 2, name: body.name, cidr: body.cidr }), warnings: [], moved: { devices: 14, relayed: 0 } });
            }
            return Promise.reject(new Error(`unmocked POST ${url}`));
        });
    });

    async function openAdd() {
        await renderPage();
        await userEvent.click(screen.getByRole('button', { name: 'Add radio network' }));
        return screen.getByRole('form', { name: 'Add radio network' });
    }

    it('checks the name and the range once they are left', async () => {
        const form = await openAdd();
        const name = within(form).getByRole('textbox', { name: 'Name' });
        const cidr = within(form).getByRole('textbox', { name: 'Address range or single address' });
        expect(name).toHaveFocus();
        await userEvent.type(name, 'mpu5 MESH');
        expect(within(form).queryByText(/already called/)).toBeNull();
        await userEvent.tab();
        expect(within(form).getByText('Another network is already called MPU5 mesh.')).toBeInTheDocument();
        await userEvent.type(cidr, 'not a range');
        await userEvent.tab();
        expect(within(form).getByText('Enter an address range like 10.20.0.0/16, or one address like 10.20.1.5.')).toBeInTheDocument();
        await userEvent.clear(cidr);
        await userEvent.type(cidr, '8.0.0.0/6');
        expect(within(form).getByText(/That covers over 16 million addresses/)).toBeInTheDocument();
        await userEvent.clear(cidr);
        await userEvent.type(cidr, '10.20.0.0/16');
        expect(within(form).getByText('10.20.0.0/16 is already listed as MPU5 mesh.')).toBeInTheDocument();
        // Nothing is saved while there are errors
        await userEvent.click(within(form).getByRole('button', { name: 'Add network' }));
        expect(api.post.mock.calls.filter(([u]) => u === '/api/radio/networks')).toHaveLength(0);
    });

    it('offers the host-bits fix and applies it', async () => {
        const form = await openAdd();
        const cidr = within(form).getByRole('textbox', { name: 'Address range or single address' });
        await userEvent.type(cidr, '10.20.4.0/20');
        await userEvent.tab();
        expect(within(form).getByText(/10\.20\.4\.0\/20 has host bits set\./)).toBeInTheDocument();
        await userEvent.click(within(form).getByRole('button', { name: 'Use 10.20.0.0/20' }));
        expect(cidr).toHaveValue('10.20.0.0/20');
    });

    it('accepts one address, previews the impact and the overlap, and saves', async () => {
        const form = await openAdd();
        await userEvent.type(within(form).getByRole('textbox', { name: 'Name' }), 'MPU5 squad B');
        const cidr = within(form).getByRole('textbox', { name: 'Address range or single address' });
        await userEvent.type(cidr, '10.20.1.5');
        expect(within(form).getByText(/One address: saved as 10\.20\.1\.5\/32/)).toBeInTheDocument();
        await userEvent.clear(cidr);
        await userEvent.type(cidr, '10.20.16.0/20');
        expect(await within(form).findByText('14 connected devices (plus 6 relayed) will show in this network as soon as you save.')).toBeInTheDocument();
        expect(within(form).getByText('Overlaps MPU5 mesh (10.20.0.0/16). Devices in both go to the narrower range (this one).')).toBeInTheDocument();
        // Debounced: one preview for the finished text, not one per keystroke
        const previews = api.post.mock.calls.filter(([u]) => u === '/api/radio/networks/preview');
        expect(previews.at(-1)?.[1]).toEqual({ cidr: '10.20.16.0/20' });
        expect(previews.length).toBeLessThanOrEqual(2);

        await userEvent.click(within(form).getByRole('button', { name: 'Add network' }));
        await waitFor(() => expect(notes.success).toHaveBeenCalledWith('MPU5 squad B (10.20.16.0/20): 14 devices now show in it.'));
        expect(api.post).toHaveBeenCalledWith('/api/radio/networks', { name: 'MPU5 squad B', cidr: '10.20.16.0/20', radio_type: null });
        expect(screen.queryByRole('form')).toBeNull();
        // The page re-reads at once
        await waitFor(() => expect(radioGets().length).toBeGreaterThanOrEqual(4));
    });

    it('shows a server refusal on the field it is about', async () => {
        api.post.mockImplementation((url: string, body: any) => {
            if (url === '/api/radio/networks/preview') { return ok({ cidr: body.cidr, moves_in: 0, moves_in_relayed: 0, overlaps: [], warnings: [], error: null }); }
            return Promise.reject(httpError(409, { error: 'duplicate_range', message: 'Silvus net already has 10.30.0.0/16.' }));
        });
        const form = await openAdd();
        await userEvent.type(within(form).getByRole('textbox', { name: 'Name' }), 'New');
        await userEvent.type(within(form).getByRole('textbox', { name: 'Address range or single address' }), '10.30.0.0/16');
        expect(await within(form).findByText('No connected device is in this range right now.')).toBeInTheDocument();
        await userEvent.click(within(form).getByRole('button', { name: 'Add network' }));
        expect(await within(form).findByText('Silvus net already has 10.30.0.0/16.')).toBeInTheDocument();
    });

    it('shows the preview error with its suggestion', async () => {
        api.post.mockImplementation((url: string, body: any) => ok({
            cidr: body.cidr, moves_in: 0, moves_in_relayed: 0, overlaps: [], warnings: [{ code: 'public_range', message: 'x' }],
            error: url.endsWith('preview') ? { error: 'invalid_cidr', message: 'The server says no.', suggestion: '10.40.0.0/16' } : null,
        }));
        const form = await openAdd();
        const cidr = within(form).getByRole('textbox', { name: 'Address range or single address' });
        await userEvent.type(cidr, '10.40.0.0/16');
        await userEvent.tab();
        expect(await within(form).findByText('The server says no.')).toBeInTheDocument();
        expect(within(form).getByRole('button', { name: 'Use 10.40.0.0/16' })).toBeInTheDocument();
    });

    it('closes the radio type list with Escape without cancelling the form', async () => {
        const form = await openAdd();
        await userEvent.type(within(form).getByRole('textbox', { name: 'Name' }), 'Keep me');
        const type = within(form).getAllByLabelText(/Radio type/).find((e) => e.tagName === 'INPUT') as HTMLElement;
        await userEvent.click(type);
        expect(await screen.findByRole('option', { name: 'Silvus StreamCaster', hidden: true })).toBeInTheDocument();
        await userEvent.keyboard('{Escape}');
        expect(screen.getByRole('form', { name: 'Add radio network' })).toBeInTheDocument();
        expect(within(form).getByRole('textbox', { name: 'Name' })).toHaveValue('Keep me');
        // The list is closed now, so the next Escape cancels
        await userEvent.keyboard('{Escape}');
        expect(screen.queryByRole('form')).toBeNull();
    });

    it('cancels with Escape', async () => {
        const form = await openAdd();
        fireEvent.keyDown(within(form).getByRole('textbox', { name: 'Name' }), { key: 'Escape' });
        expect(screen.queryByRole('form')).toBeNull();
    });

    it('opens the editor from the map: edit a row, or add a range prefilled with an address', async () => {
        await renderPage();
        await userEvent.click(screen.getByRole('button', { name: 'map edit 1' }));
        const edit = screen.getByRole('form', { name: 'Edit MPU5 mesh' });
        expect(within(edit).getByRole('textbox', { name: 'Address range or single address' })).toHaveValue('10.20.0.0/16');
        await userEvent.click(within(edit).getByRole('button', { name: 'Cancel' }));
        await userEvent.click(screen.getByRole('button', { name: 'map add ip' }));
        const add = screen.getByRole('form', { name: 'Add radio network' });
        expect(within(add).getByRole('textbox', { name: 'Address range or single address' })).toHaveValue('10.99.4.17');
    });

    it('edits with PUT and removes after a confirm', async () => {
        api.put.mockResolvedValue({ status: 200, data: { network: network({ name: 'Mesh A' }), warnings: [], moved: { devices: 0, relayed: 0 } } });
        api.delete.mockResolvedValue({ status: 200, data: { moved: { devices: 3, relayed: 0 } } });
        await renderPage();
        await userEvent.click(screen.getByRole('button', { name: 'Edit MPU5 mesh' }));
        const form = screen.getByRole('form', { name: 'Edit MPU5 mesh' });
        const name = within(form).getByRole('textbox', { name: 'Name' });
        await userEvent.clear(name);
        await userEvent.type(name, 'Mesh A');
        await userEvent.click(within(form).getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(api.put).toHaveBeenCalledWith('/api/radio/networks/1', { name: 'Mesh A', cidr: '10.20.0.0/16', radio_type: 'mpu5' }));

        await userEvent.click(screen.getByRole('button', { name: 'Remove MPU5 mesh' }));
        const dialog = await screen.findByRole('dialog', { name: 'Remove MPU5 mesh?' });
        expect(dialog).toHaveTextContent('Its 3 devices move to Internet & cellular or Radio port, no matching network straight away. Nothing is disconnected.');
        await userEvent.click(within(dialog).getByRole('button', { name: 'Remove network' }));
        await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/api/radio/networks/1'));
        expect(notes.success).toHaveBeenLastCalledWith('Removed MPU5 mesh. Its 3 devices moved to the other groups.');
    });
});

describe('Radio network page: device drawer', () => {
    async function openDevice(callsign: string) {
        await renderPage();
        await openTable();
        await userEvent.click(screen.getByRole('button', { name: `Open ${callsign}` }));
        return screen.findByRole('dialog');
    }

    it('shows the connection, device and relayed list for a gateway', async () => {
        const drawer = await openDevice('GW-ALPHA');
        expect(drawer).toHaveTextContent('Radio port 8088 (plain TCP)');
        expect(drawer).toHaveTextContent('MPU5 mesh 10.20.0.0/16');
        expect(drawer).toHaveTextContent('10.20.3.11');
        expect(drawer).toHaveTextContent('Not shared with any federation partner');
        expect(drawer).toHaveTextContent('Relayed devices (2)');
        await userEvent.click(within(drawer).getByRole('button', { name: /SPECTRE-25/ }));
        expect(await screen.findByRole('heading', { name: 'SPECTRE-25' })).toBeInTheDocument();
    });

    it('pings: shows the result, announces it and starts the 15 s cooldown', async () => {
        api.post.mockResolvedValue({ status: 200, data: { method: 'tak', outcome: 'pong', ok: true, rtt_ms: 681, sent: 1, lost: 0, at: new Date().toISOString(), measured_via: null } });
        const drawer = await openDevice('GW-ALPHA');
        await userEvent.click(within(drawer).getByRole('button', { name: 'Ping' }));
        expect(api.post).toHaveBeenCalledWith('/api/radio/devices/GW/ping', { method: 'tak' });
        const results = await within(drawer).findByTestId('ping-results');
        expect(results).toHaveTextContent('681 ms');
        expect(results).toHaveTextContent('1 of 1 answered, none lost');
        expect(within(drawer).getByRole('status')).toHaveTextContent('TAK ping to GW-ALPHA: 681 milliseconds round trip, no loss.');
        const again = within(drawer).getByRole('button', { name: /Ping again in 1[45] s/ });
        expect(again).toHaveAttribute('aria-disabled', 'true');
        expect(again).not.toBeDisabled();
        // Focus stays on the button through the request and the cooldown
        expect(again).toHaveFocus();
        await userEvent.click(again);
        expect(api.post).toHaveBeenCalledTimes(1);
    });

    it('shows "traffic" in amber words, and "none" as no reply', async () => {
        api.post.mockResolvedValueOnce({ status: 200, data: { method: 'tak', outcome: 'traffic', ok: false, rtt_ms: null, sent: 1, lost: 1, at: '2026-12-11T11:00:00Z', measured_via: null } });
        const drawer = await openDevice('BRAVO-2');
        await userEvent.click(within(drawer).getByRole('button', { name: 'Ping' }));
        const results = await within(drawer).findByTestId('ping-results');
        expect(results).toHaveTextContent('it sent data during the check');
        expect(results.querySelector('[data-tone="warn"]')).not.toBeNull();
    });

    it('turns a 429 into the server’s cooldown', async () => {
        api.post.mockRejectedValue(httpError(429, { error: 'rate_limited', retry_after_s: 12 }));
        const drawer = await openDevice('GW-ALPHA');
        await userEvent.click(within(drawer).getByRole('button', { name: 'Ping' }));
        expect(await within(drawer).findByRole('alert')).toHaveTextContent('You can ping GW-ALPHA again in 12 s.');
        expect(within(drawer).getByRole('button', { name: /Ping again in 1[12] s/ })).toHaveAttribute('aria-disabled', 'true');
    });

    it('explains a 503 for ICMP and keeps TAK ping usable', async () => {
        api.post.mockRejectedValue(httpError(503, { error: 'icmp_unavailable' }));
        const drawer = await openDevice('GW-ALPHA');
        await userEvent.click(within(drawer).getByRole('radio', { name: 'ICMP ping' }));
        expect(drawer).toHaveTextContent('Pings 10.20.3.11 from the server: 3 packets.');
        await userEvent.click(within(drawer).getByRole('button', { name: 'Ping' }));
        expect(await within(drawer).findByRole('alert')).toHaveTextContent('This server isn’t allowed to send ICMP pings. Use TAK ping instead.');
        expect(within(drawer).getByTestId('ping-disabled-reason')).toHaveTextContent('isn’t allowed to send ICMP pings');
        await userEvent.click(within(drawer).getByRole('radio', { name: 'TAK ping' }));
        expect(within(drawer).queryByTestId('ping-disabled-reason')).toBeNull();
    });

    it('says why a relayed device has no ICMP and a Meshtastic node no TAK ping', async () => {
        const drawer = await openDevice('SPECTRE-25');
        expect(drawer).toHaveTextContent('Relayed by GW-ALPHA');
        expect(drawer).toHaveTextContent('None of its own (uses GW-ALPHA)');
        expect(drawer).toHaveTextContent('The radio hop between the gateway and this device isn’t included.');
        await userEvent.click(within(drawer).getByRole('radio', { name: 'ICMP ping' }));
        expect(within(drawer).getByTestId('ping-disabled-reason')).toHaveTextContent('no address of its own');
        expect(within(drawer).getByRole('button', { name: 'Ping' })).toBeDisabled();

        await userEvent.click(within(drawer).getByRole('button', { name: 'GW-ALPHA' }));
        const gw = await screen.findByRole('dialog');
        await userEvent.click(within(gw).getByRole('button', { name: /MESH-7/ }));
        const mesh = await screen.findByRole('dialog');
        expect(within(mesh).getByTestId('ping-disabled-reason')).toHaveTextContent('Meshtastic and DMR radios can’t answer a TAK ping');
    });

    it('disconnects a relayed device’s gateway after a confirm', async () => {
        api.post.mockResolvedValue({ status: 200, data: { dropped: ['GW', 'R1', 'R2'] } });
        const drawer = await openDevice('SPECTRE-25');
        await userEvent.click(within(drawer).getByRole('button', { name: 'Disconnect gateway GW-ALPHA' }));
        const confirm = await screen.findByRole('dialog', { name: 'Disconnect GW-ALPHA?' });
        expect(confirm).toHaveTextContent('The 2 devices it relays drop off too.');
        await userEvent.click(within(confirm).getByRole('button', { name: 'Disconnect' }));
        await waitFor(() => expect(api.post).toHaveBeenCalledWith('/api/radio/devices/GW/disconnect'));
        expect(notes.success).toHaveBeenCalledWith('Disconnected GW-ALPHA. 2 relayed devices dropped off too.');
    });

    it('copies the IP, and says so when the clipboard is blocked', async () => {
        const drawer = await openDevice('GW-ALPHA');
        // The icon beside the address and the footer button
        const [icon, footer] = within(drawer).getAllByRole('button', { name: 'Copy IP' });
        await userEvent.click(footer);
        expect(navigator.clipboard.writeText).toHaveBeenCalledWith('10.20.3.11');
        (navigator.clipboard.writeText as any).mockRejectedValueOnce(new Error('denied'));
        await userEvent.click(icon);
        await waitFor(() => expect(notes.failure).toHaveBeenCalled());
    });

    it('stays open on the last known copy when the device drops out', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        await openDevice('BRAVO-2');
        server.topology = topology({ devices: topology().devices.filter((d) => d.uid !== 'P1') });
        await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
        await waitFor(() => expect(radioGets().length).toBeGreaterThanOrEqual(4));
        expect(screen.getByRole('heading', { name: 'BRAVO-2' })).toBeInTheDocument();
    });
});

describe('Radio network page: ping all', () => {
    it('confirms, runs the job, shows progress and the results', async () => {
        let polls = 0;
        api.post.mockResolvedValue({ status: 202, data: { job_id: 'j1' } });
        api.get.mockImplementation((url: string) => {
            if (url === '/api/radio/jobs/j1') {
                polls += 1;
                const done = polls >= 2;
                return ok({
                    job_id: 'j1', network_id: 1, total: 1, done: done ? 1 : 0, skipped: 1,
                    current: done ? null : { uid: 'GW', callsign: 'GW-ALPHA' },
                    results: done ? [{ uid: 'GW', callsign: 'GW-ALPHA', method: 'tak', outcome: 'none', ok: false, rtt_ms: null, sent: 1, lost: 1, at: '2026-12-11T11:59:59Z', measured_via: null }] : [],
                    finished: done, cancelled: false,
                });
            }
            if (url === '/api/radio/topology') { return ok(server.topology); }
            if (url === '/api/radio/networks') { return ok(server.networks); }
            return ok({});
        });
        await renderPage();
        await userEvent.click(screen.getByRole('button', { name: 'map ping all' }));
        const dialog = await screen.findByRole('dialog', { name: 'Ping all in MPU5 mesh?' });
        expect(dialog).toHaveTextContent('Raven sends a TAK ping to 1 device.');
        await userEvent.click(within(dialog).getByRole('button', { name: 'Ping all' }));
        expect(api.post).toHaveBeenCalledWith('/api/radio/networks/1/ping_all', { method: 'tak' });
        const progress = await screen.findByTestId('ping-all-progress');
        await waitFor(() => expect(progress).toHaveTextContent('now GW-ALPHA'), { timeout: 3000 });
        await waitFor(() => expect(progress).toHaveTextContent('0 replied, 1 no reply'), { timeout: 3000 });
        expect(progress).toHaveTextContent('1 skipped');
        expect(screen.getByTestId('page-status')).toHaveTextContent('Ping all in MPU5 mesh done: 0 replied, 1 no reply.');
        await userEvent.click(within(progress).getByRole('button', { name: 'See results in table' }));
        const gwRow = (await screen.findByRole('button', { name: 'Open GW-ALPHA' })).closest('tr') as HTMLElement;
        expect(gwRow).toHaveTextContent('No reply');
        expect(screen.queryByRole('button', { name: 'Open BRAVO-2' })).toBeNull();
    });

    it('says plainly when one is already running', async () => {
        api.post.mockRejectedValue(httpError(409, { error: 'busy' }));
        await renderPage();
        await userEvent.click(screen.getByRole('button', { name: 'Ping all in MPU5 mesh' }));
        await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Ping all' }));
        await waitFor(() => expect(notes.failure).toHaveBeenCalledWith('Couldn’t start ping all', 'A ping-all is already running for this network.'));
    });

    it('cancels a running job', async () => {
        api.post.mockResolvedValue({ status: 202, data: { job_id: 'j2' } });
        const running = { job_id: 'j2', network_id: 1, total: 3, done: 1, skipped: 0, current: { uid: 'GW', callsign: 'GW-ALPHA' }, results: [], finished: false, cancelled: false };
        api.get.mockImplementation((url: string) => {
            if (url === '/api/radio/jobs/j2') { return ok(running); }
            if (url === '/api/radio/topology') { return ok(server.topology); }
            return ok(server.networks);
        });
        api.delete.mockResolvedValue({ status: 200, data: { ...running, finished: true, cancelled: true, current: null } });
        await renderPage();
        await userEvent.click(screen.getByRole('button', { name: 'Ping all in MPU5 mesh' }));
        await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Ping all' }));
        const progress = await screen.findByTestId('ping-all-progress');
        await userEvent.click(within(progress).getByRole('button', { name: 'Cancel' }));
        expect(api.delete).toHaveBeenCalledWith('/api/radio/jobs/j2');
        await waitFor(() => expect(progress).toHaveTextContent('Stopped MPU5 mesh'));
    });
});

describe('Radio network page: read-only admin', () => {
    beforeEach(() => {
        storeAdminAccess({ roles: [{ name: 'admin_viewer' }], admin_view_areas: ['radio_network'] });
        [server.topology, server.networks] = redacted(topology(), networksResponse()) as [Topology, NetworksResponse];
    });

    it('explains, hides ranges and IPs, and disables every change', async () => {
        await renderPage();
        expect(screen.getByText(/You can look but not change anything/)).toBeInTheDocument();
        expect(screen.getByRole('listitem')).toHaveTextContent('Hidden');
        expect(screen.getByRole('button', { name: 'Add radio network' })).toBeDisabled();
        expect(screen.getByRole('button', { name: 'Edit MPU5 mesh' })).toBeDisabled();
        expect(screen.getByRole('button', { name: 'Remove MPU5 mesh' })).toBeDisabled();
        expect(screen.getByRole('button', { name: 'Ping all in MPU5 mesh' })).toBeDisabled();
        // Filtering is not a change
        expect(screen.getByRole('button', { name: 'Show only MPU5 mesh below' })).toBeEnabled();
        expect(screen.getByTestId('radio-map')).toHaveTextContent('view');

        await openTable();
        expect(document.querySelector('thead')).not.toHaveTextContent('IP address');
        expect(screen.getAllByText('Range hidden').length).toBeGreaterThan(0);
        await userEvent.click(screen.getByRole('button', { name: 'Open GW-ALPHA' }));
        const drawer = await screen.findByRole('dialog');
        expect(within(drawer).queryByText('IP address')).toBeNull();
        expect(within(drawer).getByRole('button', { name: 'Ping' })).toBeDisabled();
        expect(within(drawer).getByRole('button', { name: 'Disconnect' })).toBeDisabled();
        expect(within(drawer).queryByRole('button', { name: 'Copy IP' })).toBeNull();
        expect(within(drawer).queryByTestId('ping-disabled-reason')).toBeNull();
    });
});

describe('Radio network page: empty and error states', () => {
    it('invites the first network and warns that radio users may be hiding', async () => {
        server.networks = { networks: [], can_edit: true };
        server.topology = topology({ devices: [device()] });
        render(<RadioNetwork />);
        expect(await screen.findByText('No radio networks yet')).toBeInTheDocument();
        expect(screen.getByText('Radio users may be hiding under Internet & cellular')).toBeInTheDocument();
        await userEvent.click(screen.getByRole('button', { name: 'Add radio network' }));
        expect(screen.getByRole('form', { name: 'Add radio network' })).toBeInTheDocument();
    });

    it('says when nothing is connected', async () => {
        server.topology = topology({ devices: [] });
        await renderPage();
        expect(screen.getByText('No devices connected')).toBeInTheDocument();
        expect(screen.getByText(/port 8089, radios and radio gateways on the plain radio port 8088/)).toBeInTheDocument();
        expect(screen.getByText('No radios connected right now')).toBeInTheDocument();
    });

    it('says when networks are set up but no radio is connecting', async () => {
        server.topology = topology({ devices: [device()] });
        await renderPage();
        expect(screen.getByText('No radios connected right now')).toBeInTheDocument();
    });

    it('shows an error with a retry when the first load fails', async () => {
        server.topology = () => Promise.reject(httpError(500, {}));
        render(<RadioNetwork />);
        expect(await screen.findByText('Couldn’t reach the radio network service')).toBeInTheDocument();
        expect(screen.getByText('Not loaded yet · retrying')).toBeInTheDocument();
        server.topology = topology();
        await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
        expect(await screen.findByRole('heading', { name: 'Networks' })).toBeInTheDocument();
    });

    it('keeps the last known data when a later poll fails', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        await renderPage();
        server.topology = () => Promise.reject(httpError(502, {}));
        await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
        expect(await screen.findByText('Couldn’t reach the radio network service')).toBeInTheDocument();
        expect(screen.getByText(/Showing what was known at .*Raven keeps trying every 10 seconds\./)).toBeInTheDocument();
        expect(screen.getByTestId('updated-age')).toHaveTextContent(/Last updated .* · retrying/);
        expect(screen.getByRole('listitem')).toHaveTextContent('MPU5 mesh');
    });

    it('is not shown in TAK Server mode, and asks the API nothing', async () => {
        server.features = { map: true, takServer: true, tak: { login: true, capabilities: [] } };
        localStorage.setItem('features', JSON.stringify(server.features));
        render(<RadioNetwork />);
        expect(await screen.findByText(/isn’t available when Raven runs on top of a TAK Server/)).toBeInTheDocument();
        expect(radioGets()).toHaveLength(0);
    });

    it('shows the same notice when the API says not_available', async () => {
        server.topology = () => Promise.reject(httpError(404, { error: 'not_available' }));
        render(<RadioNetwork />);
        expect(await screen.findByText(/isn’t available when Raven runs on top of a TAK Server/)).toBeInTheDocument();
    });
});

describe('Radio network page: federation switch', () => {
    const routes = { partners: [{ id: 'p1', name: 'Alpha', enabled: true, status: 'connected', kind: null }], users: [], radios: [], orphans: [] };

    it('is off by default and asks for nothing', async () => {
        await renderPage();
        await screen.findByTestId('radio-map');
        expect(screen.getByRole('switch', { name: 'Federation' })).not.toBeChecked();
        expect(mapProps.last.federation).toBeUndefined();
        expect(api.get.mock.calls.some(([u]) => u === '/api/fedhub/user_routes')).toBe(false);
    });

    it('turned on, loads Users routing for the map and is remembered', async () => {
        const base = api.get.getMockImplementation()!;
        api.get.mockImplementation((url: string) => (url === '/api/fedhub/user_routes' ? ok(routes) : base(url)));
        await renderPage();
        await screen.findByTestId('radio-map');
        await userEvent.click(screen.getByRole('switch', { name: 'Federation' }));
        await waitFor(() => expect(mapProps.last.federation?.partners?.[0]?.name).toBe('Alpha'));
        expect(localStorage.getItem('raven.radioMap.federation')).toBe('1');
        // Off again: the map gets no partners (no partner boxes) and nothing more is asked.
        await userEvent.click(screen.getByRole('switch', { name: 'Federation' }));
        expect(mapProps.last.federation).toBeUndefined();
        expect(localStorage.getItem('raven.radioMap.federation')).toBe('0');
    });

    it('hands the map the devices on partner servers from topology.federated', async () => {
        const federated = [{ uid: 'R-1', callsign: 'BRAVO-1', user: 'bravo', from: 'Alpha', from_id: 'p1', last_heard: null, health: 'live' as const }];
        server.topology = { ...topology(), federated };
        await renderPage();
        await screen.findByTestId('radio-map');
        await waitFor(() => expect(mapProps.last.federatedDevices).toEqual(federated));
    });

    it('gives the map no partner devices when the server sends none', async () => {
        await renderPage();
        await screen.findByTestId('radio-map');
        expect(mapProps.last.federatedDevices).toBeNull();
    });

    it('tells the map why when the account cannot see Federation Hub', async () => {
        localStorage.setItem('raven.radioMap.federation', '1');
        const base = api.get.getMockImplementation()!;
        api.get.mockImplementation((url: string) => (url === '/api/fedhub/user_routes' ? Promise.reject(httpError(403, {})) : base(url)));
        await renderPage();
        await waitFor(() => expect(mapProps.last?.federationError).toBe('Your account can’t see Federation Hub.'));
        expect(mapProps.last.federation).toBeNull();
    });
});

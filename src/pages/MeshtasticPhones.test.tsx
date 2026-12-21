import { beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from 'i18next';
import { render, screen, within } from '@test-utils';

const api = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('../axios_config', () => ({ default: api }));

import { heardText, PhonesSection, type MeshPhone } from './MeshtasticPhones';

i18n.init({ lng: 'en', resources: {}, interpolation: { escapeValue: false } });

const NOW = Date.parse('2026-12-20T02:00:00Z');
const ON_MESH: MeshPhone = {
    uid: 'ANDROID-mesh',
    callsign: 'ALPHA',
    username: 'alice',
    radio: '!0badf00d',
    connected: false,
    on_mesh: true,
    gateway: 'a1b2c3d4',
    gateway_name: 'Hilltop GW',
    last_heard: new Date().toISOString(),
};
const ON_LTE: MeshPhone = { ...ON_MESH, uid: 'ANDROID-lte', callsign: 'BRAVO', username: null, connected: true, on_mesh: false, gateway: null, gateway_name: null };

describe('ATAK phones on the mesh', () => {
    beforeEach(() => {
        api.get.mockReset();
    });

    it('lists phones with how each one reaches the server', async () => {
        api.get.mockResolvedValue({ status: 200, data: { success: true, phones: [ON_MESH, ON_LTE] } });
        render(<PhonesSection />);
        const table = await screen.findByRole('table');
        const rows = within(table).getAllByRole('row');
        expect(rows).toHaveLength(3);
        expect(within(rows[1]).getByText('ALPHA')).toBeInTheDocument();
        expect(within(rows[1]).getByText('alice · !0badf00d')).toBeInTheDocument();
        expect(within(rows[1]).getByText('On the mesh')).toBeInTheDocument();
        expect(within(rows[1]).getByText('Hilltop GW')).toBeInTheDocument();
        expect(within(rows[2]).getByText('Internet')).toBeInTheDocument();
        expect(api.get).toHaveBeenCalledWith('/api/meshtastic/phones');
    });

    it('explains setup and says when no phone is heard yet', async () => {
        api.get.mockResolvedValue({ status: 200, data: { success: true, phones: [] } });
        render(<PhonesSection />);
        expect(await screen.findByText(/None yet/)).toBeInTheDocument();
        expect(screen.getByTestId('meshtastic-phone-setup')).toHaveTextContent('Raven Mesh plugin');
    });

    it('says so when the list fails to load', async () => {
        api.get.mockRejectedValue(new Error('down'));
        render(<PhonesSection />);
        expect(await screen.findByText('Couldn\'t load the phones.')).toBeInTheDocument();
    });

    it('words how long ago a phone was heard', () => {
        expect(heardText(null, NOW)).toBe('Never');
        expect(heardText(new Date(NOW - 20_000).toISOString(), NOW)).toBe('Just now');
        expect(heardText(new Date(NOW - 5 * 60_000).toISOString(), NOW)).toBe('5 min ago');
        expect(heardText(new Date(NOW - 3 * 3600_000).toISOString(), NOW)).toBe('3 h ago');
    });
});

// Labels are translated when adminAccess loads: initialise i18n first
import '../../test-utils/i18n';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, userEvent, waitFor } from '@test-utils';

let features: Record<string, unknown> = { map: true, takServer: false };
const api = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn() }));
vi.mock('../axios_config', () => ({ default: api }));

import { AdminAreasModal } from './AdminAreasModal';
import { resetFeatures } from '../features';


function renderModal(areas: string[] = []) {
    return render(
        <AdminAreasModal user={{ username: 'viewer', admin_view_areas: areas }} onClose={() => {}} onSaved={() => {}} />,
    );
}

describe('AdminAreasModal', () => {
    beforeEach(() => {
        localStorage.clear();
        resetFeatures();
        api.get.mockReset().mockImplementation(() => Promise.resolve({ status: 200, data: features }));
        api.put.mockReset().mockResolvedValue({ status: 200, data: {} });
    });

    it('offers Radio network, not TAK Server, on a Raven server', async () => {
        features = { map: true, takServer: false };
        renderModal(['radio_network']);
        const toggle = await screen.findByRole('switch', { name: 'Network' });
        expect(toggle).toBeChecked();
        expect(screen.queryByRole('switch', { name: 'TAK Server' })).toBeNull();
    });

    it('offers TAK Server, not Radio network, in TAK Server mode', async () => {
        features = { map: true, takServer: true, tak: { login: true, capabilities: [] } };
        renderModal();
        await waitFor(() => expect(screen.getByRole('switch', { name: 'TAK Server' })).toBeInTheDocument());
        expect(screen.queryByRole('switch', { name: 'Network' })).toBeNull();
    });

    it('saves the Radio network area', async () => {
        features = { map: true, takServer: false };
        renderModal();
        await userEvent.click(await screen.findByRole('switch', { name: 'Network' }));
        await userEvent.click(screen.getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(api.put).toHaveBeenCalledWith('/api/user/admin_view', { username: 'viewer', areas: ['radio_network'] }));
    });
});

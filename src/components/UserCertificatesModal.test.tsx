// The labels are translated when their modules load, so i18next must be ready first
import '../../test-utils/i18n';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@test-utils';

// jsdom has no document.fonts; the revoke dialog's autosize Textarea listens on it
if (!('fonts' in document)) {
    Object.defineProperty(document, 'fonts', {
        value: { addEventListener: () => {}, removeEventListener: () => {} },
    });
}

let features: Record<string, unknown> = { map: true, meshtastic: false };
let certificates: Record<string, unknown>[] = [];
const posted: { url: string; body: any }[] = [];

vi.mock('../axios_config', () => ({
    default: {
        get: vi.fn((url: string) => {
            if (url === '/api/features') {
                return Promise.resolve({ status: 200, data: features });
            }
            if (url === '/api/certificates') {
                return Promise.resolve({ status: 200, data: { results: certificates } });
            }
            return Promise.reject(new Error(`unmocked ${url}`));
        }),
        post: vi.fn((url: string, body: unknown) => {
            posted.push({ url, body });
            return Promise.resolve({ status: 200, data: { revoked: [{}], skipped: [] } });
        }),
    },
}));

import { UserCertificatesModal } from './UserCertificatesModal';
import { resetFeatures } from '../features';

const ravenCert = {
    id: 3, username: 'alice', callsign: 'ALPHA', eud_uid: 'ANDROID-1', serial_number: '0A1B',
    expiration_date: '2027-01-01T00:00:00Z', status: 'revoked', enrollment_blocked: true,
};
const takCert = {
    username: 'alice', callsign: 'ALPHA', eud_uid: null, serialNumber: '7F',
    expiration_date: '2027-01-01T00:00:00Z', status: 'valid', source: 'tak', hash: 'abc123',
};

function tak(capabilities: string[]) {
    return { map: true, meshtastic: false, takServer: true, tak: { login: false, capabilities, version: '5.8' } };
}

const open = () => render(<UserCertificatesModal username="alice" opened onClose={() => {}} />);

describe('UserCertificatesModal', () => {
    beforeEach(() => {
        localStorage.clear();
        localStorage.setItem('administrator', 'true');
        resetFeatures();
        posted.length = 0;
    });

    it('keeps the Raven controls, enrollment blocks included, outside TAK Server mode', async () => {
        features = { map: true, meshtastic: false };
        certificates = [ravenCert];
        open();
        expect(await screen.findByText('0A1B')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Revoke all certificates' })).toBeInTheDocument();
        await waitFor(() => expect(screen.getByRole('button', { name: /allow/i })).toBeInTheDocument());
    });

    it('in TAK Server mode without certs.revoke shows the certificates but no revoke controls', async () => {
        features = tak([]);
        certificates = [takCert];
        open();
        expect(await screen.findByText('7F')).toBeInTheDocument();
        await waitFor(() => expect(screen.getByText('Managed by TAK Server')).toBeInTheDocument());
        expect(screen.queryByRole('button', { name: 'Revoke all certificates' })).toBeNull();
        expect(within(screen.getByText('7F').closest('tr')!).queryByRole('button', { name: /^revoke$/i })).toBeNull();
        expect(screen.queryByLabelText('Revoke by serial number')).toBeNull();
    });

    it('in TAK Server mode hides enrollment blocks and revokes a TAK certificate by its hash', async () => {
        features = tak(['certs.revoke']);
        certificates = [takCert, { ...ravenCert, source: 'tak', hash: 'old' }];
        open();
        expect(await screen.findByText('7F')).toBeInTheDocument();
        expect(await screen.findByText(/issued by TAK Server's CA/)).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /allow/i })).toBeNull();
        const row = screen.getByText('7F').closest('tr')!;
        fireEvent.click(within(row).getByRole('button', { name: /^revoke$/i }));
        expect(await screen.findByText(/will be revoked in TAK Server/)).toBeInTheDocument();
        const confirm = screen.getAllByRole('button', { name: /revoke/i }).at(-1)!;
        fireEvent.click(confirm);
        await waitFor(() => expect(posted).toHaveLength(1));
        expect(posted[0].url).toBe('/api/certificates/revoke');
        expect(posted[0].body).toMatchObject({ hash: 'abc123', serial: '7F' });
    });
});

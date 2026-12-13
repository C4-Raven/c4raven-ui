import '../../../test-utils/i18n';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// useTranslation's t from the initialised i18next, so {{count}}/{{name}} interpolate.
vi.mock('react-i18next', async (importOriginal) => {
    const i18n = (await import('i18next')).default;
    const t = i18n.t.bind(i18n);
    return { ...(await importOriginal<object>()), useTranslation: () => ({ t, i18n }) };
});
import { render, screen, userEvent, waitFor } from '../../../test-utils';
import overviewLive from './__fixtures__/overview_live.json';
import type { Overview, Partner } from './types';

vi.mock('./api', () => ({
    knownGroups: vi.fn(() => Promise.resolve([])),
    patchPartner: vi.fn(),
}));
vi.mock('@mantine/notifications', () => ({ notifications: { show: vi.fn() } }));

import { patchPartner } from './api';
import PartnerEditor from './PartnerEditor';

const patch = vi.mocked(patchPartner);
const overview = overviewLive as unknown as Overview;
const base = overview.partners[0];
const TOKEN_FILTER = { type: 'allowed' as const, allowed: ['raven-route-0123456789ab'], disallowed: [] };

function renderEditor(partner: Partner, onOpenRouting = vi.fn()) {
    const onSaved = vi.fn();
    const onClose = vi.fn();
    render(<PartnerEditor partner={partner} overview={overview} onClose={onClose} onSaved={onSaved} onOpenRouting={onOpenRouting} />);
    return { onSaved, onClose, onOpenRouting };
}

async function openShareStep() {
    await userEvent.click(await screen.findByRole('button', { name: 'What to share' }));
}

describe('PartnerEditor and Users routing', () => {
    beforeEach(() => {
        patch.mockReset();
        patch.mockImplementation(async (_id, body) => ({ ...base, ...body } as Partner));
    });

    it('shows a pointer to Users routing instead of a share editor, and never sends share', async () => {
        const routed: Partner = { ...base, share: TOKEN_FILTER, routed_users: 2 };
        const { onSaved, onOpenRouting } = renderEditor(routed);
        await openShareStep();

        const dialog = screen.getByRole('dialog');
        expect(dialog).toHaveTextContent(/only the 2 users routed to Pub Server send to it and receive from it/);
        expect(dialog).not.toHaveTextContent('raven-route-');
        expect(screen.queryByLabelText(/^Only routed users/)).not.toBeInTheDocument();
        // Only the receive side has a filter editor now
        expect(screen.getAllByLabelText(/^Everything/)).toHaveLength(1);
        expect(screen.getByLabelText(/^Everything/)).toBeEnabled();

        await userEvent.click(screen.getByRole('button', { name: 'Change on the Users routing tab' }));
        expect(onOpenRouting).toHaveBeenCalled();

        // Change something else: the PATCH carries it, but never a share filter
        await userEvent.click(screen.getByLabelText(/^Let servers under their certificate authority talk to each other/));
        await userEvent.click(screen.getByRole('button', { name: /Save & apply/ }));
        await waitFor(() => expect(patch).toHaveBeenCalledTimes(1));
        const [, body] = patch.mock.calls[0];
        expect(body).toEqual({ interconnected: !base.interconnected });
        expect(body).not.toHaveProperty('share');
        await waitFor(() => expect(onSaved).toHaveBeenCalled());
    });

    it('says "1 user" for a single routed user', async () => {
        renderEditor({ ...base, share: TOKEN_FILTER, routed_users: 1 });
        await openShareStep();
        expect(screen.getByRole('dialog')).toHaveTextContent(/only the 1 user routed to Pub Server sends to it/);
    });

    it('says nothing is shared with an unrouted partner and offers "Route users"', async () => {
        const { onOpenRouting } = renderEditor({ ...base, routed_users: 0 });
        await openShareStep();
        expect(screen.getByRole('dialog')).toHaveTextContent('Nothing is shared: no users are routed to Pub Server. Add users on the Users routing tab to start sharing with it.');
        expect(screen.getAllByLabelText(/^Everything/)).toHaveLength(1);
        await userEvent.click(screen.getByRole('button', { name: 'Route users' }));
        expect(onOpenRouting).toHaveBeenCalled();
    });

    it('still sends receive filter changes, without share', async () => {
        renderEditor({ ...base, routed_users: 0 });
        await openShareStep();
        await userEvent.click(screen.getByLabelText(/^Everything/));
        await userEvent.click(screen.getByRole('button', { name: /Save & apply/ }));
        // "Only some groups" with no group listed is refused before any PATCH
        expect(patch).not.toHaveBeenCalled();
        expect(screen.getByText('Add at least one allowed group, or choose Everything')).toBeInTheDocument();
    });
});

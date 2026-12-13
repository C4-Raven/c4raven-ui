import '../../../test-utils/i18n';
import { describe, expect, it, vi } from 'vitest';

// useTranslation's t from the initialised i18next, so {{count}}/{{name}} interpolate.
vi.mock('react-i18next', async (importOriginal) => {
    const i18n = (await import('i18next')).default;
    const t = i18n.t.bind(i18n);
    return { ...(await importOriginal<object>()), useTranslation: () => ({ t, i18n }) };
});
import { render, screen, userEvent } from '../../../test-utils';
import overviewLive from './__fixtures__/overview_live.json';
import PartnerCard from './PartnerCard';
import type { Overview, Partner } from './types';

const base = (overviewLive as unknown as Overview).partners[0];
const TOKEN_FILTER = { type: 'allowed' as const, allowed: ['raven-route-0123456789ab'], disallowed: [] };

function renderCard(partner: Partner, onOpenRouting = vi.fn()) {
    const noop = vi.fn();
    render(
        <PartnerCard
            partner={partner}
            onEdit={noop}
            onCheck={noop}
            onReconnect={noop}
            onRemove={noop}
            onToggle={noop}
            onOpenRouting={onOpenRouting}
        />,
    );
    return onOpenRouting;
}

describe('PartnerCard and Users routing', () => {
    it('reads an unrouted partner as "Nothing shared" with a Route users link, not a fault', async () => {
        const onOpenRouting = renderCard({ ...base, routed_users: 0, problems: ['no_users_routed'] });
        expect(screen.getByText('Nothing shared')).toBeInTheDocument();
        expect(screen.getByText(/No users routed, so nothing is shared\./)).toBeInTheDocument();
        // The server's note for the same state isn't repeated
        expect(screen.queryByText(/Add users on the Users routing tab to start sharing\./)).not.toBeInTheDocument();
        await userEvent.click(screen.getByRole('button', { name: 'Route users' }));
        expect(onOpenRouting).toHaveBeenCalled();
    });

    it('counts routed users and hides the route token filter', () => {
        renderCard({ ...base, share: TOKEN_FILTER, routed_users: 2 });
        expect(screen.getByText('2 routed users')).toBeInTheDocument();
        expect(screen.queryByText('Nothing shared')).not.toBeInTheDocument();
        expect(screen.queryByText('1 allowed')).not.toBeInTheDocument();
    });
});

import '../../../../test-utils/i18n';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// useTranslation's t from the initialised i18next, so {{count}}/{{name}} interpolate.
vi.mock('react-i18next', async (importOriginal) => {
    const i18n = (await import('i18next')).default;
    const t = i18n.t.bind(i18n);
    return { ...(await importOriginal<object>()), useTranslation: () => ({ t, i18n }) };
});
import { MemoryRouter } from 'react-router';
import { act } from '@testing-library/react';
import { render, screen, userEvent, waitFor, within } from '../../../../test-utils';
import axios from '../../../axios_config';
import type { UserRoutes } from './types';

vi.mock('../../../axios_config', () => ({
    default: { get: vi.fn(), put: vi.fn() },
}));

const show = vi.fn();
vi.mock('@mantine/notifications', () => ({ notifications: { show: (...a: unknown[]) => show(...a) } }));

import { UsersRoutingTab } from './UsersRoutingTab';

const get = vi.mocked(axios.get);
const put = vi.mocked(axios.put);

const A = 'CN=Alpha CA,O=Org';
const B = 'bravo-out';

function routes(byPartner: Record<string, number[]>, extra: Partial<UserRoutes> = {}): UserRoutes {
    const users = [
        { id: 1, username: 'alice', active: true },
        { id: 2, username: 'bob', active: true },
        { id: 3, username: 'carol', active: true },
    ].map((u) => ({ ...u, partners: Object.keys(byPartner).filter((p) => byPartner[p].includes(u.id)) }));
    return {
        partners: [
            { id: A, name: 'Alpha', enabled: true, status: 'connected', kind: 'raven_hub' },
            { id: B, name: 'Bravo', enabled: true, status: 'waiting', kind: 'tak_server' },
        ],
        users,
        orphans: [],
        ...extra,
    };
}

function renderTab(onChanged = vi.fn()) {
    render(
        <MemoryRouter>
            <UsersRoutingTab readOnly={localStorage.getItem('adminViewer') === 'true'} active onGoToPartners={vi.fn()} onChanged={onChanged} />
        </MemoryRouter>,
    );
    return onChanged;
}

/** The server box (board list item) whose heading is `name`. */
const box = (name: string) => within(screen.getByRole('heading', { level: 3, name }).closest('li')!);
const routedNames = (name: string) => within(box(name).getByRole('list', { name: `Users routed to ${name}` }))
    .queryAllByRole('listitem').map((li) => li.textContent);
const userBox = (name: string) => screen.getByRole('checkbox', { name });
/** GETs of the routes themselves (the user list also reads the Users page's filters). */
const routeGets = () => get.mock.calls.filter((c) => c[0] === '/api/fedhub/user_routes').length;
/** Answers the filters GET with `filters` and every other GET with `data`. */
const serve = (data: UserRoutes, filters: unknown = []) => get.mockImplementation(
    (url: string) => Promise.resolve({ data: url === '/api/users/filters' ? filters : data }) as any,
);

beforeEach(() => {
    get.mockReset();
    put.mockReset();
    show.mockReset();
});

afterEach(() => {
    localStorage.clear();
});

describe('UsersRoutingTab', () => {
    it('adds two ticked users to a server, lists them in its box, and removes one', async () => {
        get.mockResolvedValue({ data: routes({ [B]: [3] }) });
        const onChanged = renderTab();
        const user = userEvent.setup();

        await screen.findByRole('heading', { level: 3, name: 'Bravo' });
        expect(routedNames('Bravo')).toEqual(['carol']);
        // An unrouted server shares nothing: a gray note, never its share filter
        expect(box('Alpha').getByText('Nothing shared')).toBeInTheDocument();
        expect(box('Alpha').getByText('Add users to start sharing with this server.')).toBeInTheDocument();
        expect(box('Alpha').queryByText('All groups')).not.toBeInTheDocument();
        expect(box('Bravo').getByText('Sharing · 1')).toBeInTheDocument();

        await user.click(userBox('alice'));
        await user.click(userBox('bob'));
        expect(screen.getByText('2 users selected')).toBeInTheDocument();

        put.mockResolvedValueOnce({ data: routes({ [B]: [1, 2, 3] }) });
        await user.click(box('Bravo').getByRole('button', { name: 'Add 2 selected' }));

        await waitFor(() => expect(routedNames('Bravo')).toEqual(['alice', 'bob', 'carol']));
        expect(put).toHaveBeenCalledWith(`/api/fedhub/user_routes/${encodeURIComponent(B)}`, { user_ids: [1, 2, 3] });
        expect(box('Bravo').getByText('Sharing · 3')).toBeInTheDocument();
        expect(onChanged).toHaveBeenCalledTimes(1);

        put.mockResolvedValueOnce({ data: routes({ [B]: [1, 3] }) });
        await user.click(box('Bravo').getByRole('button', { name: 'Remove bob from Bravo' }));

        await waitFor(() => expect(routedNames('Bravo')).toEqual(['alice', 'carol']));
        expect(put).toHaveBeenLastCalledWith(`/api/fedhub/user_routes/${encodeURIComponent(B)}`, { user_ids: [1, 3] });
    });

    it('asks before starting to share with a server that had no routed users', async () => {
        get.mockResolvedValue({ data: routes({}) });
        renderTab();
        const user = userEvent.setup();

        await screen.findByText('Nothing is shared yet');
        await user.click(userBox('alice'));
        await user.click(box('Alpha').getByRole('button', { name: 'Add 1 selected' }));
        expect(put).not.toHaveBeenCalled();

        const dialog = await screen.findByRole('dialog');
        expect(dialog).toHaveTextContent('Start sharing with Alpha?');
        expect(dialog).toHaveTextContent('Nothing is shared with Alpha right now. After this, only the user you add sends to it and receives what it sends.');
        expect(within(dialog).queryByRole('button', { name: 'Limit to routed users' })).not.toBeInTheDocument();

        put.mockResolvedValueOnce({ data: routes({ [A]: [1] }) });
        await user.click(within(dialog).getByRole('button', { name: 'Start sharing' }));
        await waitFor(() => expect(routedNames('Alpha')).toEqual(['alice']));
        expect(put).toHaveBeenCalledWith(`/api/fedhub/user_routes/${encodeURIComponent(A)}`, { user_ids: [1] });
    });

    it('warns that removing the last routed user stops sharing with the server', async () => {
        get.mockResolvedValue({ data: routes({ [B]: [3] }) });
        renderTab();
        const user = userEvent.setup();

        await screen.findByRole('heading', { level: 3, name: 'Bravo' });
        await user.click(box('Bravo').getByRole('button', { name: 'Remove carol from Bravo' }));
        const dialog = await screen.findByRole('dialog');
        expect(dialog).toHaveTextContent('Stop sharing with Bravo?');
        expect(dialog).toHaveTextContent('carol is the last user routed here. Without any routed users, nothing is shared with Bravo');
        expect(dialog).not.toHaveTextContent(/sharing rules/);
        expect(put).not.toHaveBeenCalled();

        put.mockResolvedValueOnce({ data: routes({}) });
        await user.click(within(dialog).getByRole('button', { name: 'Remove and stop sharing' }));
        await waitFor(() => expect(put).toHaveBeenCalledWith(`/api/fedhub/user_routes/${encodeURIComponent(B)}`, { user_ids: [] }));
        await waitFor(() => expect(box('Bravo').getByText('Nothing shared')).toBeInTheDocument());
    });

    it('shows everything to a read-only admin but disables every change', async () => {
        localStorage.setItem('adminViewer', 'true');
        get.mockResolvedValue({ data: routes({ [B]: [3] }) });
        renderTab();

        await screen.findByRole('heading', { level: 3, name: 'Bravo' });
        expect(routedNames('Bravo')).toEqual(['carol']);
        for (const name of ['alice', 'bob', 'carol']) { expect(userBox(name)).toBeDisabled(); }
        expect(screen.getByRole('checkbox', { name: /Select all/ })).toBeDisabled();
        expect(box('Bravo').getByRole('button', { name: 'Remove carol from Bravo' })).toBeDisabled();
        expect(box('Alpha').getByRole('button', { name: 'Add selected' })).toBeDisabled();
        // Search stays usable.
        expect(screen.getByRole('textbox', { name: 'Search users' })).toBeEnabled();
    });

    it('explains an unreadable hub, links to Advanced and treats nothing as orphaned', async () => {
        get.mockResolvedValue({ data: { users: [{ id: 1, username: 'alice', active: true, partners: [A] }], partners: [], orphans: [], error: 'Hub down' } });
        renderTab();
        const user = userEvent.setup();

        expect(await screen.findByText('Couldn\'t read the Federation Hub')).toBeInTheDocument();
        expect(screen.getByText('Hub down')).toBeInTheDocument();
        expect(screen.queryByText('No servers to route to yet')).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /Forget/ })).not.toBeInTheDocument();
        expect(screen.queryByText(/removed server/)).not.toBeInTheDocument();
        expect(userBox('alice')).toBeInTheDocument();

        const opened = vi.fn();
        window.addEventListener('fedhub:open-advanced', opened);
        await user.click(screen.getByRole('button', { name: 'Open Advanced' }));
        window.removeEventListener('fedhub:open-advanced', opened);
        expect(opened).toHaveBeenCalledTimes(1);
    });

    it('forgets the routes of a removed server', async () => {
        get.mockResolvedValue({ data: routes({ gone: [2] }, { orphans: ['gone'] }) });
        renderTab();
        const user = userEvent.setup();

        expect(await screen.findByText(/1 removed server still has users routed to it/)).toBeInTheDocument();
        put.mockResolvedValueOnce({ data: routes({}) });
        await user.click(screen.getByRole('button', { name: /Forget the routes to/ }));
        expect(put).toHaveBeenCalledWith('/api/fedhub/user_routes/gone', { user_ids: [] });
        await waitFor(() => expect(screen.queryByText('Not in use')).not.toBeInTheDocument());
    });

    it('reads the routes again when the tab is shown again', async () => {
        get.mockResolvedValue({ data: routes({}) });
        const ui = (active: boolean) => (
            <MemoryRouter>
                <UsersRoutingTab readOnly={false} active={active} onGoToPartners={vi.fn()} onChanged={vi.fn()} />
            </MemoryRouter>
        );
        const { rerender } = render(ui(true));
        await screen.findByRole('heading', { level: 3, name: 'Bravo' });
        expect(routeGets()).toBe(1);

        // A partner is removed on the Partners tab while this tab is hidden.
        rerender(<>{ui(false)}</>);
        expect(routeGets()).toBe(1);
        get.mockResolvedValue({ data: { ...routes({}), partners: routes({}).partners.slice(0, 1) } });
        rerender(<>{ui(true)}</>);
        await waitFor(() => expect(routeGets()).toBe(2));
        await waitFor(() => expect(screen.queryByRole('heading', { level: 3, name: 'Bravo' })).not.toBeInTheDocument());
    });

    it('routes everyone in a Users page filter at once', async () => {
        serve(routes({}), [
            { id: 7, name: '7 SQN', usernames: ['alice', 'carol'] },
            { id: 9, name: 'Ops', usernames: ['bob'] },
        ]);
        renderTab();
        const user = userEvent.setup();

        await screen.findByRole('heading', { level: 3, name: 'Bravo' });
        await user.click(await screen.findByRole('radio', { name: 'Filters' }));
        // The first filter (by name) is picked; only its users are listed.
        expect(await screen.findByRole('checkbox', { name: 'alice' })).toBeInTheDocument();
        expect(screen.getByRole('checkbox', { name: 'carol' })).toBeInTheDocument();
        expect(screen.queryByRole('checkbox', { name: 'bob' })).not.toBeInTheDocument();

        await user.click(screen.getByRole('checkbox', { name: 'Select all 2 in 7 SQN' }));
        put.mockResolvedValueOnce({ data: routes({ [B]: [1, 3] }) });
        await user.click(box('Bravo').getByRole('button', { name: 'Add 2 selected' }));
        await user.click(await screen.findByRole('button', { name: 'Start sharing' }));
        expect(put).toHaveBeenCalledWith(`/api/fedhub/user_routes/${encodeURIComponent(B)}`, { user_ids: [1, 3] });
    });

    it('offers no Filters option when the filters can\'t be read', async () => {
        get.mockImplementation((url: string) => (url === '/api/users/filters'
            ? Promise.reject(Object.assign(new Error('Forbidden'), { response: { status: 403 } }))
            : Promise.resolve({ data: routes({}) })) as any);
        renderTab();
        await screen.findByRole('heading', { level: 3, name: 'Bravo' });
        await waitFor(() => expect(get).toHaveBeenCalledWith('/api/users/filters'));
        await act(async () => { await Promise.resolve(); });
        expect(screen.getByRole('radio', { name: 'Routed' })).toBeInTheDocument();
        expect(screen.queryByRole('radio', { name: 'Filters' })).not.toBeInTheDocument();
    });
});

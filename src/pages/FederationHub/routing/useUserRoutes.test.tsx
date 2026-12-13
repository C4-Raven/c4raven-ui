import '../../../../test-utils/i18n';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import axios from '../../../axios_config';
import type { UserRoutes } from './types';

vi.mock('../../../axios_config', () => ({
    default: { get: vi.fn(), put: vi.fn() },
}));

const show = vi.fn();
vi.mock('@mantine/notifications', () => ({ notifications: { show: (...a: unknown[]) => show(...a) } }));

import { useUserRoutes } from './useUserRoutes';

const get = vi.mocked(axios.get);
const put = vi.mocked(axios.put);

const A = 'CN=Alpha CA,O=Org/OU=a=b';
const B = 'bravo-out';

function routes(byPartner: Record<string, number[]>, orphans: string[] = []): UserRoutes {
    const users = [
        { id: 1, username: 'alice', active: true },
        { id: 2, username: 'bob', active: true },
        { id: 3, username: 'carol', active: false },
    ].map((u) => ({ ...u, partners: Object.keys(byPartner).filter((p) => byPartner[p].includes(u.id)) }));
    return {
        partners: [
            { id: A, name: 'Alpha', enabled: true, status: 'connected', kind: 'raven_hub' },
            { id: B, name: 'Bravo', enabled: true, status: 'waiting', kind: 'tak_server' },
        ],
        users,
        orphans,
    };
}

/** A promise the test resolves or rejects by hand. */
function deferred<T>() {
    let resolve!: (v: T) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
}

/** Routed user ids of a partner. */
const ids = (r: ReturnType<typeof useUserRoutes>, pid: string) => r.membersOf(pid).map((m) => m.id);

async function loaded(initial: UserRoutes) {
    get.mockResolvedValueOnce({ data: initial });
    const hook = renderHook(() => useUserRoutes());
    await waitFor(() => expect(hook.result.current.loading).toBe(false));
    return hook;
}

beforeEach(() => {
    get.mockReset();
    put.mockReset();
    show.mockReset();
});

describe('useUserRoutes', () => {
    it('loads on mount', async () => {
        const { result } = await loaded(routes({ [A]: [1] }, ['gone']));
        expect(get).toHaveBeenCalledWith('/api/fedhub/user_routes');
        expect(result.current.error).toBeNull();
        expect(ids(result.current, A)).toEqual([1]);
        expect(ids(result.current, B)).toEqual([]);
        expect(result.current.orphans).toEqual([{ id: 'gone', members: [] }]);
    });

    it('reports a failed load as error text', async () => {
        get.mockRejectedValueOnce({ message: 'Network Error', response: { status: 502, data: { success: false, error: 'Hub down', code: 'hub_unreachable' } } });
        const { result } = renderHook(() => useUserRoutes());
        await waitFor(() => expect(result.current.loading).toBe(false));
        expect(result.current.data).toBeNull();
        expect(result.current.error).toBe('Hub down');
    });

    it('manages the selection', async () => {
        const { result } = await loaded(routes({}));
        act(() => result.current.toggle('u:1'));
        act(() => result.current.selectAll(['u:2', 'u:3']));
        expect([...result.current.selected].sort()).toEqual(['u:1', 'u:2', 'u:3']);
        act(() => result.current.clear(['u:2']));
        expect([...result.current.selected].sort()).toEqual(['u:1', 'u:3']);
        act(() => result.current.toggle('u:1'));
        expect([...result.current.selected].sort()).toEqual(['u:3']);
        act(() => result.current.setSelected(['u:1', 'u:2']));
        act(() => result.current.clear());
        expect(result.current.selected.size).toBe(0);
    });

    it('addSelectedTo merges into the partner list, PUTs to the encoded id, applies optimistically and clears the selection', async () => {
        const { result } = await loaded(routes({ [A]: [1], [B]: [2] }));
        const d = deferred<{ data: UserRoutes }>();
        put.mockReturnValueOnce(d.promise as any);
        act(() => result.current.setSelected(['u:2', 'u:3']));

        let done!: Promise<boolean>;
        act(() => { done = result.current.addSelectedTo(A); });
        expect(put).toHaveBeenCalledWith(`/api/fedhub/user_routes/${encodeURIComponent(A)}`, { user_ids: [1, 2, 3] });
        expect(put.mock.calls[0][0]).toBe('/api/fedhub/user_routes/CN%3DAlpha%20CA%2CO%3DOrg%2FOU%3Da%3Db');
        // Optimistic: shown at once, partner marked pending, user 2 still on B too.
        expect(ids(result.current, A)).toEqual([1, 2, 3]);
        expect(ids(result.current, B)).toEqual([2]);
        expect(result.current.pending.has(A)).toBe(true);

        await act(async () => {
            d.resolve({ data: routes({ [A]: [1, 2, 3], [B]: [2] }) });
            expect(await done).toBe(true);
        });
        expect(result.current.pending.size).toBe(0);
        expect(result.current.selected.size).toBe(0);
        expect(ids(result.current, A)).toEqual([1, 2, 3]);
        expect(show).not.toHaveBeenCalled();
    });

    it('rolls back, notifies with the server text and keeps the selection when the PUT fails', async () => {
        const { result } = await loaded(routes({ [A]: [1] }));
        put.mockRejectedValueOnce({ message: 'Request failed', response: { status: 409, data: { success: false, error: 'busy', code: 'busy' } } });
        act(() => result.current.setSelected(['u:2']));
        let ok: boolean | undefined;
        await act(async () => { ok = await result.current.addSelectedTo(A); });
        expect(ok).toBe(false);
        expect(ids(result.current, A)).toEqual([1]);
        expect([...result.current.selected]).toEqual(['u:2']);
        expect(result.current.pending.size).toBe(0);
        expect(show).toHaveBeenCalledWith(expect.objectContaining({
            color: 'red',
            title: 'Failed to update user routing',
            message: 'Another change to the Federation Hub is in progress. Wait a moment and try again.',
        }));
    });

    it('does not PUT when every ticked user is already routed there', async () => {
        const { result } = await loaded(routes({ [A]: [1, 2] }));
        act(() => result.current.setSelected(['u:1', 'u:2']));
        let ok: boolean | undefined;
        await act(async () => { ok = await result.current.addSelectedTo(A); });
        expect(ok).toBe(true);
        expect(put).not.toHaveBeenCalled();
        expect(result.current.selected.size).toBe(0);
    });

    it('does nothing with an empty selection', async () => {
        const { result } = await loaded(routes({}));
        let ok: boolean | undefined;
        await act(async () => { ok = await result.current.addSelectedTo(A); });
        expect(ok).toBe(false);
        expect(put).not.toHaveBeenCalled();
    });

    it('removeUser PUTs the list without that user', async () => {
        const { result } = await loaded(routes({ [A]: [1, 2], [B]: [1] }));
        put.mockResolvedValueOnce({ data: routes({ [A]: [2], [B]: [1] }) });
        let ok: boolean | undefined;
        await act(async () => { ok = await result.current.removeMember(A, 'u:1'); });
        expect(ok).toBe(true);
        expect(put).toHaveBeenCalledWith(`/api/fedhub/user_routes/${encodeURIComponent(A)}`, { user_ids: [2] });
        expect(ids(result.current, A)).toEqual([2]);
        expect(ids(result.current, B)).toEqual([1]);
    });

    it('shows the hub error of a GET that still lists users', async () => {
        const { result } = await loaded({ ...routes({ [A]: [1] }), partners: [], error: 'Hub down' });
        expect(result.current.error).toBe('Hub down');
        expect(result.current.orphans).toEqual([]);
        expect(result.current.data?.users).toHaveLength(3);
    });

    it('removeUser on an orphan forgets the whole orphan (the server accepts only [])', async () => {
        const data = routes({ gone: [1, 3] }, ['gone']);
        const { result } = await loaded(data);
        put.mockResolvedValueOnce({ data: routes({}) });
        await act(async () => { await result.current.removeMember('gone', 'u:3'); });
        expect(put).toHaveBeenCalledWith('/api/fedhub/user_routes/gone', { user_ids: [] });
    });

    it('forgetOrphan empties an orphaned partner', async () => {
        const data = routes({ gone: [3] }, ['gone']);
        const { result } = await loaded(data);
        expect(result.current.orphans.map((o) => [o.id, o.members.map((m) => m.key)])).toEqual([['gone', ['u:3']]]);
        put.mockResolvedValueOnce({ data: routes({}) });
        await act(async () => { await result.current.forgetOrphan('gone'); });
        expect(put).toHaveBeenCalledWith('/api/fedhub/user_routes/gone', { user_ids: [] });
        expect(result.current.orphans).toEqual([]);
    });

    it('refuses a second save for the same partner while one is pending', async () => {
        const { result } = await loaded(routes({ [A]: [1, 2] }));
        const d = deferred<{ data: UserRoutes }>();
        put.mockReturnValueOnce(d.promise as any);
        let first!: Promise<boolean>;
        act(() => { first = result.current.removeMember(A, 'u:1'); });
        let second: boolean | undefined;
        await act(async () => { second = await result.current.removeMember(A, 'u:2'); });
        expect(second).toBe(false);
        expect(put).toHaveBeenCalledTimes(1);
        await act(async () => { d.resolve({ data: routes({ [A]: [2] }) }); await first; });
    });

    it('keeps another partner\'s unsaved change when an earlier save answers first', async () => {
        const { result } = await loaded(routes({ [A]: [1], [B]: [1] }));
        const dA = deferred<{ data: UserRoutes }>();
        const dB = deferred<{ data: UserRoutes }>();
        put.mockReturnValueOnce(dA.promise as any).mockReturnValueOnce(dB.promise as any);
        let pA!: Promise<boolean>;
        let pB!: Promise<boolean>;
        act(() => { pA = result.current.removeMember(A, 'u:1'); });
        act(() => { pB = result.current.removeMember(B, 'u:1'); });
        // A's response predates B's save, so it still has user 1 on B.
        await act(async () => { dA.resolve({ data: routes({ [B]: [1] }) }); await pA; });
        expect(ids(result.current, B)).toEqual([]);
        expect(result.current.pending.has(B)).toBe(true);
        await act(async () => { dB.reject({ message: 'boom', response: { status: 500, data: { success: false, error: 'Hub said no', code: 'hub_error' } } }); await pB; });
        expect(ids(result.current, A)).toEqual([]);
        expect(ids(result.current, B)).toEqual([1]);
        expect(show).toHaveBeenCalledWith(expect.objectContaining({ message: 'Hub said no' }));
    });

    it('reads the server again once overlapping saves have all answered', async () => {
        const { result } = await loaded(routes({ [A]: [1], [B]: [1] }));
        const dA = deferred<{ data: UserRoutes }>();
        const dB = deferred<{ data: UserRoutes }>();
        put.mockReturnValueOnce(dA.promise as any).mockReturnValueOnce(dB.promise as any);
        get.mockResolvedValueOnce({ data: routes({}) });
        const calls = get.mock.calls.length;
        let pA!: Promise<boolean>;
        let pB!: Promise<boolean>;
        act(() => { pA = result.current.removeMember(A, 'u:1'); });
        act(() => { pB = result.current.removeMember(B, 'u:1'); });
        // B answers first; A's later answer was built before B's change and still has user 1 on B.
        await act(async () => { dB.resolve({ data: routes({ [A]: [1] }) }); await pB; });
        expect(get.mock.calls.length).toBe(calls);
        await act(async () => { dA.resolve({ data: routes({ [B]: [1] }) }); await pA; });
        await waitFor(() => expect(get.mock.calls.length).toBe(calls + 1));
        await waitFor(() => expect(ids(result.current, B)).toEqual([]));
        expect(ids(result.current, A)).toEqual([]);
    });

    it('drops a reload that started before a save finished, and prunes vanished users from the selection', async () => {
        const { result } = await loaded(routes({ [A]: [1] }));
        const slow = deferred<{ data: UserRoutes }>();
        get.mockReturnValueOnce(slow.promise as any);
        let r!: Promise<void>;
        act(() => { r = result.current.reload(); });
        put.mockResolvedValueOnce({ data: routes({ [A]: [1, 2] }) });
        act(() => result.current.setSelected(['u:2']));
        await act(async () => { await result.current.addSelectedTo(A); });
        await act(async () => { slow.resolve({ data: routes({ [A]: [1] }) }); await r; });
        expect(ids(result.current, A)).toEqual([1, 2]);
        expect(result.current.loading).toBe(false);

        const fewer = routes({ [A]: [1] });
        fewer.users = fewer.users.filter((u) => u.id !== 3);
        get.mockResolvedValueOnce({ data: fewer });
        act(() => result.current.setSelected(['u:1', 'u:3']));
        await act(async () => { await result.current.reload(); });
        expect([...result.current.selected]).toEqual(['u:1']);
    });
});

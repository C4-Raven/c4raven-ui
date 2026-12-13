import '../../../../test-utils/i18n';
import { describe, expect, it } from 'vitest';
import i18n from 'i18next';
import {
    allMembers,
    applyPartnerRoutes,
    clearIds,
    filterMembers,
    idsOfKeys,
    isOrphan,
    membersByPartner,
    membersOfPartner,
    mergeIds,
    mergeRoutes,
    normalizeUserRoutes,
    orphanRoutes,
    partnerRoutes,
    pruneSelection,
    removeFromRoutes,
    sameIds,
    sameRoutes,
    selectIds,
    toggleId,
    userKey,
    usersText,
} from './helpers';
import type { MemberKey, UserRoutes } from './types';

const A = 'CN=Alpha CA,O=Org/1=x';
const B = 'bravo-out';
const t = i18n.t.bind(i18n);

const routes: UserRoutes = {
    partners: [
        { id: A, name: 'Alpha', enabled: true, status: 'connected', kind: 'raven_hub' },
        { id: B, name: 'Bravo', enabled: false, status: null, kind: null },
    ],
    users: [
        { id: 3, username: 'charlie', active: true, partners: [A] },
        { id: 1, username: 'alice', active: true, partners: [A, B] },
        { id: 2, username: 'Bob', active: false, partners: [] },
        { id: 4, username: 'dave', active: true, partners: ['gone'] },
    ],
    orphans: ['gone', 'gone-empty'],
};

describe('normalizeUserRoutes', () => {
    it('keeps a well-formed body', () => {
        expect(normalizeUserRoutes(routes)).toEqual(routes);
    });

    it('drops malformed entries and fills defaults', () => {
        const out = normalizeUserRoutes({
            partners: [{ id: 'p' }, { name: 'no id' }, null],
            users: [{ id: 5, username: 'e', partners: ['p', 'p', 7] }, { id: '6', username: 'bad' }],
            orphans: ['x', 'x', 1],
        });
        expect(out).toEqual({
            partners: [{ id: 'p', name: 'p', enabled: true, status: null, kind: null }],
            users: [{ id: 5, username: 'e', active: true, partners: ['p'] }],
            orphans: ['x'],
        });
    });

    it('drops share and receive filters (routing plumbing, never shown)', () => {
        const share = { type: 'allowed', allowed: ['raven-route-abc'], disallowed: [] };
        const out = normalizeUserRoutes({ partners: [{ id: 'p', share, receive: share }], users: [] });
        expect(Object.keys(out.partners[0]).sort()).toEqual(['enabled', 'id', 'kind', 'name', 'status']);
    });

    it('ignores fields it does not know', () => {
        expect(Object.keys(normalizeUserRoutes({ users: [], extra: [1] })).sort()).toEqual(['orphans', 'partners', 'users']);
    });

    it('keeps the hub error of a GET', () => {
        expect(normalizeUserRoutes({ users: [], error: 'Hub down' }).error).toBe('Hub down');
        expect('error' in normalizeUserRoutes(routes)).toBe(false);
    });

    it('treats a non-object as empty', () => {
        expect(normalizeUserRoutes(null)).toEqual({ partners: [], users: [], orphans: [] });
        expect(normalizeUserRoutes('<html>')).toEqual({ partners: [], users: [], orphans: [] });
    });
});

describe('members', () => {
    it('keys name users, and idsOfKeys reads them back unique and ascending', () => {
        expect(userKey(1)).toBe('u:1');
        expect(idsOfKeys(['u:3', 'u:1', 'u:3'])).toEqual([1, 3]);
    });

    it('allMembers lists users by name', () => {
        expect(allMembers(routes).map((m) => m.key)).toEqual(['u:1', 'u:2', 'u:3', 'u:4']);
        expect(allMembers(routes)[1].name).toBe('Bob');
    });

    it('words a user count', () => {
        expect(usersText(3, t)).toBe('3 users');
        expect(usersText(1, t)).toBe('1 user');
        expect(usersText(0, t)).toBe('0 users');
    });

    it('filterMembers matches usernames, ignoring case and spaces', () => {
        const all = allMembers(routes);
        expect(filterMembers(all, '  B ').map((m) => m.key)).toEqual(['u:2']);
        expect(filterMembers(all, 'ALI').map((m) => m.key)).toEqual(['u:1']);
        expect(filterMembers(all, '')).toBe(all);
    });
});

describe('per-partner lists', () => {
    it('partnerRoutes is ascending', () => {
        expect(partnerRoutes(routes, A)).toEqual({ userIds: [1, 3] });
        expect(partnerRoutes(routes, B)).toEqual({ userIds: [1] });
        expect(partnerRoutes(routes, 'nope')).toEqual({ userIds: [] });
    });

    it('membersOfPartner lists users by name', () => {
        expect(membersOfPartner(routes, A).map((m) => m.name)).toEqual(['alice', 'charlie']);
    });

    it('membersByPartner lists every partner, empty ones included, and skips unknown ids', () => {
        const m = membersByPartner({ ...routes, users: routes.users.filter((u) => u.id !== 1) });
        expect([...m.keys()]).toEqual([A, B]);
        expect(m.get(A)!.map((x) => x.key)).toEqual(['u:3']);
        expect(m.get(B)).toEqual([]);
        expect(m.has('gone')).toBe(false);
    });
});

describe('orphanRoutes', () => {
    it('combines server orphans with unknown ids on users, each with its users', () => {
        const data = { ...routes, orphans: ['gone-empty'] };
        expect(orphanRoutes(data).map((o) => [o.id, o.members.map((m) => m.key)])).toEqual([
            ['gone', ['u:4']],
            ['gone-empty', []],
        ]);
    });

    it('reports none while the hub is unreadable', () => {
        const down = { ...routes, partners: [], orphans: [], error: 'Hub down' };
        expect(orphanRoutes(down)).toEqual([]);
        expect(isOrphan(down, A)).toBe(false);
        expect(isOrphan(routes, 'gone')).toBe(true);
        expect(isOrphan(routes, A)).toBe(false);
    });

    it('ignores a server orphan that is in fact a listed partner', () => {
        expect(orphanRoutes({ ...routes, users: [], orphans: [A] })).toEqual([]);
    });
});

describe('merge and remove', () => {
    it('mergeIds is a unique ascending union', () => {
        expect(mergeIds([3, 1], [2, 3, 1])).toEqual([1, 2, 3]);
        expect(mergeIds([], [])).toEqual([]);
    });

    it('mergeRoutes adds keys to the list', () => {
        expect(mergeRoutes({ userIds: [1] }, ['u:2', 'u:1'])).toEqual({ userIds: [1, 2] });
    });

    it('removeFromRoutes removes only that user', () => {
        const cur = { userIds: [1, 2] };
        expect(removeFromRoutes(cur, 'u:1')).toEqual({ userIds: [2] });
        expect(removeFromRoutes(cur, 'u:9')).toEqual(cur);
    });

    it('sameIds and sameRoutes ignore order and duplicates', () => {
        expect(sameIds([1, 2], [2, 1, 1])).toBe(true);
        expect(sameIds([1, 2], [1])).toBe(false);
        expect(sameRoutes({ userIds: [1, 2] }, { userIds: [2, 1] })).toBe(true);
        expect(sameRoutes({ userIds: [1] }, { userIds: [] })).toBe(false);
    });
});

describe('applyPartnerRoutes', () => {
    it('adds and removes the partner on the right users, leaving other partners alone', () => {
        const next = applyPartnerRoutes(routes, A, { userIds: [2, 3] });
        const by = Object.fromEntries(next.users.map((u) => [u.id, u.partners]));
        expect(by).toEqual({ 1: [B], 2: [A], 3: [A], 4: ['gone'] });
        expect(next.partners).toBe(routes.partners);
        expect(routes.users[1].partners).toEqual([A, B]); // not mutated
    });

    it('returns the same object when nothing changes', () => {
        expect(applyPartnerRoutes(routes, A, { userIds: [3, 1] })).toBe(routes);
    });

    it('can empty an orphaned partner', () => {
        const none = { userIds: [] };
        expect(partnerRoutes(applyPartnerRoutes(routes, 'gone', none), 'gone')).toEqual(none);
    });
});

describe('selection', () => {
    it('toggleId flips one id without mutating', () => {
        const s = new Set<MemberKey>(['u:1']);
        expect([...toggleId(s, 'u:2')]).toEqual(['u:1', 'u:2']);
        expect([...toggleId(s, 'u:1')]).toEqual([]);
        expect([...s]).toEqual(['u:1']);
    });

    it('selectIds ticks a filtered list on top of the selection', () => {
        expect([...selectIds(new Set([9]), [1, 2])].sort()).toEqual([1, 2, 9]);
    });

    it('clearIds unticks only the filtered list, or everything', () => {
        expect([...clearIds(new Set([1, 2, 9]), [1, 2])]).toEqual([9]);
        expect(clearIds(new Set([1, 2]))).toEqual(new Set());
    });

    it('pruneSelection drops users that are gone and keeps identity when nothing is', () => {
        const s = new Set<MemberKey>(['u:1', 'u:99', 'u:2']);
        expect([...pruneSelection(s, routes)]).toEqual(['u:1', 'u:2']);
        const kept = new Set<MemberKey>(['u:1', 'u:4']);
        expect(pruneSelection(kept, routes)).toBe(kept);
    });
});

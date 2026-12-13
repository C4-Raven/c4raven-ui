/** Pure logic for the Users routing tab (no React, no requests): unit-tested in helpers.test.ts. */
import type { TFunction } from 'i18next';
import type { Member, MemberKey, OrphanRoute, PartnerRoutes, RoutingPartner, RoutingUser, UserRoutes } from './types';

export const EMPTY_ROUTES: UserRoutes = { partners: [], users: [], orphans: [] };

const byName = (a: { name: string; id: number }, b: { name: string; id: number }) =>
    a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }) || a.id - b.id;

const uniqueStrings = (v: unknown): string[] =>
    (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string'))] : []);

/** Coerces a response body into UserRoutes, dropping anything malformed. */
export function normalizeUserRoutes(raw: unknown): UserRoutes {
    const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const partners: RoutingPartner[] = (Array.isArray(o.partners) ? o.partners : [])
        .filter((p): p is Record<string, unknown> => !!p && typeof p === 'object' && typeof (p as any).id === 'string')
        .map((p) => ({
            id: p.id as string,
            name: typeof p.name === 'string' && p.name ? p.name : (p.id as string),
            enabled: p.enabled !== false,
            status: typeof p.status === 'string' ? (p.status as RoutingPartner['status']) : null,
            kind: typeof p.kind === 'string' ? (p.kind as RoutingPartner['kind']) : null,
        }));
    const users: RoutingUser[] = (Array.isArray(o.users) ? o.users : [])
        .filter((u): u is Record<string, unknown> => !!u && typeof u === 'object' && Number.isInteger((u as any).id))
        .map((u) => ({
            id: u.id as number,
            username: typeof u.username === 'string' ? u.username : String(u.id),
            active: u.active !== false,
            partners: uniqueStrings(u.partners),
        }));
    const orphans = uniqueStrings(o.orphans);
    const out: UserRoutes = { partners, users, orphans };
    if (typeof o.error === 'string' && o.error) { out.error = o.error; }
    return out;
}

// ---- members: the users as list rows ----

export const userKey = (id: number): MemberKey => `u:${id}`;

/** The ascending, unique user ids of these keys. */
export function idsOfKeys(keys: Iterable<MemberKey>): number[] {
    return [...new Set([...keys].map((k) => Number(k.slice(2))))].sort((a, b) => a - b);
}

export const userMember = (u: RoutingUser): Member => ({ kind: 'user', key: userKey(u.id), id: u.id, name: u.username, partners: u.partners, user: u });

/** Every user, by username. */
export function allMembers(data: UserRoutes): Member[] {
    return data.users.map(userMember).sort(byName);
}

/**
 * "3 users", "1 user", "0 users". Lowercase, for the middle of a sentence
 * ("Added {{what}} to Alpha").
 */
export function usersText(count: number, t: TFunction): string {
    return count === 1 ? t('1 user') : t('{{count}} users', { count });
}

// ---- per-partner lists ----

/** Ids of the users routed to a partner, ascending. */
export function partnerRoutes(data: UserRoutes, partnerId: string): PartnerRoutes {
    return { userIds: data.users.filter((u) => u.partners.includes(partnerId)).map((u) => u.id).sort((a, b) => a - b) };
}

/** Users routed to a partner, by name. */
export function membersOfPartner(data: UserRoutes, partnerId: string): Member[] {
    return allMembers(data).filter((m) => m.partners.includes(partnerId));
}

/** partnerId -> routed users, for every listed partner (empty lists included). */
export function membersByPartner(data: UserRoutes): Map<string, Member[]> {
    const out = new Map<string, Member[]>(data.partners.map((p) => [p.id, []]));
    for (const m of allMembers(data)) {
        for (const pid of m.partners) { out.get(pid)?.push(m); }
    }
    return out;
}

/**
 * Routed partner ids the policy no longer has: the server's `orphans` plus any
 * id a user is routed to that isn't in `partners`. Each with its users.
 * None while the hub couldn't be read (`error` set).
 */
export function orphanRoutes(data: UserRoutes): OrphanRoute[] {
    // Hub unreadable: partners is empty, so nothing can be called orphaned.
    if (data.error) { return []; }
    const known = new Set(data.partners.map((p) => p.id));
    const ids = new Set(data.orphans.filter((id) => !known.has(id)));
    for (const u of data.users) {
        for (const pid of u.partners) { if (!known.has(pid)) { ids.add(pid); } }
    }
    return [...ids].sort().map((id) => ({ id, members: membersOfPartner(data, id) }));
}

/** The current list plus the added keys, unique and ascending. */
export function mergeRoutes(current: PartnerRoutes, add: Iterable<MemberKey>): PartnerRoutes {
    return { userIds: mergeIds(current.userIds, idsOfKeys(add)) };
}

/** The current list without this user. */
export function removeFromRoutes(current: PartnerRoutes, key: MemberKey): PartnerRoutes {
    const [id] = idsOfKeys([key]);
    return { userIds: current.userIds.filter((x) => x !== id) };
}

export function sameRoutes(a: PartnerRoutes, b: PartnerRoutes): boolean {
    return sameIds(a.userIds, b.userIds);
}

export const NO_ROUTES: PartnerRoutes = { userIds: [] };

/** A unique ascending union. */
export function mergeIds(current: Iterable<number>, add: Iterable<number>): number[] {
    return [...new Set([...current, ...add])].sort((a, b) => a - b);
}

export function sameIds(a: Iterable<number>, b: Iterable<number>): boolean {
    const sa = new Set(a);
    const sb = new Set(b);
    return sa.size === sb.size && [...sa].every((x) => sb.has(x));
}

/**
 * Sets one partner's routed users locally (the optimistic update): those listed
 * gain the partner, everyone else loses it. Other partners are untouched; the same
 * object comes back when nothing changed.
 */
export function applyPartnerRoutes(data: UserRoutes, partnerId: string, routes: PartnerRoutes): UserRoutes {
    const want = new Set(routes.userIds);
    let changed = false;
    const users = data.users.map((u) => {
        const has = u.partners.includes(partnerId);
        const should = want.has(u.id);
        if (has === should) { return u; }
        changed = true;
        return { ...u, partners: should ? [...u.partners, partnerId] : u.partners.filter((p) => p !== partnerId) };
    });
    return changed ? { ...data, users } : data;
}

/** Case-insensitive match on the username; a blank query keeps everyone. Order is kept. */
export function filterMembers(members: Member[], query: string): Member[] {
    const q = query.trim().toLocaleLowerCase();
    if (!q) { return members; }
    return members.filter((m) => m.user.username.toLocaleLowerCase().includes(q));
}

export function toggleId<T>(selected: ReadonlySet<T>, id: T): Set<T> {
    const next = new Set(selected);
    if (next.has(id)) { next.delete(id); } else { next.add(id); }
    return next;
}

/** Ticks every id in `ids` (e.g. the filtered list), keeping the rest of the selection. */
export function selectIds<T>(selected: ReadonlySet<T>, ids: Iterable<T>): Set<T> {
    return new Set([...selected, ...ids]);
}

/** Unticks every id in `ids` (the filtered list), or everything when `ids` is omitted. */
export function clearIds<T>(selected: ReadonlySet<T>, ids?: Iterable<T>): Set<T> {
    if (!ids) { return new Set(); }
    const drop = new Set(ids);
    return new Set([...selected].filter((id) => !drop.has(id)));
}

/** Drops ticked keys whose users are gone (after a reload). Returns the same Set when nothing changed. */
export function pruneSelection(selected: ReadonlySet<MemberKey>, data: UserRoutes): ReadonlySet<MemberKey> {
    const present = new Set<MemberKey>(data.users.map((u) => userKey(u.id)));
    const kept = [...selected].filter((k) => present.has(k));
    return kept.length === selected.size ? selected : new Set(kept);
}

/** True when the partner id is routed but has left the policy (never while the hub is unreadable). */
export function isOrphan(data: UserRoutes, partnerId: string): boolean {
    return !data.error && !data.partners.some((p) => p.id === partnerId);
}

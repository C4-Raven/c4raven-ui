/**
 * State for the Users routing tab: the routes, the ticked users, and the
 * per-partner PUTs (optimistic, rolled back on failure, errors as notifications).
 */
import { createElement, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { notifications } from '@mantine/notifications';
import { Dismiss20Regular } from '@fluentui/react-icons';
import { useTranslation } from 'react-i18next';
import { explainError } from '../helpers';
import { getUserRoutes, setPartnerRoutes } from './api';
import {
    applyPartnerRoutes,
    clearIds,
    isOrphan,
    membersByPartner,
    mergeRoutes,
    NO_ROUTES,
    orphanRoutes,
    partnerRoutes,
    pruneSelection,
    removeFromRoutes,
    sameRoutes,
    selectIds,
    toggleId,
    userKey,
} from './helpers';
import type { Member, MemberKey, OrphanRoute, PartnerRoutes, UserRoutes } from './types';

export interface UseUserRoutes {
    /** null until the first load succeeds. */
    data: UserRoutes | null;
    /** A load (first or reload) is running. */
    loading: boolean;
    /**
     * The last load's error text, cleared by the next successful load. Also set
     * when the GET succeeded but says the hub couldn't be read (data.error).
     */
    error: string | null;
    reload: () => Promise<void>;

    /** Ticked users ("u:<id>"). */
    selected: ReadonlySet<MemberKey>;
    toggle: (key: MemberKey) => void;
    setSelected: (keys: Iterable<MemberKey>) => void;
    /** Ticks these keys (pass the filtered list's keys), keeping other ticks. */
    selectAll: (keys: Iterable<MemberKey>) => void;
    /** Unticks these keys (the filtered list's), or everything with no argument. */
    clear: (keys?: Iterable<MemberKey>) => void;

    /** Adds the ticked users to the partner's current list and saves. Resolves true on success. */
    addSelectedTo: (partnerId: string) => Promise<boolean>;
    /**
     * Removes one user from the partner and saves. Resolves true on success.
     * On an orphaned partner this forgets the whole orphan (the server only accepts []).
     */
    removeMember: (partnerId: string, key: MemberKey) => Promise<boolean>;
    /** Forgets every route to a partner (PUT []). */
    forgetOrphan: (partnerId: string) => Promise<boolean>;
    /** Partner ids with a save in flight (a second save for the same partner is refused meanwhile). */
    pending: ReadonlySet<string>;

    /** Users routed to the partner, by name. */
    membersOf: (partnerId: string) => Member[];
    /** Routed partner ids that are no longer in the policy, with their users. */
    orphans: OrphanRoute[];
}

const NO_MEMBERS: Member[] = [];

export function useUserRoutes(): UseUserRoutes {
    const { t } = useTranslation();
    const tRef = useRef(t);
    tRef.current = t;

    const [data, setDataState] = useState<UserRoutes | null>(null);
    const dataRef = useRef<UserRoutes | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [selected, setSelectedState] = useState<ReadonlySet<MemberKey>>(() => new Set());
    const [pending, setPending] = useState<ReadonlySet<string>>(() => new Set());
    /** Saves in flight: partnerId -> the user ids being saved. Re-applied over any newer response. */
    const inFlight = useRef(new Map<string, PartnerRoutes>());
    /** Bumped by every load and successful save, so an older load's response is dropped. */
    const seq = useRef(0);
    /** A save started while another was in flight: their responses can land out of order. */
    const overlapped = useRef(false);

    const commit = useCallback((next: UserRoutes | null) => {
        dataRef.current = next;
        setDataState(next);
        if (next) { setSelectedState((s) => pruneSelection(s, next)); }
    }, []);

    /** A server response with the still-unsaved changes of other partners laid over it. */
    const withInFlight = (res: UserRoutes) => {
        let next = res;
        for (const [pid, routes] of inFlight.current) { next = applyPartnerRoutes(next, pid, routes); }
        return next;
    };

    const reload = useCallback(async () => {
        seq.current += 1;
        const mine = seq.current;
        setLoading(true);
        try {
            const res = await getUserRoutes();
            if (mine !== seq.current) { return; }
            commit(withInFlight(res));
            setError(res.error ?? null);
        } catch (err) {
            if (mine !== seq.current) { return; }
            const v = await explainError(err, dataRef.current?.partners ?? [], tRef.current, tRef.current('Failed to load user routing'));
            setError(v.message);
        } finally {
            if (mine === seq.current) { setLoading(false); }
        }
    }, [commit]);

    useEffect(() => {
        void reload();
    }, [reload]);

    const markPending = (pid: string, on: boolean) => {
        setPending((prev) => {
            const next = new Set(prev);
            if (on) { next.add(pid); } else { next.delete(pid); }
            return next;
        });
    };

    /** Saves one partner's list: optimistic, rolled back to its previous list on failure. */
    const save = useCallback(async (partnerId: string, routes: PartnerRoutes): Promise<boolean> => {
        const current = dataRef.current;
        if (!current || inFlight.current.has(partnerId)) { return false; }
        const before = partnerRoutes(current, partnerId);
        if (inFlight.current.size > 0) { overlapped.current = true; }
        inFlight.current.set(partnerId, routes);
        markPending(partnerId, true);
        commit(applyPartnerRoutes(current, partnerId, routes));
        try {
            const res = await setPartnerRoutes(partnerId, routes);
            inFlight.current.delete(partnerId);
            seq.current += 1; // a load that started before this save is now stale
            setLoading(false);
            commit(withInFlight(res));
            return true;
        } catch (err) {
            inFlight.current.delete(partnerId);
            if (dataRef.current) { commit(applyPartnerRoutes(dataRef.current, partnerId, before)); }
            const tt = tRef.current;
            const v = await explainError(err, dataRef.current?.partners ?? [], tt, tt('The hub rejected the change'));
            notifications.show({ color: 'red', icon: createElement(Dismiss20Regular), title: tt('Failed to update user routing'), message: v.message });
            return false;
        } finally {
            markPending(partnerId, false);
            // Overlapping saves can answer out of order, so an older body may have landed
            // last: once the last one settles, read the server's state again.
            if (inFlight.current.size === 0 && overlapped.current) {
                overlapped.current = false;
                void reload();
            }
        }
    }, [commit, reload]);

    const addSelectedTo = useCallback(async (partnerId: string) => {
        const current = dataRef.current;
        if (!current) { return false; }
        const present = new Set<MemberKey>(current.users.map((u) => userKey(u.id)));
        const adding = [...selected].filter((k) => present.has(k));
        if (!adding.length) { return false; }
        const before = partnerRoutes(current, partnerId);
        const next = mergeRoutes(before, adding);
        const ok = sameRoutes(before, next) || await save(partnerId, next);
        // Only the users just added are unticked: ticks made while saving stay.
        if (ok) { setSelectedState((s) => clearIds(s, adding)); }
        return ok;
    }, [selected, save]);

    const removeMember = useCallback(async (partnerId: string, key: MemberKey) => {
        const current = dataRef.current;
        if (!current) { return false; }
        const before = partnerRoutes(current, partnerId);
        const next = removeFromRoutes(before, key);
        if (sameRoutes(before, next)) { return true; }
        // The server refuses anything but [] for a partner that left the policy.
        return save(partnerId, isOrphan(current, partnerId) ? NO_ROUTES : next);
    }, [save]);

    const forgetOrphan = useCallback((partnerId: string) => save(partnerId, NO_ROUTES), [save]);

    const toggle = useCallback((key: MemberKey) => setSelectedState((s) => toggleId(s, key)), []);
    const setSelected = useCallback((keys: Iterable<MemberKey>) => setSelectedState(new Set(keys)), []);
    const selectAll = useCallback((keys: Iterable<MemberKey>) => setSelectedState((s) => selectIds(s, keys)), []);
    const clear = useCallback((keys?: Iterable<MemberKey>) => setSelectedState((s) => clearIds(s, keys)), []);

    const byPartner = useMemo(() => (data ? membersByPartner(data) : new Map<string, Member[]>()), [data]);
    const orphans = useMemo(() => (data ? orphanRoutes(data) : []), [data]);
    const membersOf = useCallback((partnerId: string) => {
        const listed = byPartner.get(partnerId);
        if (listed) { return listed; }
        return orphans.find((o) => o.id === partnerId)?.members ?? NO_MEMBERS;
    }, [byPartner, orphans]);

    return {
        data,
        loading,
        error,
        reload,
        selected,
        toggle,
        setSelected,
        selectAll,
        clear,
        addSelectedTo,
        removeMember,
        forgetOrphan,
        pending,
        membersOf,
        orphans,
    };
}

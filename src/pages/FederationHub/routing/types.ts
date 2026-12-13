/**
 * Shapes of the Users routing API (GET /api/fedhub/user_routes and
 * PUT /api/fedhub/user_routes/<partner_id>). Admins route chosen local users to
 * chosen partners; a user may be routed to several partners.
 */
import type { PartnerKind, PartnerStatus } from '../types';

/** A partner as the routing API lists it (id = the /api/fedhub/partners id). */
export interface RoutingPartner {
    id: string;
    name: string;
    enabled: boolean;
    status: PartnerStatus | null;
    kind: PartnerKind | null;
}

/** A local account (the federation service account and remote users are never listed). */
export interface RoutingUser {
    id: number;
    username: string;
    active: boolean;
    /** Partner ids this user is routed to. */
    partners: string[];
}

/** GET /api/fedhub/user_routes, and every successful PUT. */
export interface UserRoutes {
    partners: RoutingPartner[];
    users: RoutingUser[];
    /** Routed partner ids that are no longer in the active policy. */
    orphans: string[];
    /**
     * GET only: the hub couldn't be read. Users and their routes still come back,
     * but partners is empty and orphans is [] (so no route is shown as orphaned).
     */
    error?: string;
}

/**
 * PUT /api/fedhub/user_routes/<partner_id> body: replaces that partner's routed users.
 * An orphaned partner can only be emptied ([]): any other list gets 404 not_found.
 */
export interface SetPartnerRoutesInput {
    user_ids: number[];
}

/** One partner's routed user ids, ascending. */
export interface PartnerRoutes {
    userIds: number[];
}

/** Selection / list key of a user: "u:<user id>". */
export type MemberKey = `u:${number}`;

/** A row in the list or a server box: a routable user. */
export interface Member {
    kind: 'user';
    key: MemberKey;
    id: number;
    name: string;
    partners: string[];
    user: RoutingUser;
}

/** A partner id that users are routed to but which the policy no longer has. */
export interface OrphanRoute {
    id: string;
    members: Member[];
}

/** A saved user filter from the Users page (GET /api/users/filters), e.g. "7 SQN". */
export interface UserFilter {
    id: number;
    name: string;
    usernames: string[];
}

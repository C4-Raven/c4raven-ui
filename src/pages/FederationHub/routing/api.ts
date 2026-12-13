/** Users routing calls. Errors use the partner routes' body ({success, error, code}); see explainError. */
import axios from '../../../axios_config';
import { apiRoutes } from '../../../apiRoutes';
import { normalizeUserRoutes } from './helpers';
import type { PartnerRoutes, SetPartnerRoutesInput, UserFilter, UserRoutes } from './types';

/** Partner ids hold '/', '=' and ',' (CA uids): encoded like the partner routes do. */
const routesUrl = (partnerId: string) => `${apiRoutes.fedhubUserRoutes}/${encodeURIComponent(partnerId)}`;

export async function getUserRoutes(): Promise<UserRoutes> {
    const r = await axios.get(apiRoutes.fedhubUserRoutes);
    return normalizeUserRoutes(r.data);
}

/** Replaces the partner's routed users (the list is always sent in full); 200 with the full GET shape. */
export async function setPartnerRoutes(partnerId: string, routes: PartnerRoutes): Promise<UserRoutes> {
    const body: SetPartnerRoutesInput = { user_ids: routes.userIds };
    const r = await axios.put(routesUrl(partnerId), body);
    return normalizeUserRoutes(r.data);
}

/** The Users page's saved filters. Needs the Users area: callers treat a refusal as "none to offer". */
export async function getUserFilters(): Promise<UserFilter[]> {
    const r = await axios.get(apiRoutes.userFilters);
    if (!Array.isArray(r.data)) { return []; }
    return r.data
        .filter((f: unknown): f is UserFilter => !!f && typeof (f as UserFilter).id === 'number' && typeof (f as UserFilter).name === 'string')
        .map((f) => ({ id: f.id, name: f.name, usernames: Array.isArray(f.usernames) ? f.usernames.filter((u) => typeof u === 'string') : [] }))
        .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }));
}

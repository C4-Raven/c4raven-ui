import { differenceInCalendarDays, isValid, parseISO } from 'date-fns';

/** GET /api/tak/status (docs/tak-server-mode.md, "API additions"). */
export interface TakStatus {
    connected: boolean;
    url: string;
    version: string | null;
    node_id: string | null;
    error: string | null;
    feed: { connected: boolean; since: string | null; error: string | null };
    admin_cert_expires: string | null;
    auth: 'file' | 'ldap' | 'file+ldap' | null;
}

export interface TakInput {
    name: string;
    protocol: string;
    port: number | string;
    auth: string;
}

/** GET /api/tak/overview: the status plus a read-only CoreConfig summary. */
export interface TakOverview extends TakStatus {
    inputs: TakInput[];
    security: Record<string, unknown>;
    filtering: Record<string, unknown>;
}

/** GET /api/tak/federation, read-only. Row shapes are TAK's own. */
export interface TakFederation {
    federates: Record<string, unknown>[];
    outgoing: Record<string, unknown>[];
    ca_groups: Record<string, unknown>[];
}

const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
const obj = (v: unknown): Record<string, unknown> =>
    v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const rows = (v: unknown): Record<string, unknown>[] =>
    Array.isArray(v) ? v.map((r) => (r && typeof r === 'object' ? r : { value: r })) : [];

export function parseTakStatus(data: any): TakStatus {
    const feed = obj(data?.feed);
    const auth = data?.auth;
    return {
        connected: data?.connected === true,
        url: str(data?.url) ?? '',
        version: str(data?.version),
        node_id: str(data?.node_id),
        error: str(data?.error),
        feed: { connected: feed.connected === true, since: str(feed.since), error: str(feed.error) },
        admin_cert_expires: str(data?.admin_cert_expires),
        auth: auth === 'file' || auth === 'ldap' || auth === 'file+ldap' ? auth : null,
    };
}

export function parseTakOverview(data: any): TakOverview {
    return {
        ...parseTakStatus(data),
        inputs: Array.isArray(data?.inputs)
            ? data.inputs.map((i: any) => ({
                name: String(i?.name ?? ''),
                protocol: String(i?.protocol ?? ''),
                port: i?.port ?? '',
                auth: String(i?.auth ?? ''),
            }))
            : [],
        security: obj(data?.security),
        filtering: obj(data?.filtering),
    };
}

export function parseTakFederation(data: any): TakFederation {
    return {
        federates: rows(data?.federates),
        outgoing: rows(data?.outgoing),
        ca_groups: rows(data?.ca_groups),
    };
}

/** Days until the Raven admin certificate expires (negative once expired), or null if unknown. */
export function certDaysLeft(expires: string | null, now: Date = new Date()): number | null {
    if (!expires) { return null; }
    const d = parseISO(expires);
    return isValid(d) ? differenceInCalendarDays(d, now) : null;
}

/** Warn this many days before the admin certificate runs out. */
export const CERT_WARN_DAYS = 30;

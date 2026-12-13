/**
 * The Radio network map's optional Federation layer: each partner server becomes a
 * cluster box like a radio network's, holding the devices heard from that server
 * (topology.federated). Partner names and connection state come from Users routing
 * (GET /api/fedhub/user_routes). Our own users are never drawn here: the layer is
 * about who is on the other side. Pure, so it can be unit tested.
 */
import type { PartnerStatus } from '../../FederationHub/types';
import type { UserRoutes } from '../../FederationHub/routing/types';
import { PARTNER_CLUSTER_PREFIX, type ClusterId, type FederatedDevice } from '../types';
import type { LayoutDevice } from './radioMapLayout';

/**
 * Remote cards live in the same maps as local ones (views, rove, React keys); the
 * prefix keeps a partner's uid from ever colliding with one of ours.
 */
export const REMOTE_UID_PREFIX = 'remote:';

export interface PartnerCluster {
    id: ClusterId;
    /** As the hub names it; '' when the hub couldn't say where devices came from. */
    name: string;
    status: PartnerStatus | null;
    enabled: boolean;
    /** Listed in Users routing; false = state unknown (routing unreadable, or not a routed partner). */
    known: boolean;
}

/** A partner-side device, shaped for the layout (always a direct card). */
export interface RemoteDevice extends LayoutDevice {
    remote: FederatedDevice;
    /** Name of the server it is on ('' = unknown). */
    server: string;
}

export interface PartnerClusters {
    clusters: PartnerCluster[];
    devices: RemoteDevice[];
}

const COLLATOR = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const norm = (s: string | null | undefined) => (s ?? '').trim().toLowerCase();

export const partnerClusterId = (name: string | null | undefined): ClusterId => `${PARTNER_CLUSTER_PREFIX}${norm(name)}`;
export const isRemoteUid = (uid: string) => uid.startsWith(REMOTE_UID_PREFIX);

/**
 * One cluster per partner in Users routing (the hub's policy order), then one per
 * other server a device came from, by name so the order doesn't follow last heard.
 * `routes` null (loading, no access, or the hub unreadable) still gives clusters from
 * the devices' own server names, with state unknown. Devices whose uid is one of ours
 * (`localUids`) are dropped: a partner echoing our users back must not show them twice.
 */
export function partnerClusters(
    routes: UserRoutes | null,
    federated: readonly FederatedDevice[] | null | undefined,
    localUids: ReadonlySet<string>,
): PartnerClusters {
    const clusters: PartnerCluster[] = [];
    const names = new Map<ClusterId, string>();
    (routes?.partners ?? []).forEach((p) => {
        const id = partnerClusterId(p.name);
        if (names.has(id)) { return; }
        names.set(id, p.name);
        clusters.push({ id, name: p.name, status: p.status, enabled: p.enabled, known: true });
    });

    const devices: RemoteDevice[] = [];
    const uids = new Set<string>();
    (federated ?? []).forEach((f) => {
        if (localUids.has(f.uid) || uids.has(f.uid)) { return; }
        uids.add(f.uid);
        const cluster = partnerClusterId(f.from);
        if (!names.has(cluster)) { names.set(cluster, (f.from ?? '').trim()); }
        devices.push({
            uid: `${REMOTE_UID_PREFIX}${f.uid}`,
            callsign: f.callsign || f.user || f.uid,
            kind: 'phone',
            cluster,
            relayed_by: null,
            remote: f,
            server: names.get(cluster)!,
        });
    });
    const listed = new Set(clusters.map((c) => c.id));
    [...names].filter(([id]) => !listed.has(id))
        .sort(([, a], [, b]) => (a === '' ? 1 : 0) - (b === '' ? 1 : 0) || COLLATOR.compare(a, b))
        .forEach(([id, name]) => clusters.push({ id, name, status: null, enabled: true, known: false }));
    return { clusters, devices };
}

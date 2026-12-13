/**
 * Pure layout behind the Radio network map (RadioMap): one dashed cluster box per
 * radio network (plus "Radio port, no matching network", "Internet & cellular" and,
 * with the Federation layer on, one per partner server), two height-balanced stacks either side of this server, gateway families down the
 * left of each box and direct devices in a grid. Free of React so it can be unit
 * tested, and free of ages and health so the page can memoise it on structure: a
 * poll that only changes when devices were last heard never re-runs it.
 */
import type { XY } from '../../../components/federationMap';
import { CLUSTER_INTERNET, CLUSTER_UNMATCHED, PARTNER_CLUSTER_PREFIX, type ClusterId, type DeviceKind, type RadioDevice } from '../types';

/** Device card, the same size as the "Who Can See Whom" map's cards. */
export const CARD_W = 172;
export const CARD_H = 52;
/** "This Raven" card in the middle, the federation map's size. */
export const OWN_W = 188;
export const OWN_H = 58;
/** Gap between cards in the direct-device grid. */
export const GRID_GAP = 12;
/** Vertical gap between relayed cards in a gateway family. */
export const FAMILY_GAP = 8;
/** Gap between two gateway families. */
export const FAMILY_SPACING = 22;
/** Cluster header height (cards start below it). */
export const HEADER_H = 50;
/** Inner padding of a cluster box. */
export const PAD = 14;
/** Horizontal room between a gateway and its relayed cards (for the curves). */
export const FAN = 56;
/** A family shows this many relayed devices, then "+N more relayed". */
export const RELAYED_SHOWN = 6;
/** Height of the "+N more relayed" button. */
export const MORE_H = 26;
/** Clusters with more devices than this start collapsed. */
export const AUTO_COLLAPSE = 12;
/** Gap between clusters in a stack. */
export const STACK_GAP = 36;
/** Gap between the server card and each stack. */
export const STACK_OFFSET_X = 170;
/** An open cluster shows at most this many cards, then "+N more" (a side panel lists everyone). */
export const CARD_CAP = 24;
/** Below this zoom device cards turn into health dots; above COMPACT_EXIT_ZOOM they come back (the gap stops flicker when fit lands near the line). */
export const COMPACT_ZOOM = 0.55;
export const COMPACT_EXIT_ZOOM = 0.65;
/** More partner servers than this share one "Federated servers" box. */
export const PARTNER_MERGE_OVER = 4;
/** Id of that box: not partner-prefixed, so no partner name can collide with it. */
export const FEDERATED_CLUSTER = 'federated';
/** Collapsed summary: the health chip row, the kind line, each "needs attention" row and the Show button. */
export const SUMMARY_CHIPS_H = 24;
export const SUMMARY_KIND_H = 18;
export const ATTENTION_ROWS = 3;
export const ATTENTION_ROW_H = 26;
export const ATTENTION_GAP = 4;
const SUMMARY_BUTTON_H = 34;
/** One partner server row in the "Federated servers" box. */
export const SERVER_ROW_H = 32;
export const SERVER_ROW_GAP = 4;
const MIN_W = 380;
const MIN_W_COMPACT = 260;
const MIN_W_UNMATCHED = 470;
const EMPTY_H = HEADER_H + 46;

/** Card footprint and spacing: full cards, or the dots drawn when zoomed out. */
export interface CardDims {
    w: number;
    h: number;
    gridGap: number;
    familyGap: number;
    familySpacing: number;
    fan: number;
    /** Width of the "+N more" buttons. */
    moreW: number;
}
const FULL_DIMS: CardDims = { w: CARD_W, h: CARD_H, gridGap: GRID_GAP, familyGap: FAMILY_GAP, familySpacing: FAMILY_SPACING, fan: FAN, moreW: CARD_W };
const COMPACT_DIMS: CardDims = { w: 18, h: 18, gridGap: 6, familyGap: 5, familySpacing: 12, fan: 24, moreW: 120 };
export const cardDims = (compact: boolean | undefined): CardDims => (compact ? COMPACT_DIMS : FULL_DIMS);

/** Collapsed box height: structural only (member count), never health, so a poll can't move it. */
export function collapsedHeight(memberCount: number, compact: boolean | undefined): number {
    if (compact) { return HEADER_H + SUMMARY_CHIPS_H + PAD; }
    const rows = Math.min(ATTENTION_ROWS, memberCount);
    return HEADER_H + SUMMARY_CHIPS_H + SUMMARY_KIND_H + rows * (ATTENTION_ROW_H + ATTENTION_GAP) + SUMMARY_BUTTON_H + PAD;
}

/** The fields the layout reads: nothing that changes when a device is merely heard again. */
export type LayoutDevice = Pick<RadioDevice, 'uid' | 'callsign' | 'kind' | 'cluster' | 'relayed_by'>;

const COLLATOR = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/**
 * Devices in a stable order: by callsign (VIPER-9 before VIPER-10), then uid. The
 * topology arrives sorted by last heard, which changes every poll; laying out in
 * that order would shuffle cards and re-run the layout each time.
 */
export function stableOrder<D extends LayoutDevice>(devices: readonly D[]): D[] {
    return [...devices].sort((a, b) => COLLATOR.compare(a.callsign, b.callsign) || (a.uid < b.uid ? -1 : a.uid > b.uid ? 1 : 0));
}

export interface LayoutOptions {
    /** Every radio network's cluster id, in display order (a box each, even when empty). */
    networkClusterIds: ClusterId[];
    /** Partner server clusters (Federation layer), in display order, a box each; after the rest. */
    partnerClusterIds?: ClusterId[];
    /** Clusters the user collapsed (true) or opened (false); unset = automatic (over AUTO_COLLAPSE). */
    collapsed?: Record<ClusterId, boolean>;
    /** Gateways whose every relayed device the user asked to see. */
    expandedFamilies?: ReadonlySet<string>;
    /** Devices matching the current search: their cluster and family open regardless, past the card cap too. */
    searchHits?: ReadonlySet<string> | null;
    /** Zoomed out: cards are dots and boxes shrink to match. */
    compact?: boolean;
    /** With partners merged into one box, the one the user opened as its own cluster. */
    expandedPartner?: ClusterId | null;
}

export type ClusterKind = 'network' | 'unmatched' | 'internet' | 'partner' | 'federated';

/** One focusable thing inside a cluster, in arrow-key order. */
export type NavItem =
    | { type: 'card'; id: string; uid: string; x: number; y: number; role: 'gateway' | 'relayed' | 'direct' }
    | { type: 'more'; id: string; gatewayUid: string; x: number; y: number; hidden: number }
    /** "+N more" past CARD_CAP: opens the cluster's member panel. */
    | { type: 'overflow'; id: string; x: number; y: number; hidden: number }
    /** A partner server's row in the "Federated servers" box. */
    | { type: 'server'; id: string; partnerId: ClusterId; x: number; y: number; w: number };

/** Gateway -> relayed curve, in cluster coordinates. */
export interface RelayLink {
    key: string;
    gatewayUid: string;
    uid: string;
    from: XY;
    to: XY;
}

export interface ClusterLayout {
    id: ClusterId;
    kind: ClusterKind;
    /** The radio network's id, or null for the catch-all and partner clusters. */
    networkId: number | null;
    /** Uids of every member, in arrow-key order of the cards when open. */
    members: string[];
    /** Member count per kind (the collapsed summary). */
    kindCounts: Record<DeviceKind, number>;
    x: number;
    y: number;
    w: number;
    h: number;
    /** -1 = left of the server, 1 = right. */
    side: -1 | 1;
    /** Shown as a summary (closed by the user or automatically, and no search hit inside). */
    collapsed: boolean;
    /** Would be collapsed, but a search hit opened it. */
    openedBySearch: boolean;
    /** Cards, "+N more" buttons (and server rows), in arrow-key order; empty when collapsed. */
    items: NavItem[];
    /** Members with no card because of CARD_CAP (reachable through the "+N more" panel). */
    capped: number;
    /** "Federated servers" box: partners drawn as their own cluster next to it. */
    openPartners?: ClusterId[];
    links: RelayLink[];
}

export interface MapLayout {
    clusters: ClusterLayout[];
    own: { x: number; y: number; w: number; h: number };
    /** Every box plus the server card. */
    bounds: { minX: number; minY: number; maxX: number; maxY: number };
    /** Laid out with dots instead of cards. */
    compact: boolean;
}

const NO_FAMILIES: ReadonlySet<string> = new Set();

function emptyKindCounts(): Record<DeviceKind, number> {
    return { radio: 0, gateway: 0, relayed: 0, phone: 0 };
}

/** A partner server's cluster (Federation layer). */
export const isPartnerCluster = (id: ClusterId) => id.startsWith(PARTNER_CLUSTER_PREFIX);

/** Whether a cluster starts collapsed when the user hasn't chosen. */
export function autoCollapsed(memberCount: number): boolean {
    return memberCount > AUTO_COLLAPSE;
}

/**
 * Cluster ids in display order: every radio network, then any cluster a device names
 * that isn't a known network (the two lists are polled separately and can briefly
 * disagree), then "unmatched" and "internet" when they have members, then every
 * partner server (and any partner cluster a device names that the list missed).
 */
export function clusterOrder(devices: LayoutDevice[], networkClusterIds: ClusterId[], partnerClusterIds: ClusterId[] = []): ClusterId[] {
    const known = new Set([...networkClusterIds, ...partnerClusterIds]);
    const extra: ClusterId[] = [];
    const extraPartners: ClusterId[] = [];
    let unmatched = false;
    let internet = false;
    devices.forEach((d) => {
        if (d.cluster === CLUSTER_UNMATCHED) { unmatched = true; } else if (d.cluster === CLUSTER_INTERNET) { internet = true; } else if (!known.has(d.cluster)) {
            known.add(d.cluster);
            (isPartnerCluster(d.cluster) ? extraPartners : extra).push(d.cluster);
        }
    });
    return [
        ...networkClusterIds,
        ...extra,
        ...(unmatched ? [CLUSTER_UNMATCHED] : []),
        ...(internet ? [CLUSTER_INTERNET] : []),
        ...partnerClusterIds,
        ...extraPartners,
    ];
}


function clusterKind(id: ClusterId): ClusterKind {
    if (id === CLUSTER_UNMATCHED) { return 'unmatched'; }
    if (id === CLUSTER_INTERNET) { return 'internet'; }
    if (isPartnerCluster(id)) { return 'partner'; }
    if (id === FEDERATED_CLUSTER) { return 'federated'; }
    return 'network';
}

function networkIdOf(id: ClusterId): number | null {
    if (id === CLUSTER_UNMATCHED || id === CLUSTER_INTERNET || id === FEDERATED_CLUSTER || isPartnerCluster(id)) { return null; }
    const n = Number(id);
    return Number.isFinite(n) ? n : null;
}

/**
 * Inside one cluster: gateway families down the left, direct devices in a grid to their
 * right, at most CARD_CAP cards (a search hit is always drawn, past the cap too, so the
 * search can frame it). The cap walks the stable order, never health: a poll can't
 * change which cards are shown.
 */
function layoutClusterContents(
    cl: ClusterLayout,
    members: LayoutDevice[],
    expandedFamilies: ReadonlySet<string>,
    searchHits: ReadonlySet<string> | null,
    dims: CardDims,
    compact: boolean,
): void {
    const { w: cw, h: ch } = dims;
    const hit = (uid: string) => !!searchHits && searchHits.has(uid);
    const byUid = new Map(members.map((d) => [d.uid, d]));
    // A relayed device hangs under its gateway when that gateway is in the same box;
    // otherwise (gateway not listed, or in another cluster for a moment) it joins the grid.
    const relaysOf = new Map<string, LayoutDevice[]>();
    members.forEach((d) => {
        if (d.relayed_by && d.relayed_by !== d.uid && byUid.has(d.relayed_by)) {
            const list = relaysOf.get(d.relayed_by) ?? [];
            list.push(d);
            relaysOf.set(d.relayed_by, list);
        }
    });
    const isChild = (d: LayoutDevice) => !!d.relayed_by && d.relayed_by !== d.uid && byUid.has(d.relayed_by);
    const gateways = members.filter((d) => !isChild(d) && (d.kind === 'gateway' || relaysOf.has(d.uid)));
    const gatewaySet = new Set(gateways.map((g) => g.uid));
    // A child of a child (should not happen) would be lost: only first-level children are drawn.
    const direct = members.filter((d) => !gatewaySet.has(d.uid) && !(isChild(d) && gatewaySet.has(d.relayed_by!)));

    let budget = CARD_CAP;
    let familyHidden = 0;
    const placed = new Set<string>();
    const memberOrder: string[] = [];
    let y = HEADER_H;
    let famW = 0;
    gateways.forEach((g) => {
        const rel = relaysOf.get(g.uid) ?? [];
        const relHit = rel.some((r) => hit(r.uid));
        // Over the cap, a whole family waits in the panel unless search reaches into it.
        if (budget <= 0 && !hit(g.uid) && !relHit) { return; }
        budget -= 1;
        // A family is one block: it costs the cap what it shows closed (the gateway and up
        // to RELAYED_SHOWN relayed cards), opened or not, so opening a family never pushes
        // other cards into "+N more". An opened family is drawn whole, even past the cap.
        const closedShown = Math.min(RELAYED_SHOWN, rel.length, Math.max(0, budget));
        let shown = expandedFamilies.has(g.uid) ? rel : rel.slice(0, closedShown);
        if (relHit && !expandedFamilies.has(g.uid)) {
            // Search opens the family but still keeps to the cap, plus every hit.
            shown = rel.filter((r, i) => i < Math.max(0, budget) || hit(r.uid));
            budget -= shown.length;
        } else {
            budget -= closedShown;
        }
        const hidden = rel.length - shown.length;
        familyHidden += hidden;
        const stackH = shown.length > 0 ? shown.length * (ch + dims.familyGap) - dims.familyGap : ch;
        const colH = stackH + (hidden > 0 ? MORE_H + dims.familyGap : 0);
        // The gateway sits level with the middle of the relayed cards it fans out to.
        const gy = y + (stackH - ch) / 2;
        cl.items.push({ type: 'card', id: g.uid, uid: g.uid, x: PAD, y: gy, role: 'gateway' });
        memberOrder.push(g.uid);
        placed.add(g.uid);
        shown.forEach((r, i) => {
            const ry = y + i * (ch + dims.familyGap);
            cl.items.push({ type: 'card', id: r.uid, uid: r.uid, x: PAD + cw + dims.fan, y: ry, role: 'relayed' });
            placed.add(r.uid);
            cl.links.push({
                key: `${g.uid}\u0000${r.uid}`,
                gatewayUid: g.uid,
                uid: r.uid,
                from: { x: PAD + cw, y: gy + ch / 2 },
                to: { x: PAD + cw + dims.fan, y: ry + ch / 2 },
            });
        });
        rel.forEach((r) => memberOrder.push(r.uid));
        if (hidden > 0) {
            cl.items.push({ type: 'more', id: `more:${g.uid}`, gatewayUid: g.uid, x: PAD + cw + dims.fan, y: y + stackH + dims.familyGap, hidden });
        }
        y += colH + dims.familySpacing;
        famW = PAD + Math.max(cw + dims.fan + Math.max(cw, hidden > 0 ? dims.moreW : 0), famW - PAD);
    });
    const placedFamilies = cl.items.some((it) => it.type === 'card' && it.role === 'gateway');
    const famH = placedFamilies ? y - dims.familySpacing - HEADER_H : 0;
    const shownDirect = direct.filter((d) => {
        if (hit(d.uid)) { budget -= 1; return true; }
        if (budget <= 0) { return false; }
        budget -= 1;
        return true;
    });
    let x = placedFamilies ? famW + (compact ? 16 : 32) : PAD;
    let contentH = famH;
    if (shownDirect.length > 0) {
        const maxCols = compact ? (placedFamilies ? 6 : 10) : (placedFamilies ? 2 : 3);
        const cols = Math.min(maxCols, Math.max(1, Math.ceil(Math.sqrt(shownDirect.length * (compact ? 2 : 0.6)))));
        shownDirect.forEach((d, i) => {
            cl.items.push({
                type: 'card',
                id: d.uid,
                uid: d.uid,
                x: x + (i % cols) * (cw + dims.gridGap),
                y: HEADER_H + Math.floor(i / cols) * (ch + dims.gridGap),
                role: 'direct',
            });
            placed.add(d.uid);
            memberOrder.push(d.uid);
        });
        x += cols * (cw + dims.gridGap) - dims.gridGap + PAD;
        contentH = Math.max(contentH, Math.ceil(shownDirect.length / cols) * (ch + dims.gridGap) - dims.gridGap);
    } else {
        x = famW + PAD;
    }
    // Everyone stays a member (health counts, the panel), the capped ones after the cards.
    const ordered = new Set(memberOrder);
    members.forEach((d) => { if (!ordered.has(d.uid)) { memberOrder.push(d.uid); } });
    cl.members = memberOrder;
    cl.capped = members.length - placed.size - familyHidden;
    if (cl.capped > 0) {
        cl.items.push({ type: 'overflow', id: `overflow:${cl.id}`, x: PAD, y: HEADER_H + contentH + dims.gridGap + 4, hidden: cl.capped });
        contentH += dims.gridGap + 4 + MORE_H;
        x = Math.max(x, PAD + CARD_W + PAD);
    }
    const minW = cl.kind === 'unmatched' ? MIN_W_UNMATCHED : (compact ? MIN_W_COMPACT : MIN_W);
    cl.w = Math.max(minW, x);
    cl.h = HEADER_H + contentH + PAD;
}

/** "Federated servers": one row per partner server, a click opens it as its own cluster. */
function layoutServerRows(cl: ClusterLayout, partnerIds: ClusterId[]): void {
    const w = MIN_W - 2 * PAD;
    partnerIds.forEach((id, i) => {
        cl.items.push({ type: 'server', id: `server:${id}`, partnerId: id, x: PAD, y: HEADER_H + i * (SERVER_ROW_H + SERVER_ROW_GAP), w });
    });
    cl.w = MIN_W;
    cl.h = HEADER_H + Math.max(1, partnerIds.length) * (SERVER_ROW_H + SERVER_ROW_GAP) - SERVER_ROW_GAP + PAD;
}

/** Lay out every cluster and stack them either side of the server card at (0, 0). */
export function layoutMap(input: LayoutDevice[], options: LayoutOptions): MapLayout {
    const devices = stableOrder(input);
    const { networkClusterIds, partnerClusterIds = [], collapsed = {}, expandedFamilies = NO_FAMILIES, searchHits = null, expandedPartner = null } = options;
    const compact = !!options.compact;
    const dims = cardDims(compact);
    const byCluster = new Map<ClusterId, LayoutDevice[]>();
    devices.forEach((d) => {
        const list = byCluster.get(d.cluster) ?? [];
        list.push(d);
        byCluster.set(d.cluster, list);
    });
    let order = clusterOrder(devices, networkClusterIds, partnerClusterIds);
    // Many partners: one "Federated servers" box instead, plus the one the user opened
    // and any holding a search hit (so the search can reach and frame its cards).
    const partnerIds = order.filter(isPartnerCluster);
    const merged = partnerIds.length > PARTNER_MERGE_OVER;
    const openPartners = merged
        ? partnerIds.filter((id) => id === expandedPartner || (!!searchHits && (byCluster.get(id) ?? []).some((d) => searchHits.has(d.uid))))
        : [];
    if (merged) {
        order = [...order.filter((id) => !isPartnerCluster(id)), FEDERATED_CLUSTER, ...openPartners];
        byCluster.set(FEDERATED_CLUSTER, partnerIds.filter((id) => !openPartners.includes(id)).flatMap((id) => byCluster.get(id) ?? []));
    }
    const clusters: ClusterLayout[] = order.map((id) => {
        const members = byCluster.get(id) ?? [];
        const kind = clusterKind(id);
        const kindCounts = emptyKindCounts();
        members.forEach((d) => { kindCounts[d.kind] = (kindCounts[d.kind] ?? 0) + 1; });
        const wantsCollapsed = collapsed[id] ?? autoCollapsed(members.length);
        const hit = !!searchHits && members.some((d) => searchHits.has(d.uid));
        const cl: ClusterLayout = {
            id,
            kind,
            networkId: kind === 'network' ? networkIdOf(id) : null,
            members: members.map((d) => d.uid),
            kindCounts,
            x: 0,
            y: 0,
            w: kind === 'unmatched' ? MIN_W_UNMATCHED : (compact ? MIN_W_COMPACT : MIN_W),
            h: EMPTY_H,
            side: 1,
            collapsed: members.length > 0 && wantsCollapsed && !hit,
            openedBySearch: members.length > 0 && wantsCollapsed && hit,
            items: [],
            links: [],
            capped: 0,
        };
        if (kind === 'federated') {
            // Rows, not cards: never collapsed, whatever the member count.
            cl.collapsed = false;
            cl.openedBySearch = false;
            cl.openPartners = openPartners;
            layoutServerRows(cl, partnerIds);
            return cl;
        }
        if (members.length === 0) { return cl; }
        if (cl.collapsed) {
            cl.h = collapsedHeight(members.length, compact);
            return cl;
        }
        layoutClusterContents(cl, members, expandedFamilies, searchHits, dims, compact);
        return cl;
    });

    // Two stacks either side of the server, balanced by height (tallest placed first);
    // partner servers count like radio networks, "Internet & cellular" leans right.
    // Each stack then keeps the display order.
    const left: ClusterLayout[] = [];
    const right: ClusterLayout[] = [];
    let lh = 0;
    let rh = 0;
    const opened = new Set(openPartners);
    [...clusters].filter((c) => !opened.has(c.id)).sort((a, b) => b.h - a.h).forEach((c) => {
        // (A softer lean than before: collapsed summaries are taller now, and a hard lean unbalanced the stacks.)
        const goLeft = c.kind === 'internet' ? rh > lh + 120 : lh <= rh;
        if (goLeft) { left.push(c); lh += c.h + STACK_GAP; } else { right.push(c); rh += c.h + STACK_GAP; }
    });
    // An opened partner sits just under the "Federated servers" box it came from.
    if (opened.size > 0) {
        const home = left.some((c) => c.kind === 'federated') ? left : right;
        clusters.filter((c) => opened.has(c.id)).forEach((c) => home.push(c));
    }
    const rank = new Map(clusters.map((c, i) => [c.id, i]));
    const byRank = (a: ClusterLayout, b: ClusterLayout) => (rank.get(a.id)! - rank.get(b.id)!);
    ([[left.sort(byRank), -1], [right.sort(byRank), 1]] as const).forEach(([stack, side]) => {
        const total = stack.reduce((s, c) => s + c.h, 0) + Math.max(0, stack.length - 1) * STACK_GAP;
        let y = -total / 2;
        stack.forEach((c) => {
            c.side = side;
            c.x = side < 0 ? -OWN_W / 2 - STACK_OFFSET_X - c.w : OWN_W / 2 + STACK_OFFSET_X;
            c.y = Math.round(y);
            y += c.h + STACK_GAP;
        });
    });

    const own = { x: -OWN_W / 2, y: -OWN_H / 2, w: OWN_W, h: OWN_H };
    const bounds = { minX: own.x, minY: own.y, maxX: own.x + OWN_W, maxY: own.y + OWN_H };
    clusters.forEach((c) => {
        bounds.minX = Math.min(bounds.minX, c.x);
        bounds.minY = Math.min(bounds.minY, c.y);
        bounds.maxX = Math.max(bounds.maxX, c.x + c.w);
        bounds.maxY = Math.max(bounds.maxY, c.y + c.h);
    });
    return { clusters, own, bounds, compact };
}

/** Line from the server card to a cluster's inner edge, its midpoint chip spot and both ends. */
export function trunkPath(cluster: Pick<ClusterLayout, 'x' | 'y' | 'w' | 'h' | 'side'>, own: MapLayout['own']): { d: string; chip: XY; start: XY; end: XY } {
    const ax = cluster.side < 0 ? cluster.x + cluster.w : cluster.x;
    const ay = cluster.y + Math.min(cluster.h / 2, 80);
    const sx = cluster.side < 0 ? own.x : own.x + own.w;
    // Leave the server near its middle, spread a little by where the cluster sits.
    const sy = Math.max(own.y + 10, Math.min(own.y + own.h - 10, ay * 0.08));
    const mx = (sx + ax) / 2;
    const r = (n: number) => Math.round(n * 10) / 10;
    return {
        d: `M${r(sx)},${r(sy)} C${r(mx)},${r(sy)} ${r(mx)},${r(ay)} ${r(ax)},${r(ay)}`,
        chip: { x: mx, y: (sy + ay) / 2 },
        start: { x: sx, y: sy },
        end: { x: ax, y: ay },
    };
}

/** Gateway -> relayed curve in board coordinates (the link is in cluster coordinates). */
export function relayPath(link: RelayLink, origin: XY): string {
    const a = { x: origin.x + link.from.x, y: origin.y + link.from.y };
    const b = { x: origin.x + link.to.x, y: origin.y + link.to.y };
    const r = (n: number) => Math.round(n * 10) / 10;
    return `M${r(a.x)},${r(a.y)} C${r(a.x + 30)},${r(a.y)} ${r(b.x - 30)},${r(b.y)} ${r(b.x)},${r(b.y)}`;
}

/**
 * Everything the layout depends on, as one string: membership, kinds, who relays whom,
 * collapse and expansion choices and search hits. Ages and health are left out on
 * purpose, and so is the order devices arrive in, so the page's 10 s poll doesn't re-run the layout unless something moved.
 */
export function structureKey(devices: LayoutDevice[], options: LayoutOptions): string {
    const parts: string[] = [options.networkClusterIds.join(','), (options.partnerClusterIds ?? []).join(',')];
    // Sorted, so the key doesn't depend on the order the server listed devices in.
    parts.push(devices.map((d) => `${d.uid}\u0001${d.callsign}\u0001${d.kind}\u0001${d.cluster}\u0001${d.relayed_by ?? ''}`).sort().join('\u0003'));
    const collapsed = options.collapsed ?? {};
    parts.push(Object.keys(collapsed).sort().map((k) => `${k}=${collapsed[k] ? 1 : 0}`).join(','));
    parts.push(Array.from(options.expandedFamilies ?? []).sort().join(','));
    parts.push(options.searchHits ? Array.from(options.searchHits).sort().join(',') : '-');
    parts.push(options.compact ? 'c' : '-', options.expandedPartner ?? '-');
    return parts.join('\u0002');
}

/** Board positions (card top-left) of the given devices' cards, for framing search matches. */
export function cardPositions(layout: MapLayout, uids: ReadonlySet<string>): XY[] {
    const out: XY[] = [];
    layout.clusters.forEach((c) => {
        c.items.forEach((it) => {
            if (it.type === 'card' && uids.has(it.uid)) { out.push({ x: c.x + it.x, y: c.y + it.y }); }
        });
    });
    return out;
}


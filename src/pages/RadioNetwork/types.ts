/**
 * Shapes of the /api/radio endpoints (server: raven/blueprints/raven_api/radio_api.py) and the
 * pure health helpers shared by the Radio network page and its map (./map).
 *
 * Read-only admins get `ip: null`, `cidr: null` and every `can.*` false; the page never asks
 * them for anything the server would refuse.
 */

/** How recently a device was heard: under 1 min, 1 to 10 min, over 10 min (fixed thresholds). */
export type Health = 'live' | 'stale' | 'lost';

/**
 * - `radio`: plain TCP (8088) or UDP device that relays nobody and is not relayed
 * - `gateway`: a connection that carries other devices (`relays` non-empty)
 * - `relayed`: reaches the server over a gateway's connection (`relayed_by` set)
 * - `phone`: connected with a certificate (TLS 8089)
 */
export type DeviceKind = 'radio' | 'gateway' | 'relayed' | 'phone';

export const DEVICE_KINDS: DeviceKind[] = ['radio', 'gateway', 'relayed', 'phone'];

export type Transport = 'tls' | 'tcp' | 'udp';

export type RadioType = 'mpu5' | 'silvus' | 'trellisware' | 'harris' | 'other';

export const RADIO_TYPES: RadioType[] = ['mpu5', 'silvus', 'trellisware', 'harris', 'other'];

/** Cluster of a device not in any radio network but on the plain radio port (tcp/udp). */
export const CLUSTER_UNMATCHED = 'unmatched';
/** Cluster of a certificate (TLS) device outside every radio network. */
export const CLUSTER_INTERNET = 'internet';
/**
 * Map-only clusters for federation partners (the Federation layer): "fed:" plus the
 * partner's lower-cased name. Never sent by the server; no radio network id looks like it.
 */
export const PARTNER_CLUSTER_PREFIX = 'fed:';

/** A radio network's id as a string, one of the two catch-all clusters, or a partner's (map only). */
export type ClusterId = string;

export interface DeviceCounts {
    total: number;
    live: number;
    stale: number;
    lost: number;
}

export interface RadioNetwork {
    id: number;
    name: string;
    /** Normalised, e.g. "10.20.0.0/16" or "10.20.1.5/32"; null for read-only admins. */
    cidr: string | null;
    /** True for a /32 or /128. */
    single_address: boolean;
    radio_type: RadioType | null;
    devices: DeviceCounts;
}

export interface NetworksResponse {
    networks: RadioNetwork[];
    can_edit: boolean;
}

export interface NetworkInput {
    name: string;
    cidr: string;
    radio_type: RadioType | null;
}

export type NetworkWarningCode = 'overlap' | 'very_large' | 'public_range';

export interface NetworkRef {
    id: number;
    name: string;
    cidr: string | null;
}

export interface NetworkWarning {
    code: NetworkWarningCode | string;
    message: string;
    other?: NetworkRef;
}

export interface MovedCounts {
    devices: number;
    relayed: number;
}

/** POST /networks (201) and PUT /networks/<id> (200). */
export interface NetworkSaveResponse {
    network: RadioNetwork;
    warnings: NetworkWarning[];
    moved: MovedCounts;
}

/** DELETE /networks/<id>. */
export interface NetworkDeleteResponse {
    moved: MovedCounts;
}

export interface PreviewOverlap extends NetworkRef {
    /** Which range devices in both go to: the narrower one. */
    winner: 'this' | 'other';
}

/** Error body of every /api/radio failure, and the preview's `error`. */
export interface ApiError {
    error: string;
    message?: string;
    /** invalid_cidr with host bits set: the range with them cleared. */
    suggestion?: string;
    /** rate_limited: seconds until the next ping is allowed. */
    retry_after_s?: number;
}

/** POST /networks/preview: always 200 for a parseable body; problems are in `error`. */
export interface NetworkPreview {
    cidr: string | null;
    moves_in: number;
    moves_in_relayed: number;
    overlaps: PreviewOverlap[];
    warnings: NetworkWarning[];
    error: ApiError | null;
}

export interface Thresholds {
    stale_s: number;
    lost_s: number;
}

export const DEFAULT_THRESHOLDS: Thresholds = { stale_s: 60, lost_s: 600 };

export interface ServerPorts {
    tls_port: number;
    tcp_port: number;
}

export interface DevicePosition {
    lat: number;
    lon: number;
    hae: number | null;
    at: string | null;
}

export interface PartnerRef {
    id: number | string;
    name: string;
}

export interface DeviceCan {
    tak_ping: boolean;
    icmp_ping: boolean;
    disconnect: boolean;
}

export interface RadioDevice {
    uid: string;
    callsign: string;
    kind: DeviceKind;
    platform: string | null;
    /** Username of the account the device signed in with. */
    user: string | null;
    transport: Transport | null;
    cluster: ClusterId;
    network_id: number | null;
    /** The gateway's uid. */
    relayed_by: string | null;
    relays: string[];
    /** Admin only; kept after disconnect so a lost radio can still be pinged. */
    ip: string | null;
    last_heard: string | null;
    connected_since: string | null;
    reconnects_1h: number;
    msg_rate_per_min: number | null;
    battery: number | null;
    position: DevicePosition | null;
    partners: PartnerRef[];
    can: DeviceCan;
}

export interface TopologySummary {
    online_by_kind: Record<DeviceKind, number>;
    stale: number;
    lost: number;
    networks: number;
}

/** GET /topology, polled every 10 s. */
export interface Topology {
    generated_at: string;
    thresholds: Thresholds;
    server: ServerPorts;
    icmp_available: boolean;
    summary: TopologySummary;
    devices: RadioDevice[];
    /** More than 1000 devices: only the most recently heard are listed. */
    truncated?: boolean;
    /**
     * Devices learnt from federation partners (heard in the last 24 h, newest first);
     * [] or missing for viewers without Federation Hub and older servers.
     */
    federated?: FederatedDevice[];
}

/** A device on a partner server, as federation brought it here. */
export interface FederatedDevice {
    uid: string;
    callsign: string | null;
    /** The partner's user name for it, when the partner sent one. */
    user: string | null;
    /** The partner it came from, by name; null when the hub can't say. */
    from: string | null;
    from_id: string | null;
    last_heard: string | null;
    health: Health;
}

export type PingMethod = 'tak' | 'icmp';

/** TAK: pong / traffic (no reply, but it sent data) / none. ICMP: reply / no_reply. */
export type PingOutcome = 'pong' | 'traffic' | 'none' | 'reply' | 'no_reply';

export interface PingResult {
    method: PingMethod;
    outcome: PingOutcome;
    ok: boolean;
    rtt_ms: number | null;
    sent: number;
    lost: number;
    at: string;
    /** Callsign of the gateway whose connection carried the TAK ping. */
    measured_via: string | null;
    target_ip?: string | null;
}

export interface JobResult extends Partial<PingResult> {
    uid: string;
    callsign: string;
}

/** GET /jobs/<id>; also the body of DELETE /jobs/<id>. */
export interface PingJob {
    job_id: string;
    network_id: number;
    total: number;
    done: number;
    current: { uid: string; callsign: string } | null;
    results: JobResult[];
    skipped: number;
    finished: boolean;
    cancelled: boolean;
}

export interface DisconnectResponse {
    dropped: string[];
}

// ---------------------------------------------------------------------------
// Health helpers (pure)
// ---------------------------------------------------------------------------

/** Seconds since `iso` at `now` (ms epoch), never negative; null when unknown or unparseable. */
export function ageSeconds(iso: string | null | undefined, now: number): number | null {
    if (!iso) { return null; }
    const at = Date.parse(iso);
    if (Number.isNaN(at)) { return null; }
    return Math.max(0, Math.floor((now - at) / 1000));
}

/** Live under `stale_s`, stale up to `lost_s`, lost beyond (or never heard). */
export function healthOfAge(age: number | null, thresholds: Thresholds = DEFAULT_THRESHOLDS): Health {
    if (age === null) { return 'lost'; }
    if (age < thresholds.stale_s) { return 'live'; }
    if (age <= thresholds.lost_s) { return 'stale'; }
    return 'lost';
}

/** A device's health at `now` (ms epoch). */
export function healthOf(
    device: Pick<RadioDevice, 'last_heard'>,
    now: number,
    thresholds: Thresholds = DEFAULT_THRESHOLDS,
): Health {
    return healthOfAge(ageSeconds(device.last_heard, now), thresholds);
}

export function healthCounts(
    devices: Pick<RadioDevice, 'last_heard'>[],
    now: number,
    thresholds: Thresholds = DEFAULT_THRESHOLDS,
): Record<Health, number> {
    const counts: Record<Health, number> = { live: 0, stale: 0, lost: 0 };
    devices.forEach((d) => { counts[healthOf(d, now, thresholds)] += 1; });
    return counts;
}

/** Three or more reconnects in the last hour. */
export const FLAPPING_RECONNECTS = 3;
export const isFlapping = (d: Pick<RadioDevice, 'reconnects_1h'>) => d.reconnects_1h >= FLAPPING_RECONNECTS;

/** Under 20 % battery. */
export const LOW_BATTERY = 20;
export const isLowBattery = (d: Pick<RadioDevice, 'battery'>) => d.battery !== null && d.battery < LOW_BATTERY;

/** "21 s", "3 min", "2 h", "4 d": a compact age, rounded down. */
export function formatAge(seconds: number): string {
    if (seconds < 60) { return `${Math.max(0, Math.floor(seconds))} s`; }
    if (seconds < 3600) { return `${Math.floor(seconds / 60)} min`; }
    if (seconds < 86400) { return `${Math.floor(seconds / 3600)} h`; }
    return `${Math.floor(seconds / 86400)} d`;
}

/** The cluster id for a radio network. */
export const networkClusterId = (id: number): ClusterId => String(id);

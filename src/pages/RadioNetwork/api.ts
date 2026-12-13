/**
 * Calls to /api/radio (server: raven/blueprints/raven_api/radio_api.py). Every failure is
 * `{"error": "<code>", "message": "<plain English>", ...}`; see `radioErrorText`.
 */
import type { TFunction } from 'i18next';
import axios from '../../axios_config';
import type {
    ApiError,
    DisconnectResponse,
    NetworkDeleteResponse,
    NetworkInput,
    NetworkPreview,
    NetworkSaveResponse,
    NetworksResponse,
    PingJob,
    PingMethod,
    PingResult,
    Topology,
} from './types';

const BASE = '/api/radio';
const seg = (value: string | number) => encodeURIComponent(String(value));

export const radioRoutes = {
    networks: `${BASE}/networks`,
    network: (id: number) => `${BASE}/networks/${seg(id)}`,
    preview: `${BASE}/networks/preview`,
    pingAll: (id: number) => `${BASE}/networks/${seg(id)}/ping_all`,
    topology: `${BASE}/topology`,
    ping: (uid: string) => `${BASE}/devices/${seg(uid)}/ping`,
    disconnect: (uid: string) => `${BASE}/devices/${seg(uid)}/disconnect`,
    job: (id: string) => `${BASE}/jobs/${seg(id)}`,
} as const;

export const fetchTopology = () => axios.get<Topology>(radioRoutes.topology).then((r) => r.data);
export const fetchNetworks = () => axios.get<NetworksResponse>(radioRoutes.networks).then((r) => r.data);

export const createNetwork = (input: NetworkInput) =>
    axios.post<NetworkSaveResponse>(radioRoutes.networks, input).then((r) => r.data);
export const updateNetwork = (id: number, input: NetworkInput) =>
    axios.put<NetworkSaveResponse>(radioRoutes.network(id), input).then((r) => r.data);
export const deleteNetwork = (id: number) =>
    axios.delete<NetworkDeleteResponse>(radioRoutes.network(id)).then((r) => r.data);
export const previewNetwork = (cidr: string, id: number | null) =>
    axios.post<NetworkPreview>(radioRoutes.preview, id === null ? { cidr } : { cidr, id }).then((r) => r.data);

export const pingDevice = (uid: string, method: PingMethod) =>
    axios.post<PingResult>(radioRoutes.ping(uid), { method }).then((r) => r.data);
export const disconnectDevice = (uid: string) =>
    axios.post<DisconnectResponse>(radioRoutes.disconnect(uid)).then((r) => r.data);

export const startPingAll = (networkId: number) =>
    axios.post<{ job_id: string }>(radioRoutes.pingAll(networkId), { method: 'tak' }).then((r) => r.data);
export const fetchJob = (jobId: string) => axios.get<PingJob>(radioRoutes.job(jobId)).then((r) => r.data);
export const cancelJob = (jobId: string) => axios.delete<PingJob>(radioRoutes.job(jobId)).then((r) => r.data);

/** Every error code /api/radio answers with (build contract). */
export const RADIO_ERROR_CODES = [
    'invalid_request',
    'invalid_name',
    'duplicate_name',
    'invalid_cidr',
    'range_too_large',
    'duplicate_range',
    'not_found',
    'no_ip',
    'icmp_unavailable',
    'rate_limited',
    'offline',
    'not_available',
    'busy',
] as const;

export type RadioErrorCode = (typeof RADIO_ERROR_CODES)[number];

/** The HTTP status and JSON error body of a failed call (body null for network failures). */
export function apiErrorOf(err: unknown): { status: number | null; body: ApiError | null } {
    const response = (err as { response?: { status?: number; data?: unknown } } | null)?.response;
    const data = response?.data;
    const body = data && typeof data === 'object' && typeof (data as ApiError).error === 'string'
        ? (data as ApiError)
        : null;
    return { status: response?.status ?? null, body };
}

/** Plain-English fallback for each code, when the server sent no message. */
export function radioErrorFallback(code: string, t: TFunction): string | null {
    switch (code as RadioErrorCode) {
        case 'invalid_request': return t('The server could not read that request.');
        case 'invalid_name': return t('Give the network a name of up to 64 characters.');
        case 'duplicate_name': return t('Another network already has that name.');
        case 'invalid_cidr': return t('Enter an address range like 10.20.0.0/16, or one address like 10.20.1.5.');
        case 'range_too_large': return t('That range is too large. Use the range your radios hand out.');
        case 'duplicate_range': return t('That range is already listed.');
        case 'not_found': return t('It no longer exists. Someone may have removed it.');
        case 'no_ip': return t('Raven has no address for this device, so it can’t be pinged.');
        case 'icmp_unavailable': return t('This server isn’t allowed to send ICMP pings. Use TAK ping instead.');
        case 'rate_limited': return t('Too many pings. Wait a few seconds and try again.');
        case 'offline': return t('The device isn’t connected right now.');
        case 'not_available': return t('The radio network page isn’t available on this server.');
        case 'busy': return t('A ping-all is already running for this network.');
        default: return null;
    }
}

/** What to tell the admin about a failed call: the server's message, then our own words. */
export function radioErrorText(err: unknown, t: TFunction): string {
    const { status, body } = apiErrorOf(err);
    if (body?.message) { return body.message; }
    const known = body ? radioErrorFallback(body.error, t) : null;
    if (known) { return known; }
    if (status === null) { return t('Couldn’t reach the server. Check your connection and try again.'); }
    if (status === 403) { return t('Only a full administrator can do that.'); }
    return t('Something went wrong on the server (error {{status}}).', { status });
}

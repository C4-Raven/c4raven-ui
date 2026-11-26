import { useEffect, useState } from 'react';
import axios from './axios_config';
import { apiRoutes } from './apiRoutes';

/** What a TAK Server lets Raven do for it (docs/tak-server-mode.md, "API additions"). */
export const TAK_CAPABILITIES = [
  'users.create',
  'users.delete',
  'users.password',
  'users.groups',
  'groups.edit',
  'certs.create',
  'certs.revoke',
  'certs.download',
  'eud.disconnect',
  'missions.edit',
  'datapackages.delete',
  'profiles.edit',
  'video.edit',
  'federation.view',
  'policy.view',
] as const;

export type TakCapability = (typeof TAK_CAPABILITIES)[number];

/** Raven running on top of a TAK.gov TAK Server. */
export interface TakInfo {
  /** TAK Server accounts may sign in to the web UI. */
  login: boolean;
  capabilities: TakCapability[];
  version: string | null;
}

/** The optional parts of the web UI this server has turned on (GET /api/features). */
export interface Features {
  map: boolean;
  /** The admin-only Meshtastic page (RAVEN_ENABLE_MESHTASTIC); off unless the server says on. */
  meshtastic: boolean;
  /** TAK Server mode: users, certs, groups and policy belong to TAK. Off unless said on. */
  takServer: boolean;
  /** Set only in TAK Server mode. */
  tak: TakInfo | null;
}

function parseTak(data: any): TakInfo {
  const capabilities = Array.isArray(data?.capabilities)
    ? data.capabilities.filter((c: unknown): c is TakCapability =>
        (TAK_CAPABILITIES as readonly unknown[]).includes(c))
    : [];
  return {
    login: data?.login === true,
    capabilities,
    version: typeof data?.version === 'string' && data.version ? data.version : null,
  };
}

/**
 * Read the server's (or the cache's) answer: the map is on unless said off, Meshtastic and
 * TAK Server mode off unless said on.
 */
function parse(data: any): Features {
  const takServer = data?.takServer === true;
  return {
    map: data?.map !== false,
    meshtastic: data?.meshtastic === true,
    takServer,
    tak: takServer ? parseTak(data?.tak) : null,
  };
}

const STORAGE_KEY = 'features';

/** What a server without /api/features (or without the newer keys) means. */
const LEGACY: Features = { map: true, meshtastic: false, takServer: false, tak: null };

function cached(): Features | null {
  try {
    const value = JSON.parse(String(localStorage.getItem(STORAGE_KEY)));
    // A value cached before the meshtastic or takServer keys existed reads as off
    return value && typeof value.map === 'boolean' ? parse(value) : null;
  } catch {
    return null;
  }
}

let request: Promise<Features | null> | null = null;

/** Fetched once per page load; a failed request is retried by the next caller. */
export function loadFeatures(): Promise<Features | null> {
  if (!request) {
    request = axios
      .get(apiRoutes.serverFeatures)
      .then((response) => {
        // A server from before the Meshtastic switch has no meshtastic key: off
        const features = parse(response.data);
        localStorage.setItem(STORAGE_KEY, JSON.stringify(features));
        return features;
      })
      .catch((error) => {
        // A server from before RAVEN_MAP_ENABLE has no /api/features: it always had the map
        if (error?.response?.status === 404) {
          return { ...LEGACY };
        }
        request = null;
        return null;
      });
  }
  return request;
}

/** For tests: forget the fetched value. */
export function resetFeatures() {
  request = null;
}

/**
 * The server's features: the last known value straight away (null before the first fetch),
 * then the fresh one. A page that must not start before it knows (the map) waits for non-null.
 */
export function useFeatures(): Features | null {
  const [features, setFeatures] = useState<Features | null>(cached);
  useEffect(() => {
    let active = true;
    loadFeatures().then((fresh) => {
      if (active && fresh) {
        setFeatures(fresh);
      }
    });
    return () => {
      active = false;
    };
  }, []);
  return features;
}

/** Whether a control may be shown: always outside TAK mode, in TAK mode only when TAK allows it. */
export function takAllows(features: Features | null, capability: TakCapability): boolean {
  if (!features?.takServer) {
    return true;
  }
  return !!features.tak?.capabilities.includes(capability);
}

/** True outside TAK Server mode; in TAK Server mode only when the server lists the capability. */
export function useTakCapability(capability: TakCapability): boolean {
  return takAllows(useFeatures(), capability);
}

/** TAK Server mode at a glance, plus a capability check bound to the current features. */
export function useTakMode() {
  const features = useFeatures();
  return {
    takServer: features?.takServer === true,
    tak: features?.tak ?? null,
    can: (capability: TakCapability) => takAllows(features, capability),
  };
}

/**
 * The Radio network map's optional federation layer: an on/off switch remembered in
 * this browser (off by default, the map can get crowded) and, while on, Users routing
 * polled every 30 s for each partner server's name and connection state. Nothing is
 * requested while off.
 */
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { getUserRoutes } from '../FederationHub/routing/api';
import type { UserRoutes } from '../FederationHub/routing/types';

export const FEDERATION_LAYER_KEY = 'raven.radioMap.federation';
const POLL_MS = 30_000;

function readSaved(): boolean {
    try { return localStorage.getItem(FEDERATION_LAYER_KEY) === '1'; } catch { return false; }
}

export interface FederationLayer {
    on: boolean;
    setOn: (on: boolean) => void;
    /** undefined while off; null while on but not (yet) loaded. */
    routes: UserRoutes | null | undefined;
    error: string | null;
}

export function useFederationLayer(): FederationLayer {
    const { t } = useTranslation();
    const [on, setOnState] = useState(readSaved);
    const [routes, setRoutes] = useState<UserRoutes | null>(null);
    const [error, setError] = useState<string | null>(null);

    const setOn = useCallback((v: boolean) => {
        setOnState(v);
        try { localStorage.setItem(FEDERATION_LAYER_KEY, v ? '1' : '0'); } catch { /* private mode */ }
    }, []);

    useEffect(() => {
        if (!on) { return undefined; }
        let live = true;
        const load = () => {
            getUserRoutes()
                .then((r) => {
                    if (!live) { return; }
                    setRoutes(r);
                    setError(r.error ? t('Federation Hub could not be read: {{error}}', { error: r.error }) : null);
                })
                .catch((e: { response?: { status?: number } }) => {
                    if (!live) { return; }
                    const status = e?.response?.status;
                    setError(status === 401 || status === 403
                        ? t('Your account can’t see Federation Hub.')
                        : t('Couldn’t load the federated servers.'));
                });
        };
        load();
        const id = window.setInterval(load, POLL_MS);
        return () => { live = false; window.clearInterval(id); };
    }, [on, t]);

    return { on, setOn, routes: on ? routes : undefined, error: on ? error : null };
}

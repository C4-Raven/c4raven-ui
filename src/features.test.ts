import { beforeEach, describe, expect, it, vi } from 'vitest';

const get = vi.fn();
vi.mock('./axios_config', () => ({ default: { get: (...args: unknown[]) => get(...args) } }));

import { renderHook } from '@testing-library/react';
import {
    type Features, loadFeatures, resetFeatures, takAllows, TAK_CAPABILITIES, type TakCapability, useFeatures,
} from './features';

const notFound = () => Promise.reject(Object.assign(new Error('404'), { response: { status: 404 } }));

const OFF = { takServer: false, tak: null };

describe('loadFeatures', () => {
    beforeEach(() => {
        localStorage.clear();
        resetFeatures();
        get.mockReset();
    });

    it('reads both switches from the server', async () => {
        get.mockResolvedValue({ status: 200, data: { map: false, meshtastic: true } });
        expect(await loadFeatures()).toEqual({ map: false, meshtastic: true, ...OFF });
        expect(JSON.parse(String(localStorage.getItem('features')))).toEqual({ map: false, meshtastic: true, ...OFF });
    });

    it('treats a server without the meshtastic key as Meshtastic off', async () => {
        get.mockResolvedValue({ status: 200, data: { map: true } });
        expect(await loadFeatures()).toEqual({ map: true, meshtastic: false, ...OFF });
    });

    it('keeps the map and leaves Meshtastic off on a server without /api/features', async () => {
        get.mockImplementation(notFound);
        expect(await loadFeatures()).toEqual({ map: true, meshtastic: false, ...OFF });
    });

    it('asks only once per page load', async () => {
        get.mockResolvedValue({ status: 200, data: { map: true, meshtastic: false } });
        await loadFeatures();
        await loadFeatures();
        expect(get).toHaveBeenCalledTimes(1);
    });

    it('asks again after a failed request', async () => {
        get.mockRejectedValueOnce(new Error('network'));
        expect(await loadFeatures()).toBeNull();
        get.mockResolvedValue({ status: 200, data: { map: true, meshtastic: true } });
        expect(await loadFeatures()).toEqual({ map: true, meshtastic: true, ...OFF });
    });

    it('reads TAK Server mode with its login switch, version and known capabilities', async () => {
        get.mockResolvedValue({
            status: 200,
            data: {
                map: true,
                meshtastic: false,
                takServer: true,
                tak: { login: true, capabilities: ['certs.revoke', 'not.a.capability', 7], version: '5.8-RELEASE-69' },
            },
        });
        expect(await loadFeatures()).toEqual({
            map: true,
            meshtastic: false,
            takServer: true,
            tak: { login: true, capabilities: ['certs.revoke'], version: '5.8-RELEASE-69' },
        });
    });

    it('treats a missing or broken tak block as no capabilities', async () => {
        get.mockResolvedValue({ status: 200, data: { map: true, takServer: true, tak: 'nope' } });
        expect(await loadFeatures()).toEqual({
            map: true,
            meshtastic: false,
            takServer: true,
            tak: { login: false, capabilities: [], version: null },
        });
    });

    it('ignores a tak block when TAK Server mode is off', async () => {
        get.mockResolvedValue({ status: 200, data: { map: true, takServer: false, tak: { login: true } } });
        expect(await loadFeatures()).toEqual({ map: true, meshtastic: false, ...OFF });
    });

    it('reads a value cached before the takServer key existed as TAK Server mode off', () => {
        localStorage.setItem('features', JSON.stringify({ map: true, meshtastic: true }));
        get.mockReturnValue(new Promise(() => {}));
        const { result } = renderHook(() => useFeatures());
        expect(result.current).toEqual({ map: true, meshtastic: true, ...OFF });
    });
});

describe('takAllows', () => {
    const raven: Features = { map: true, meshtastic: false, takServer: false, tak: null };
    const tak = (capabilities: TakCapability[]): Features => ({
        map: true,
        meshtastic: false,
        takServer: true,
        tak: { login: false, capabilities, version: null },
    });

    it('allows everything outside TAK Server mode, and before features have loaded', () => {
        for (const capability of TAK_CAPABILITIES) {
            expect(takAllows(raven, capability)).toBe(true);
            expect(takAllows(null, capability)).toBe(true);
        }
    });

    it('in TAK Server mode allows only the capabilities the server lists', () => {
        const features = tak(['certs.revoke', 'missions.edit']);
        expect(takAllows(features, 'certs.revoke')).toBe(true);
        expect(takAllows(features, 'missions.edit')).toBe(true);
        expect(takAllows(features, 'users.create')).toBe(false);
        expect(takAllows(features, 'profiles.edit')).toBe(false);
        expect(takAllows(features, 'policy.view')).toBe(false);
    });

    it('in TAK Server mode with no capabilities hides every gated control', () => {
        const features = tak([]);
        for (const capability of TAK_CAPABILITIES) {
            expect(takAllows(features, capability)).toBe(false);
        }
    });

    it('treats TAK Server mode without a tak block as no capabilities', () => {
        expect(takAllows({ ...raven, takServer: true, tak: null }, 'users.delete')).toBe(false);
    });

    it('knows every capability in the contract', () => {
        expect([...TAK_CAPABILITIES].sort()).toEqual([
            'certs.create', 'certs.download', 'certs.revoke', 'datapackages.delete', 'eud.disconnect',
            'federation.view', 'groups.edit', 'missions.edit', 'policy.view', 'profiles.edit',
            'users.create', 'users.delete', 'users.groups', 'users.password', 'video.edit',
        ]);
    });
});

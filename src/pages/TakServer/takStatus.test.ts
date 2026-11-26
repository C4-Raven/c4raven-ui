import { describe, expect, it } from 'vitest';
import { certDaysLeft, parseTakFederation, parseTakOverview, parseTakStatus } from './takStatus';

describe('parseTakStatus', () => {
    it('reads the contract shape', () => {
        expect(parseTakStatus({
            connected: true,
            url: 'https://127.0.0.1:8443',
            version: '5.8-RELEASE-69',
            node_id: 'abc',
            error: null,
            feed: { connected: true, since: '2026-11-26T10:00:00Z', error: null },
            admin_cert_expires: '2027-11-26T00:00:00Z',
            auth: 'file+ldap',
        })).toEqual({
            connected: true,
            url: 'https://127.0.0.1:8443',
            version: '5.8-RELEASE-69',
            node_id: 'abc',
            error: null,
            feed: { connected: true, since: '2026-11-26T10:00:00Z', error: null },
            admin_cert_expires: '2027-11-26T00:00:00Z',
            auth: 'file+ldap',
        });
    });

    it('reads anything missing or odd as not connected and unknown', () => {
        expect(parseTakStatus(null)).toEqual({
            connected: false,
            url: '',
            version: null,
            node_id: null,
            error: null,
            feed: { connected: false, since: null, error: null },
            admin_cert_expires: null,
            auth: null,
        });
        expect(parseTakStatus({ connected: 'yes', auth: 'kerberos' }).connected).toBe(false);
        expect(parseTakStatus({ auth: 'kerberos' }).auth).toBeNull();
    });
});

describe('parseTakOverview', () => {
    it('adds the inputs and the read-only CoreConfig sections', () => {
        const overview = parseTakOverview({
            connected: true,
            inputs: [{ name: 'stdssl', protocol: 'tls', port: 8089, auth: 'x509' }, {}],
            security: { tls: 'TLSv1.2' },
            filtering: [],
        });
        expect(overview.connected).toBe(true);
        expect(overview.inputs).toEqual([
            { name: 'stdssl', protocol: 'tls', port: 8089, auth: 'x509' },
            { name: '', protocol: '', port: '', auth: '' },
        ]);
        expect(overview.security).toEqual({ tls: 'TLSv1.2' });
        expect(overview.filtering).toEqual({});
    });
});

describe('parseTakFederation', () => {
    it('keeps TAK rows and wraps plain values', () => {
        expect(parseTakFederation({ federates: [{ name: 'a' }, 'b'], outgoing: null })).toEqual({
            federates: [{ name: 'a' }, { value: 'b' }],
            outgoing: [],
            ca_groups: [],
        });
    });
});

describe('certDaysLeft', () => {
    const now = new Date('2026-11-26T12:00:00Z');

    it('counts calendar days, negative once expired', () => {
        expect(certDaysLeft('2026-12-06T12:00:00Z', now)).toBe(10);
        expect(certDaysLeft('2026-11-20T12:00:00Z', now)).toBe(-6);
    });

    it('is null when unknown or unreadable', () => {
        expect(certDaysLeft(null, now)).toBeNull();
        expect(certDaysLeft('not a date', now)).toBeNull();
    });
});

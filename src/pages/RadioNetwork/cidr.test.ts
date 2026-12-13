import { describe, expect, it } from 'vitest';
import { checkName, checkRange, formatV6, isPrivateRange, overlaps, parseRange, parseV4, parseV6 } from './cidr';
import type { RadioNetwork } from './types';

const net = (id: number, name: string, cidr: string | null): RadioNetwork => ({
    id,
    name,
    cidr,
    single_address: !!cidr && (cidr.endsWith('/32') || cidr.endsWith('/128')),
    radio_type: null,
    devices: { total: 0, live: 0, stale: 0, lost: 0 },
});

const range = (text: string) => {
    const r = parseRange(text);
    if (!('range' in r)) { throw new Error(`not a range: ${text}`); }
    return r.range;
};

describe('parseV4 / parseV6', () => {
    it('reads dotted quads strictly', () => {
        expect(parseV4('10.20.1.5')).toBe(0x0a140105n);
        expect(parseV4('255.255.255.255')).toBe(0xffffffffn);
        for (const bad of ['10.20.1', '10.20.1.256', '10.020.1.5', '1.2.3.4.5', 'a.b.c.d', '']) {
            expect(parseV4(bad), bad).toBeNull();
        }
    });

    it('expands :: and trailing IPv4', () => {
        expect(parseV6('::')).toBe(0n);
        expect(parseV6('::1')).toBe(1n);
        expect(parseV6('fd00::')).toBe(0xfd00n << 112n);
        expect(parseV6('::ffff:10.0.0.1')).toBe((0xffffn << 32n) | 0x0a000001n);
        expect(parseV6('2001:db8:0:0:0:0:0:1')).toBe(parseV6('2001:db8::1'));
        for (const bad of ['1::2::3', 'fe80::1%eth0', '12345::', '1:2:3:4:5:6:7:8:9', 'g::1', '1:2:3:4:5:6:7']) {
            expect(parseV6(bad), bad).toBeNull();
        }
    });

    it('writes IPv6 like Python ipaddress (RFC 5952)', () => {
        expect(formatV6(parseV6('2001:0DB8:0000:0000:0000:0000:0000:0001') as bigint)).toBe('2001:db8::1');
        expect(formatV6(0n)).toBe('::');
        // A single zero group is not shortened; the first of two equal runs is
        expect(formatV6(parseV6('2001:db8:0:1:1:1:1:1') as bigint)).toBe('2001:db8:0:1:1:1:1:1');
        expect(formatV6(parseV6('1:0:0:2:0:0:3:4') as bigint)).toBe('1::2:0:0:3:4');
    });
});

describe('parseRange', () => {
    it('normalises a bare IPv4 address to /32 and IPv6 to /128', () => {
        expect(range('  10.20.1.5 ')).toMatchObject({ cidr: '10.20.1.5/32', bare: true, single: true, family: 4 });
        expect(range('FD00::1')).toMatchObject({ cidr: 'fd00::1/128', bare: true, single: true, family: 6 });
        expect(range('10.20.1.5/32')).toMatchObject({ bare: false, single: true });
    });

    it('accepts proper ranges', () => {
        expect(range('10.20.0.0/16').cidr).toBe('10.20.0.0/16');
        expect(range('fd00:0:0:0::/64').cidr).toBe('fd00::/64');
        expect(range('0.0.0.0/0').prefix).toBe(0);
    });

    it('flags host bits with the fixed range', () => {
        expect(parseRange('10.20.4.0/20')).toEqual({ error: { code: 'host_bits', typed: '10.20.4.0/20', suggestion: '10.20.0.0/20' } });
        expect(parseRange('fd00::1/64')).toEqual({ error: { code: 'host_bits', typed: 'fd00::1/64', suggestion: 'fd00::/64' } });
    });

    it('rejects junk, empty text and bad prefixes', () => {
        expect(parseRange('')).toEqual({ error: { code: 'empty' } });
        expect(parseRange('radio')).toEqual({ error: { code: 'invalid' } });
        expect(parseRange('10.20.0.0/33')).toEqual({ error: { code: 'bad_prefix', max: 32 } });
        expect(parseRange('10.20.0.0/')).toEqual({ error: { code: 'bad_prefix', max: 32 } });
        expect(parseRange('fd00::/129')).toEqual({ error: { code: 'bad_prefix', max: 128 } });
    });
});

describe('overlaps and private ranges', () => {
    it('sees nesting, not neighbours or other families', () => {
        expect(overlaps(range('10.20.0.0/16'), range('10.20.1.5'))).toBe(true);
        expect(overlaps(range('10.20.0.0/16'), range('10.21.0.0/16'))).toBe(false);
        expect(overlaps(range('10.0.0.0/8'), range('fd00::/8'))).toBe(false);
    });

    it('knows the private, CGNAT and link-local blocks', () => {
        for (const p of ['10.1.0.0/16', '172.16.40.0/22', '192.168.163.0/24', '100.64.1.0/24', 'fd00::/64', 'fe80::/64']) {
            expect(isPrivateRange(range(p)), p).toBe(true);
        }
        for (const p of ['8.8.8.0/24', '172.32.0.0/16', '2001:db8::/32', '0.0.0.0/0']) {
            expect(isPrivateRange(range(p)), p).toBe(false);
        }
    });
});

describe('checkRange', () => {
    const nets = [net(1, 'MPU5 mesh', '10.20.0.0/16'), net(2, 'Silvus net', '172.16.40.0/22'), net(3, 'Hidden', null)];

    it('refuses a range already listed, except on its own row', () => {
        expect(checkRange('10.20.0.0/16', nets, null).error).toMatchObject({ code: 'duplicate', other: { id: 1, name: 'MPU5 mesh' } });
        expect(checkRange('10.20.0.0/16', nets, 1).error).toBeNull();
    });

    it('refuses ranges wider than /8 (IPv4) and /32 (IPv6)', () => {
        expect(checkRange('10.0.0.0/7', nets, null).error).toEqual({ code: 'too_large' });
        expect(checkRange('10.0.0.0/8', nets, null).error).toBeNull();
        expect(checkRange('fd00::/31', nets, null).error).toEqual({ code: 'too_large' });
        expect(checkRange('fd00::/32', nets, null).error).toBeNull();
    });

    it('warns about very large and public ranges', () => {
        expect(checkRange('10.0.0.0/11', [], null).warnings).toEqual([{ code: 'very_large' }]);
        expect(checkRange('10.0.0.0/12', [], null).warnings).toEqual([]);
        expect(checkRange('8.8.8.0/24', [], null).warnings).toEqual([{ code: 'public_range' }]);
    });

    it('warns about overlaps and says which side is narrower', () => {
        expect(checkRange('10.20.16.0/20', nets, null).warnings).toEqual([
            { code: 'overlap', other: { id: 1, name: 'MPU5 mesh', cidr: '10.20.0.0/16' }, winner: 'this' },
        ]);
        expect(checkRange('10.0.0.0/8', nets, null).warnings).toEqual([
            { code: 'overlap', other: { id: 1, name: 'MPU5 mesh', cidr: '10.20.0.0/16' }, winner: 'other' },
            { code: 'very_large' },
        ]);
    });

    it('passes the parse error through', () => {
        expect(checkRange('10.20.4.0/20', nets, null)).toMatchObject({ range: null, error: { code: 'host_bits', suggestion: '10.20.0.0/20' } });
    });
});

describe('checkName', () => {
    const nets = [net(1, 'MPU5 mesh', '10.20.0.0/16')];

    it('needs a name of at most 64 characters', () => {
        expect(checkName('   ', nets, null)).toEqual({ code: 'empty' });
        expect(checkName('x'.repeat(65), nets, null)).toEqual({ code: 'too_long' });
        expect(checkName('x'.repeat(64), nets, null)).toBeNull();
    });

    it('compares names without caring about case, except against itself', () => {
        expect(checkName(' mpu5 MESH ', nets, null)).toEqual({ code: 'duplicate', other: 'MPU5 mesh' });
        expect(checkName('MPU5 mesh', nets, 1)).toBeNull();
    });
});

/**
 * Address-range checks for the Radio networks editor, run as the admin types. The server
 * (POST /api/radio/networks/preview and the save itself) has the final word; these give an
 * instant answer and keep obviously wrong ranges from ever being sent.
 *
 * Pure, no React. IPv4 and IPv6. Ranges are normalised the way the server's Python
 * `ipaddress` writes them, so "is it already listed" compares like with like.
 */
import type { NetworkRef, RadioNetwork } from './types';

export type Family = 4 | 6;

export interface ParsedRange {
    family: Family;
    /** First address of the range as a number (128-bit space for IPv6). */
    base: bigint;
    prefix: number;
    /** Normalised text, e.g. "10.20.0.0/16", "10.20.1.5/32", "fd00::/64". */
    cidr: string;
    /** Typed as a bare address (no "/"): saved as /32 or /128. */
    bare: boolean;
    /** One address: /32 or /128, typed bare or not. */
    single: boolean;
}

export type CidrErrorCode =
    | 'empty'
    | 'invalid'
    | 'bad_prefix'
    | 'host_bits'
    | 'too_large'
    | 'duplicate';

export interface CidrError {
    code: CidrErrorCode;
    /** host_bits: the same range with the host bits cleared. */
    suggestion?: string;
    /** host_bits: the text as typed. */
    typed?: string;
    /** duplicate: the network that already has this range. */
    other?: NetworkRef;
    /** bad_prefix: the largest prefix length for the family. */
    max?: number;
}

export type ClientWarning =
    | { code: 'overlap'; other: NetworkRef; winner: 'this' | 'other' }
    | { code: 'very_large' }
    | { code: 'public_range' };

export type NameError =
    | { code: 'empty' }
    | { code: 'too_long' }
    | { code: 'duplicate'; other: string };

export const NAME_MAX = 64;
/** IPv4 ranges wider than this are refused (over 16 million addresses). */
export const MIN_PREFIX_V4 = 8;
/** IPv4 ranges wider than this get a "very large" warning. */
export const WARN_PREFIX_V4 = 12;
/** IPv6 ranges wider than this are refused. */
export const MIN_PREFIX_V6 = 32;

const BITS: Record<Family, number> = { 4: 32, 6: 128 };

/** Dotted-quad IPv4 to a number; null if not exactly four 0–255 parts (no leading zeros). */
export function parseV4(text: string): bigint | null {
    const parts = text.split('.');
    if (parts.length !== 4) { return null; }
    let value = 0n;
    for (const p of parts) {
        if (!/^\d{1,3}$/.test(p) || (p.length > 1 && p.startsWith('0'))) { return null; }
        const n = Number(p);
        if (n > 255) { return null; }
        value = (value << 8n) | BigInt(n);
    }
    return value;
}

/** IPv6 (with "::" and an optional trailing dotted IPv4) to a 128-bit number; null if invalid. */
export function parseV6(text: string): bigint | null {
    let s = text.toLowerCase();
    if (!s || !s.includes(':') || s.includes('%') || (s.match(/::/g) ?? []).length > 1) { return null; }
    // A trailing IPv4 part ("::ffff:10.0.0.1") stands for the last two groups
    const lastColon = s.lastIndexOf(':');
    const last = s.slice(lastColon + 1);
    if (last.includes('.')) {
        const v4 = parseV4(last);
        if (v4 === null) { return null; }
        s = `${s.slice(0, lastColon + 1)}${(v4 >> 16n).toString(16)}:${(v4 & 0xffffn).toString(16)}`;
    }
    let groups: string[];
    if (s.includes('::')) {
        const [head, rest] = s.split('::');
        const h = head ? head.split(':') : [];
        const r = rest ? rest.split(':') : [];
        const missing = 8 - h.length - r.length;
        if (missing < 1) { return null; }
        groups = [...h, ...Array<string>(missing).fill('0'), ...r];
    } else {
        groups = s.split(':');
        if (groups.length !== 8) { return null; }
    }
    let value = 0n;
    for (const g of groups) {
        if (!/^[0-9a-f]{1,4}$/.test(g)) { return null; }
        value = (value << 16n) | BigInt(parseInt(g, 16));
    }
    return value;
}

export function formatV4(value: bigint): string {
    return [24n, 16n, 8n, 0n].map((shift) => String((value >> shift) & 0xffn)).join('.');
}

/** RFC 5952 text, as Python's ipaddress writes it: lowercase, longest run (2+) of zero groups as "::". */
export function formatV6(value: bigint): string {
    const groups: number[] = [];
    for (let i = 7; i >= 0; i -= 1) { groups.push(Number((value >> BigInt(i * 16)) & 0xffffn)); }
    let bestStart = -1;
    let bestLen = 0;
    for (let i = 0; i < 8;) {
        if (groups[i] !== 0) { i += 1; continue; }
        let j = i;
        while (j < 8 && groups[j] === 0) { j += 1; }
        if (j - i > bestLen) { bestStart = i; bestLen = j - i; }
        i = j;
    }
    const hex = groups.map((g) => g.toString(16));
    if (bestLen < 2) { return hex.join(':'); }
    const head = hex.slice(0, bestStart).join(':');
    const tail = hex.slice(bestStart + bestLen).join(':');
    return `${head}::${tail}`;
}

const mask = (family: Family, prefix: number): bigint => {
    const bits = BigInt(BITS[family]);
    const all = (1n << bits) - 1n;
    return prefix === 0 ? 0n : (all >> (bits - BigInt(prefix))) << (bits - BigInt(prefix));
};

const format = (family: Family, value: bigint) => (family === 4 ? formatV4(value) : formatV6(value));

/** Parse "10.20.0.0/16", "10.20.1.5" (one address), "fd00::/64" or "fd00::1". */
export function parseRange(text: string): { range: ParsedRange } | { error: CidrError } {
    const typed = text.trim();
    if (!typed) { return { error: { code: 'empty' } }; }
    const slash = typed.indexOf('/');
    const addrText = slash === -1 ? typed : typed.slice(0, slash);
    const prefixText = slash === -1 ? null : typed.slice(slash + 1);
    const family: Family = addrText.includes(':') ? 6 : 4;
    const addr = family === 4 ? parseV4(addrText) : parseV6(addrText);
    if (addr === null) { return { error: { code: 'invalid' } }; }
    const max = BITS[family];
    let prefix = max;
    if (prefixText !== null) {
        if (!/^\d{1,3}$/.test(prefixText) || Number(prefixText) > max) {
            return { error: { code: 'bad_prefix', max } };
        }
        prefix = Number(prefixText);
    }
    const base = addr & mask(family, prefix);
    if (base !== addr) {
        return { error: { code: 'host_bits', typed, suggestion: `${format(family, base)}/${prefix}` } };
    }
    return {
        range: {
            family,
            base,
            prefix,
            cidr: `${format(family, base)}/${prefix}`,
            bare: prefixText === null,
            single: prefix === max,
        },
    };
}

/** Last address of a range. */
const lastOf = (r: ParsedRange) => r.base | (((1n << BigInt(BITS[r.family])) - 1n) ^ mask(r.family, r.prefix));

/** Whether two ranges share any address (CIDR blocks are either nested or apart). */
export function overlaps(a: ParsedRange, b: ParsedRange): boolean {
    return a.family === b.family && a.base <= lastOf(b) && b.base <= lastOf(a);
}

function inBlock(r: ParsedRange, block: string): boolean {
    const parsed = parseRange(block);
    return 'range' in parsed && overlaps(r, parsed.range) && r.prefix >= parsed.range.prefix;
}

const PRIVATE_V4 = ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '100.64.0.0/10', '169.254.0.0/16'];
const PRIVATE_V6 = ['fc00::/7', 'fe80::/10'];

/** Inside a private, carrier-grade NAT or link-local block. */
export function isPrivateRange(r: ParsedRange): boolean {
    return (r.family === 4 ? PRIVATE_V4 : PRIVATE_V6).some((block) => inBlock(r, block));
}

export interface RangeCheck {
    range: ParsedRange | null;
    error: CidrError | null;
    warnings: ClientWarning[];
}

/**
 * Everything the editor can say about a range without asking the server: whether it can be
 * saved (error) and what to be careful about (warnings). `editingId` is the network being
 * edited, left out of the duplicate and overlap checks.
 */
export function checkRange(text: string, networks: RadioNetwork[], editingId: number | null): RangeCheck {
    const parsed = parseRange(text);
    if ('error' in parsed) { return { range: null, error: parsed.error, warnings: [] }; }
    const { range } = parsed;
    const others = networks.filter((n) => n.id !== editingId && n.cidr);
    const ref = (n: RadioNetwork): NetworkRef => ({ id: n.id, name: n.name, cidr: n.cidr });

    const duplicate = others.find((n) => n.cidr === range.cidr);
    if (duplicate) { return { range, error: { code: 'duplicate', other: ref(duplicate) }, warnings: [] }; }
    const minPrefix = range.family === 4 ? MIN_PREFIX_V4 : MIN_PREFIX_V6;
    if (range.prefix < minPrefix) { return { range, error: { code: 'too_large' }, warnings: [] }; }

    const warnings: ClientWarning[] = [];
    others.forEach((n) => {
        const other = parseRange(n.cidr as string);
        if ('range' in other && overlaps(range, other.range)) {
            warnings.push({ code: 'overlap', other: ref(n), winner: range.prefix > other.range.prefix ? 'this' : 'other' });
        }
    });
    if (range.family === 4 && range.prefix < WARN_PREFIX_V4) { warnings.push({ code: 'very_large' }); }
    if (!isPrivateRange(range)) { warnings.push({ code: 'public_range' }); }
    return { range, error: null, warnings };
}

/** Name problems: empty, too long, or already used by another network (any capitalisation). */
export function checkName(text: string, networks: RadioNetwork[], editingId: number | null): NameError | null {
    const name = text.trim();
    if (!name) { return { code: 'empty' }; }
    if (name.length > NAME_MAX) { return { code: 'too_long' }; }
    const clash = networks.find((n) => n.id !== editingId && n.name.trim().toLowerCase() === name.toLowerCase());
    return clash ? { code: 'duplicate', other: clash.name } : null;
}

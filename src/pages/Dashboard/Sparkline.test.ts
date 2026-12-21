import { describe, expect, it } from 'vitest';
import { bucketPoints, niceCeil, sparkPath } from './Sparkline';

const scale = { start: 0, end: 300, max: 100, height: 33, gapMs: 3 };

describe('sparkPath', () => {
    it('places points by time in a fixed window and by value on a fixed scale', () => {
        // x: time / 300 * 300 wide; y: 1.5 padding, 0 at the bottom (31.5) and 100 at the top (1.5)
        expect(sparkPath([{ t: 0, v: 0 }, { t: 150, v: 50 }, { t: 152, v: 100 }], { ...scale, gapMs: 200 }))
            .toBe('M0 31.5 L150 16.5 L152 1.5');
    });

    it('clamps values outside the scale', () => {
        expect(sparkPath([{ t: 0, v: -5 }, { t: 1, v: 250 }], scale)).toBe('M0 31.5 L1 1.5');
    });

    it('breaks the line at gaps, unknown values and points outside the window', () => {
        const d = sparkPath([
            { t: -10, v: 10 },
            { t: 10, v: 10 },
            { t: 11, v: 10 },
            { t: 30, v: 10 }, // 19 ms after the last one: a gap
            { t: 31, v: null },
            { t: 32, v: 10 },
        ], scale);
        expect(d).toBe('M10 28.5 L11 28.5 M30 28.5 M32 28.5');
    });

    it('draws nothing for an empty window', () => {
        expect(sparkPath([], scale)).toBe('');
        expect(sparkPath([{ t: 0, v: 1 }], { ...scale, end: 0 })).toBe('');
    });

    it('does not move old points when the scale is the same', () => {
        // Adding a sample inside the window leaves the earlier part of the path alone
        const a = sparkPath([{ t: 100, v: 20 }, { t: 101, v: 30 }], scale);
        const b = sparkPath([{ t: 100, v: 20 }, { t: 101, v: 30 }, { t: 102, v: 90 }], scale);
        expect(b.startsWith(a)).toBe(true);
    });
});

describe('niceCeil', () => {
    it('rounds up to 1, 2 or 5 times a power of ten', () => {
        expect(niceCeil(3, 1)).toBe(5);
        expect(niceCeil(7, 1)).toBe(10);
        expect(niceCeil(12, 1)).toBe(20);
        expect(niceCeil(200, 1)).toBe(200);
        expect(niceCeil(201, 1)).toBe(500);
    });

    it('never goes below the floor', () => {
        expect(niceCeil(0, 5)).toBe(5);
        expect(niceCeil(2, 5)).toBe(5);
        expect(niceCeil(Number.NaN, 5)).toBe(5);
    });
});

describe('bucketPoints', () => {
    it('draws the mean per fixed bucket, at the mean sample time', () => {
        expect(bucketPoints([
            { t: 0, v: 10 }, { t: 1000, v: 20 }, { t: 2000, v: 30 },
            { t: 5000, v: 50 }, { t: 6000, v: null },
            { t: 10_000, v: null },
        ], 5000)).toEqual([
            { t: 1000, v: 20 },
            { t: 5500, v: 50 },
            { t: 10_000, v: null },
        ]);
    });

    it('keeps a finished bucket the same as more samples arrive', () => {
        const pts = [{ t: 0, v: 1 }, { t: 1000, v: 3 }, { t: 5000, v: 9 }];
        const before = bucketPoints(pts, 5000)[0];
        const after = bucketPoints([...pts, { t: 6000, v: 99 }], 5000)[0];
        expect(after).toEqual(before);
    });

    it('turns 300 one-second samples into 60 points', () => {
        const pts = Array.from({ length: 300 }, (_, i) => ({ t: i * 1000, v: i % 2 ? 0 : 100 }));
        const out = bucketPoints(pts, 5000);
        expect(out).toHaveLength(60);
        out.forEach((p) => expect(p.v).toBeGreaterThan(30));
    });
});

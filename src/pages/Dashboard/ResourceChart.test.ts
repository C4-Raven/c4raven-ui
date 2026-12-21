import { describe, expect, it } from 'vitest';
import { chartRows, minuteTicks } from './ResourceChart';

describe('chartRows', () => {
    it('zips series by bucket and breaks the line across a pause', () => {
        const rows = chartRows([
            { name: 'a', label: 'A', color: 'red', points: [{ t: 0, v: 10 }, { t: 1000, v: 20 }, { t: 30_000, v: 40 }] },
            { name: 'b', label: 'B', color: 'blue', points: [{ t: 0, v: 1 }, { t: 1000, v: 3 }, { t: 30_000, v: null }] },
        ], 5000, 7500);
        expect(rows).toEqual([
            { time: 500, a: 15, b: 2 },
            { time: 15_250, a: null, b: null },
            { time: 30_000, a: 40, b: null },
        ]);
    });
});

describe('minuteTicks', () => {
    it('puts a tick on every whole minute in the window', () => {
        expect(minuteTicks(30_000, 200_000)).toEqual([60_000, 120_000, 180_000]);
    });

    it('steps by ten minutes across an hour', () => {
        const start = 30_000;
        const end = start + 60 * 60_000;
        expect(minuteTicks(start, end)).toEqual([600_000, 1_200_000, 1_800_000, 2_400_000, 3_000_000, 3_600_000]);
    });

    it('falls back to the window ends when under two minutes show', () => {
        expect(minuteTicks(10_000, 50_000)).toEqual([10_000, 50_000]);
    });
});

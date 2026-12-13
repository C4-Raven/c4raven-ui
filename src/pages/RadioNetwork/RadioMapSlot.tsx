import { lazy, Suspense } from 'react';
import { Skeleton } from '@mantine/core';
import type { RadioMapProps } from './map/RadioMap';

// The map is the heaviest part of the page: load it only when the Map view is shown
const RadioMap = lazy(() => import('./map/RadioMap.tsx').then((m) => ({ default: m.RadioMap })));

/** The topology map (./map), loaded on first use. Page tests replace this module. */
export function RadioMapSlot(props: RadioMapProps) {
    return (
        <Suspense fallback={<Skeleton height={640} />}>
            <RadioMap {...props} />
        </Suspense>
    );
}

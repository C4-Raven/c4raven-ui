import { useEffect, useState } from 'react';
import { format } from 'date-fns';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';

const TICK_MS = 1000;

/** "45 s", "12 min 05 s", "1 h 05 min": how long a graph has been gathering samples. */
export function formatElapsed(t: TFunction, ms: number): string {
    const total = Math.max(0, Math.floor(ms / 1000));
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const seconds = total % 60;
    const pad = (n: number) => String(n).padStart(2, '0');
    if (hours > 0) {
        return t('{{h}} h {{m}} min', { h: hours, m: pad(minutes) });
    }
    if (minutes > 0) {
        return t('{{m}} min {{s}} s', { m: minutes, s: pad(seconds) });
    }
    return t('{{s}} s', { s: seconds });
}

/**
 * "Recording for 12 min 05 s", counted from the graph's first sample and ticking once a
 * second while shown. The exact start time is in the tooltip and the <time> element.
 */
export function RecordingFor({ since }: { since: number }) {
    const { t } = useTranslation();
    const [now, setNow] = useState(() => Date.now());

    useEffect(() => {
        setNow(Date.now());
        const timer = setInterval(() => setNow(Date.now()), TICK_MS);
        return () => clearInterval(timer);
    }, [since]);

    const start = new Date(since);
    return (
        <time
            dateTime={start.toISOString()}
            title={t('Since {{time}}', { time: format(start, 'HH:mm:ss') })}
            data-testid="recording-for"
        >
            {t('Recording for {{elapsed}}', { elapsed: formatElapsed(t, now - since) })}
        </time>
    );
}

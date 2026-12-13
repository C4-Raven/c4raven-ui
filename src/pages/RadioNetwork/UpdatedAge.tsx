import { useEffect, useState } from 'react';
import { Text } from '@mantine/core';
import { useTranslation } from 'react-i18next';
import { formatAge } from './types';
import classes from './RadioNetwork.module.css';

/**
 * "Updated 4 s ago · refreshes every 10 s", ticking every second. Measured from the local time
 * the last answer arrived (not the server's clock). Its own component so the page doesn't
 * re-render every second.
 */
export function UpdatedAge({ updatedAt, failed }: { updatedAt: number | null; failed: boolean }) {
    const { t } = useTranslation();
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        const id = setInterval(() => setNow(Date.now()), 1000);
        return () => clearInterval(id);
    }, []);
    if (updatedAt === null) {
        return <Text size="sm" c="dimmed">{failed ? t('Not loaded yet · retrying') : t('Loading…')}</Text>;
    }
    const seconds = Math.max(0, Math.floor((now - updatedAt) / 1000));
    const age = seconds < 2 ? t('just now') : t('{{age}} ago', { age: formatAge(seconds) });
    return (
        <Text size="sm" c={failed ? undefined : 'dimmed'} className={failed ? classes.toneBad : undefined} data-testid="updated-age">
            {failed
                ? t('Last updated {{age}} · retrying', { age })
                : t('Updated {{age}} · refreshes every 10 s', { age })}
        </Text>
    );
}

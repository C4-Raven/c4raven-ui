import type { ReactNode } from 'react';
import { Tooltip } from '@mantine/core';
import { useTranslation } from 'react-i18next';
import { formatDuration, intervalToDuration, parseISO } from 'date-fns';
import { Panel } from '@/components/ui';
import { versions } from '../../_versions';
import type { ServerStatus } from './serverStatus';
import classes from './Dashboard.module.css';

/** "3 days 4 hours" style; '' for unknown. */
export function humanDuration(seconds: number): string {
    if (!seconds) { return ''; }
    const text = formatDuration(intervalToDuration({ start: 0, end: seconds * 1000 }), { format: ['days', 'hours', 'minutes'] });
    return text || '< 1 minute';
}

/** The UI's own version: the release tag, else the short commit. */
export function uiVersion(): string {
    return versions.gitTag?.replace(/^v/, '') || versions.gitCommitHash?.slice(0, 10) || '';
}

function Item({ label, value, sub, tip, mono }: {
    label: string;
    value: string;
    sub?: string;
    /** Secondary facts (Python version, UI build date) kept out of the way. */
    tip?: string;
    mono?: boolean;
}) {
    const valueEl: ReactNode = (
        <dd className={[classes.detailValue, mono && value ? classes.mono : ''].filter(Boolean).join(' ')} title={tip ? undefined : value || undefined}>
            {value || '—'}
        </dd>
    );
    return (
        <div className={classes.detailItem}>
            <dt className={classes.detailLabel}>{label}</dt>
            {tip ? <Tooltip label={tip} openDelay={300}>{valueEl}</Tooltip> : valueEl}
            {sub && <dd className={classes.detailSub} style={{ margin: 0 }}>{sub}</dd>}
        </div>
    );
}

/** One compact panel with what an admin needs to identify the box and its software. */
export function ServerDetails({ status }: { status: ServerStatus | null }) {
    const { t } = useTranslation();
    const server = status?.server;
    const host = status?.host;
    const os = status?.os;
    const osName = os?.prettyName || os?.name || '';
    // os-release VERSION usually repeats PRETTY_NAME plus a code name
    // ("Ubuntu 26.04 LTS" vs "26.04 LTS (Resolute Raccoon)"): show it only when it adds a number.
    const versionNumber = (os?.version ?? '').split(' ')[0];
    const osVersion = versionNumber && !osName.includes(versionNumber) ? os?.version ?? '' : '';
    const serverUp = humanDuration(server?.uptimeSeconds ?? 0);
    const hostUp = humanDuration(host?.uptimeSeconds ?? 0);
    const built = versions.versionDate ? parseISO(versions.versionDate).toLocaleString() : '';

    return (
        <Panel>
            <dl className={classes.details}>
                <Item
                    label={t('Server version')}
                    value={server?.version ?? ''}
                    mono
                    tip={server?.pythonVersion ? t('Python {{version}}', { version: server.pythonVersion }) : undefined}
                />
                <Item
                    label={t('UI version')}
                    value={uiVersion()}
                    mono
                    tip={built ? t('Built {{date}}', { date: built }) : undefined}
                />
                <Item
                    label={t('Running since')}
                    value={server?.startedAt ?? ''}
                    sub={serverUp && t('Up {{duration}}', { duration: serverUp })}
                />
                <Item label={t('Operating system')} value={osName} sub={osVersion} />
                <Item label={t('Kernel')} value={host?.kernelRelease ?? ''} mono />
                <Item label={t('Architecture')} value={host?.arch ?? ''} mono />
                <Item label={t('Hostname')} value={host?.hostname ?? ''} mono />
                <Item
                    label={t('Booted')}
                    value={host?.bootedAt ?? ''}
                    sub={hostUp && t('Up {{duration}}', { duration: hostUp })}
                />
            </dl>
        </Panel>
    );
}

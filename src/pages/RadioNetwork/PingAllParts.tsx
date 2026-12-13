import { useEffect, useRef } from 'react';
import { Alert, Anchor, Button, Group, Modal, Progress, Stack, Text } from '@mantine/core';
import { Dismiss20Regular, Radar20Regular, Warning20Regular } from '@fluentui/react-icons';
import { useTranslation } from 'react-i18next';
import { Panel } from '../../components/ui';
import type { PingAllRun } from './usePingAll';
import type { RadioNetwork } from './types';
import classes from './RadioNetwork.module.css';

const RAW = { interpolation: { escapeValue: false } } as const;

/** Announce ping-all progress after every this many devices. */
export const ANNOUNCE_EVERY = 3;

export function PingAllConfirm({ network, count, busy, onCancel, onConfirm }: {
    network: RadioNetwork | null;
    /** Devices that can answer a TAK ping in this network. */
    count: number;
    busy: boolean;
    onCancel: () => void;
    onConfirm: () => void;
}) {
    const { t } = useTranslation();
    return (
        <Modal
            opened={network !== null}
            onClose={onCancel}
            title={t('Ping all in {{name}}?', { name: network?.name ?? '', ...RAW })}
        >
            <Stack gap="sm">
                <Text size="sm">
                    {count === 1
                        ? t('Raven sends a TAK ping to 1 device. Gateways answer for the devices they relay.')
                        : t('Raven sends a TAK ping to {{n}} devices, one at a time with a short gap, so the radio link isn’t flooded. Gateways answer for the devices they relay. You can cancel at any time.', { n: count })}
                </Text>
                <Alert variant="light" color="yellow" icon={<Warning20Regular />}>
                    {t('Every ping uses airtime. On narrow radio links keep checks occasional.')}
                </Alert>
                <Group justify="flex-end" gap="xs">
                    <Button variant="default" onClick={onCancel}>{t('Cancel')}</Button>
                    <Button leftSection={<Radar20Regular />} loading={busy} onClick={onConfirm} disabled={count === 0}>
                        {t('Ping all')}
                    </Button>
                </Group>
            </Stack>
        </Modal>
    );
}

/** The progress bar above the devices view while (and after) a ping-all runs. */
export function PingAllProgress({ run, onCancel, onDismiss, onSeeResults, announce }: {
    run: PingAllRun;
    onCancel: () => void;
    onDismiss: () => void;
    onSeeResults: () => void;
    announce: (text: string) => void;
}) {
    const { t } = useTranslation();
    const { job, networkName } = run;
    const ok = job.results.filter((r) => r.ok).length;
    const failed = job.results.length - ok;
    const lastAnnounced = useRef(0);

    useEffect(() => {
        if (job.finished) {
            announce(job.cancelled
                ? t('Ping all in {{name}} stopped: {{ok}} replied, {{failed}} no reply.', { name: networkName, ok, failed, ...RAW })
                : t('Ping all in {{name}} done: {{ok}} replied, {{failed}} no reply.', { name: networkName, ok, failed, ...RAW }));
            return;
        }
        if (job.done > 0 && job.done - lastAnnounced.current >= ANNOUNCE_EVERY) {
            lastAnnounced.current = job.done;
            announce(t('Pinging {{name}}: {{done}} of {{total}} done.', { name: networkName, done: job.done, total: job.total, ...RAW }));
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [job.done, job.finished]);

    const value = job.total > 0 ? (job.done / job.total) * 100 : 0;
    const title = job.finished
        ? (job.cancelled ? t('Stopped {{name}}', { name: networkName, ...RAW }) : t('Done {{name}}', { name: networkName, ...RAW }))
        : t('Pinging {{name}}', { name: networkName, ...RAW });

    return (
        <Panel p="sm" className={classes.progress} data-testid="ping-all-progress">
            <Group justify="space-between" gap="sm" wrap="wrap" mb={6}>
                <Text size="sm">
                    <Text span fw={600}>{title}</Text>
                    {' · '}
                    {t('{{done}} of {{total}}', { done: job.done, total: job.total })}
                    {!job.finished && job.current && ` · ${t('now {{callsign}}', { callsign: job.current.callsign, ...RAW })}`}
                    {job.finished && ` · ${t('{{ok}} replied, {{failed}} no reply', { ok, failed })}`}
                    {job.skipped > 0 && ` · ${t('{{n}} skipped (can’t answer a TAK ping)', { n: job.skipped })}`}
                </Text>
                <Group gap="xs">
                    {job.finished ? (
                        <>
                            {job.results.length > 0 && (
                                <Anchor component="button" type="button" size="sm" onClick={onSeeResults}>{t('See results in table')}</Anchor>
                            )}
                            <Button size="xs" variant="subtle" color="gray" leftSection={<Dismiss20Regular />} onClick={onDismiss}>
                                {t('Close')}
                            </Button>
                        </>
                    ) : (
                        <Button size="xs" variant="default" onClick={onCancel}>{t('Cancel')}</Button>
                    )}
                </Group>
            </Group>
            <Progress value={value} size="sm" aria-label={t('Ping all progress')} color={job.finished && failed > 0 ? 'yellow' : undefined} />
        </Panel>
    );
}

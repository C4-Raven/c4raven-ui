import React from 'react';
import { Alert, Badge, Group, Text, Tooltip } from '@mantine/core';
import { ErrorCircle20Regular, Warning20Regular } from '@fluentui/react-icons';
import { useTranslation } from 'react-i18next';
import { Panel } from '@/components/ui';
import { formatDateTime, formatRelative, PulseDot } from '../ServerRequests/shared';
import { CERT_WARN_DAYS, certDaysLeft, type TakStatus } from './takStatus';

function Row({ label, value, mono }: { label: string; value: React.ReactNode; mono?: boolean }) {
    return (
        <Group justify="space-between" wrap="nowrap" gap="md" py={6}>
            <Text size="sm" c="dimmed" style={{ flexShrink: 0 }}>{label}</Text>
            <Text size="sm" ff={mono ? 'monospace' : undefined} truncate ta="right" component="div">
                {value || value === 0 ? value : '—'}
            </Text>
        </Group>
    );
}

export function StateBadge({ ok, okLabel, badLabel }: { ok: boolean; okLabel: string; badLabel: string }) {
    return (
        <Badge size="sm" variant="light" color={ok ? 'green' : 'red'} leftSection={<PulseDot active={ok} color="currentColor" />}>
            {ok ? okLabel : badLabel}
        </Badge>
    );
}

/** The admin cert's expiry, with a warning badge in its last month and once it has run out. */
export function CertExpiry({ expires }: { expires: string | null }) {
    const { t } = useTranslation();
    const days = certDaysLeft(expires);
    if (days === null) { return <>—</>; }
    return (
        <Group gap={6} wrap="nowrap" justify="flex-end">
            <span>{formatDateTime(expires)}</span>
            {days < 0 && <Badge size="sm" color="red" variant="light">{t('Expired')}</Badge>}
            {days >= 0 && days < CERT_WARN_DAYS && (
                <Badge size="sm" color="yellow" variant="light">{t('{{count}} days left', { count: days })}</Badge>
            )}
        </Group>
    );
}

const AUTH_LABELS: Record<string, string> = {
    file: 'File (UserAuthenticationFile.xml)',
    ldap: 'LDAP',
    'file+ldap': 'File and LDAP',
};

/**
 * The connection to TAK Server: API reachability, the CoT feed and the Raven admin cert.
 * `compact` is the dashboard card; the full one is on the TAK Server page.
 */
export function TakStatusPanel({ status, compact, actions }: {
    status: TakStatus | null;
    compact?: boolean;
    actions?: React.ReactNode;
}) {
    const { t } = useTranslation();
    const days = certDaysLeft(status?.admin_cert_expires ?? null);
    const certWarning = days !== null && days < CERT_WARN_DAYS;

    return (
        <Panel
            title={t('TAK Server')}
            actions={(
                <>
                    {status && (
                        <StateBadge ok={status.connected} okLabel={t('Connected')} badLabel={t('Not reachable')} />
                    )}
                    {actions}
                </>
            )}
        >
            {status === null && <Text size="sm" c="dimmed">{t('Loading…')}</Text>}
            {status && !status.connected && (
                <Alert variant="light" color="red" icon={<ErrorCircle20Regular />} my="xs" title={t('Raven cannot reach TAK Server')}>
                    <Text size="sm">{status.error || t('No reply from the TAK Server API.')}</Text>
                    <Text size="xs" c="dimmed" mt={4}>
                        {t('Raven keeps working with what it already has. Check that TAK Server is running and that the Raven admin certificate is still valid.')}
                    </Text>
                </Alert>
            )}
            {status && certWarning && (
                <Alert variant="light" color={days < 0 ? 'red' : 'yellow'} icon={<Warning20Regular />} my="xs">
                    {days < 0
                        ? t('The Raven admin certificate for TAK Server has expired. Issue a new one with TAK Server\'s makeCert.sh.')
                        : t('The Raven admin certificate for TAK Server expires in {{count}} days.', { count: days })}
                </Alert>
            )}
            {status && (
                <>
                    <Row label={t('Version')} value={status.version} mono />
                    <Row label={t('Address')} value={status.url} mono />
                    {!compact && <Row label={t('Node ID')} value={status.node_id} mono />}
                    {!compact && <Row label={t('Authentication')} value={status.auth ? t(AUTH_LABELS[status.auth]) : null} />}
                    <Row
                        label={t('CoT feed')}
                        value={(
                            <Tooltip label={status.feed.error} disabled={!status.feed.error} multiline maw={360}>
                                <Group gap={6} wrap="nowrap" justify="flex-end">
                                    <StateBadge ok={status.feed.connected} okLabel={t('Connected')} badLabel={t('Disconnected')} />
                                    {status.feed.since && (
                                        <Text size="xs" c="dimmed" title={formatDateTime(status.feed.since)}>
                                            {status.feed.connected
                                                ? t('since {{when}}', { when: formatRelative(status.feed.since) })
                                                : formatRelative(status.feed.since)}
                                        </Text>
                                    )}
                                </Group>
                            </Tooltip>
                        )}
                    />
                    {!compact && status.feed.error && <Row label={t('Feed error')} value={status.feed.error} />}
                    <Row label={t('Admin certificate expires')} value={<CertExpiry expires={status.admin_cert_expires} />} />
                </>
            )}
        </Panel>
    );
}

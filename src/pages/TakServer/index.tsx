import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Badge, Button, Group, SimpleGrid, Table, Text } from '@mantine/core';
import { ArrowClockwise20Regular, Info20Regular, Warning20Regular } from '@fluentui/react-icons';
import { useTranslation } from 'react-i18next';
import axios from '@/axios_config';
import { apiRoutes } from '@/apiRoutes';
import { PageHeader, Panel, Section } from '@/components/ui';
import { ReadOnlyNotice } from '@/components/ReadOnlyNotice';
import { useFeatures, takAllows } from '@/features';
import { extractError, humanize } from '../ServerRequests/shared';
import { TakStatusPanel } from './TakStatusPanel';
import {
    parseTakFederation, parseTakOverview, parseTakStatus,
    type TakFederation, type TakOverview, type TakStatus,
} from './takStatus';

/** A CoreConfig value as text: yes/no for switches, lists joined, nested objects in short form. */
function valueText(value: unknown, yes: string, no: string): string {
    if (value === null || value === undefined || value === '') { return '—'; }
    if (typeof value === 'boolean') { return value ? yes : no; }
    if (Array.isArray(value)) { return value.length ? value.map((v) => valueText(v, yes, no)).join(', ') : '—'; }
    if (typeof value === 'object') { return JSON.stringify(value); }
    return String(value);
}

/** Key/value rows for one read-only CoreConfig section. */
function SettingsPanel({ title, values }: { title: string; values: Record<string, unknown> }) {
    const { t } = useTranslation();
    const entries = Object.entries(values);
    return (
        <Panel title={title}>
            {entries.length === 0 && <Text size="sm" c="dimmed">{t('Nothing reported')}</Text>}
            {entries.map(([key, value]) => (
                <Group key={key} justify="space-between" wrap="nowrap" gap="md" py={6}>
                    <Text size="sm" c="dimmed" style={{ flexShrink: 0 }}>{humanize(key)}</Text>
                    <Text size="sm" ta="right" style={{ wordBreak: 'break-word' }}>
                        {valueText(value, t('Yes'), t('No'))}
                    </Text>
                </Group>
            ))}
        </Panel>
    );
}

/** A read-only table of TAK's own rows; the columns are whatever keys TAK sends. */
function RowsTable({ rows, empty }: { rows: Record<string, unknown>[]; empty: string }) {
    const { t } = useTranslation();
    const columns = Array.from(new Set(rows.flatMap((r) => Object.keys(r)))).slice(0, 8);
    if (rows.length === 0) {
        return <Text size="sm" c="dimmed">{empty}</Text>;
    }
    return (
        <Table.ScrollContainer minWidth={480}>
            <Table highlightOnHover>
                <Table.Thead>
                    <Table.Tr>
                        {columns.map((c) => <Table.Th key={c}>{humanize(c)}</Table.Th>)}
                    </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                    {rows.map((row, i) => (
                        <Table.Tr key={i}>
                            {columns.map((c) => (
                                <Table.Td key={c}>
                                    <Text size="sm">{valueText(row[c], t('Yes'), t('No'))}</Text>
                                </Table.Td>
                            ))}
                        </Table.Tr>
                    ))}
                </Table.Tbody>
            </Table>
        </Table.ScrollContainer>
    );
}

function SectionError({ message }: { message: string }) {
    return (
        <Alert variant="light" color="yellow" icon={<Warning20Regular />}>
            {message}
        </Alert>
    );
}

type Loaded<T> = { data: T | null; error: string | null };
const EMPTY = { data: null, error: null };

/** Status, CoreConfig summary and federation of the TAK Server Raven runs on. Read-only. */
export default function TakServerPage() {
    const { t } = useTranslation();
    const features = useFeatures();
    const [status, setStatus] = useState<Loaded<TakStatus>>(EMPTY);
    const [overview, setOverview] = useState<Loaded<TakOverview>>(EMPTY);
    const [federation, setFederation] = useState<Loaded<TakFederation>>(EMPTY);
    const [loading, setLoading] = useState(false);

    const showPolicy = takAllows(features, 'policy.view');
    const showFederation = takAllows(features, 'federation.view');

    const load = useCallback(async () => {
        setLoading(true);
        const failed = async (err: any) => (await extractError(err)) ?? t('Request failed');
        const [s, o, f] = await Promise.allSettled([
            axios.get(apiRoutes.takStatus),
            axios.get(apiRoutes.takOverview),
            axios.get(apiRoutes.takFederation),
        ]);
        setStatus(s.status === 'fulfilled'
            ? { data: parseTakStatus(s.value.data), error: null }
            // The status endpoint itself failing reads as TAK not reachable
            : { data: parseTakStatus({ connected: false, error: await failed(s.reason) }), error: null });
        setOverview(o.status === 'fulfilled'
            ? { data: parseTakOverview(o.value.data), error: null }
            : { data: null, error: await failed(o.reason) });
        setFederation(f.status === 'fulfilled'
            ? { data: parseTakFederation(f.value.data), error: null }
            : { data: null, error: await failed(f.reason) });
        setLoading(false);
    }, [t]);

    useEffect(() => {
        if (features?.takServer) { load(); }
    }, [features?.takServer, load]);

    if (features && !features.takServer) {
        return (
            <>
                <PageHeader title={t('TAK Server')} />
                <Alert variant="light" color="gray" icon={<Info20Regular />}>
                    {t('This Raven server runs its own TAK services, not on top of a TAK Server.')}
                </Alert>
            </>
        );
    }

    const info = overview.data;

    return (
        <>
            <PageHeader
                title={t('TAK Server')}
                description={t('The TAK Server this Raven works through. Users, certificates, groups and policy are managed there; this page only shows them.')}
                actions={(
                    <Button variant="default" leftSection={<ArrowClockwise20Regular />} loading={loading} onClick={load}>
                        {t('Refresh')}
                    </Button>
                )}
            />

            <ReadOnlyNotice />

            <Section title={t('Status')}>
                <TakStatusPanel status={status.data} />
            </Section>

            {showPolicy && (
                <Section title={t('Configuration')} description={t('From TAK Server\'s CoreConfig.xml (read-only)')} divider>
                    {overview.error && <SectionError message={overview.error} />}
                    {info && (
                        <>
                            <Panel mb="md" title={t('Inputs')}>
                                {info.inputs.length === 0 ? (
                                    <Text size="sm" c="dimmed">{t('No inputs reported')}</Text>
                                ) : (
                                    <Table.ScrollContainer minWidth={480}>
                                        <Table highlightOnHover>
                                            <Table.Thead>
                                                <Table.Tr>
                                                    <Table.Th>{t('Name')}</Table.Th>
                                                    <Table.Th>{t('Protocol')}</Table.Th>
                                                    <Table.Th>{t('Port')}</Table.Th>
                                                    <Table.Th>{t('Authentication')}</Table.Th>
                                                </Table.Tr>
                                            </Table.Thead>
                                            <Table.Tbody>
                                                {info.inputs.map((input) => (
                                                    <Table.Tr key={`${input.name}:${input.port}`}>
                                                        <Table.Td><Text size="sm">{input.name || '—'}</Text></Table.Td>
                                                        <Table.Td>
                                                            <Badge size="sm" variant="light" color="gray">{input.protocol || '—'}</Badge>
                                                        </Table.Td>
                                                        <Table.Td><Text size="sm" ff="monospace">{String(input.port) || '—'}</Text></Table.Td>
                                                        <Table.Td><Text size="sm">{input.auth || '—'}</Text></Table.Td>
                                                    </Table.Tr>
                                                ))}
                                            </Table.Tbody>
                                        </Table>
                                    </Table.ScrollContainer>
                                )}
                            </Panel>
                            <SimpleGrid cols={{ base: 1, md: 2 }} spacing="md">
                                <SettingsPanel title={t('Security')} values={info.security} />
                                <SettingsPanel title={t('Filtering')} values={info.filtering} />
                            </SimpleGrid>
                        </>
                    )}
                </Section>
            )}

            {showFederation && (
                <Section title={t('Federation')} description={t('TAK Server\'s own federation (read-only)')} divider>
                    {federation.error && <SectionError message={federation.error} />}
                    {federation.data && (
                        <SimpleGrid cols={1} spacing="md">
                            <Panel title={t('Federates')}>
                                <RowsTable rows={federation.data.federates} empty={t('No federates')} />
                            </Panel>
                            <Panel title={t('Outgoing connections')}>
                                <RowsTable rows={federation.data.outgoing} empty={t('No outgoing connections')} />
                            </Panel>
                            <Panel title={t('Federation CA groups')}>
                                <RowsTable rows={federation.data.ca_groups} empty={t('No CA groups')} />
                            </Panel>
                        </SimpleGrid>
                    )}
                </Section>
            )}
        </>
    );
}

import { useEffect, useMemo, useState } from 'react';
import { Badge, Group, Stack, Text, UnstyledButton } from '@mantine/core';
import { ArrowRepeatAll16Regular, CheckmarkCircle16Regular, Clock16Regular, Filter20Regular, Warning16Regular } from '@fluentui/react-icons';
import { DataTable, type DataTableSortStatus } from 'mantine-datatable';
import { useTranslation } from 'react-i18next';
import { Panel } from '../../components/ui';
import { EmptyState } from '../ServerRequests/shared';
import { PAGE_SIZE_OPTIONS, PANEL_TABLE } from '../pageUtils';
import { clusterName, HEALTH_COLOR, healthLabel, KIND_COLOR, kindLabel, pingSortKey, pingView } from './helpers';
import {
    ageSeconds,
    formatAge,
    type Health,
    healthOfAge,
    isFlapping,
    type PingResult,
    type RadioDevice,
    type RadioNetwork,
    type Thresholds,
} from './types';
import classes from './RadioNetwork.module.css';

const RAW = { interpolation: { escapeValue: false } } as const;
export const TABLE_ANCHOR_ID = 'radio-devices-table';
const WIDE = '(min-width: 48em)';
export const DEFAULT_SORT: DataTableSortStatus<RadioDevice> = { columnAccessor: 'last_heard', direction: 'asc' };

export const HEALTH_ICON: Record<Health, typeof CheckmarkCircle16Regular> = {
    live: CheckmarkCircle16Regular,
    stale: Clock16Regular,
    lost: Warning16Regular,
};

/** Health badge: icon plus word plus colour, never colour alone. */
export function HealthBadge({ health, age }: { health: Health; age?: number | null }) {
    const { t } = useTranslation();
    const Icon = HEALTH_ICON[health];
    return (
        <Badge size="sm" variant="light" color={HEALTH_COLOR[health]} leftSection={<Icon style={{ width: 12, height: 12 }} />}>
            {age === undefined || age === null
                ? healthLabel(health, t)
                : t('{{health}} · {{age}} ago', { health: healthLabel(health, t), age: formatAge(age) })}
        </Badge>
    );
}

interface Row extends RadioDevice {
    age: number | null;
    health: Health;
    networkName: string;
    lastPing?: PingResult;
}

/** The devices, in a sortable, paged table; each callsign opens the drawer. */
export function DevicesTable({
    devices, allDevices, networks, now, thresholds, showIp, latestPing, sortStatus, onSortStatusChange, onOpenDevice, emptyBecauseFilters,
}: {
    devices: RadioDevice[];
    allDevices: RadioDevice[];
    networks: RadioNetwork[];
    now: number;
    thresholds: Thresholds;
    showIp: boolean;
    latestPing: ReadonlyMap<string, PingResult>;
    sortStatus: DataTableSortStatus<RadioDevice>;
    onSortStatusChange: (s: DataTableSortStatus<RadioDevice>) => void;
    onOpenDevice: (uid: string) => void;
    emptyBecauseFilters: boolean;
}) {
    const { t } = useTranslation();
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState(25);
    const callsignOf = useMemo(() => new Map(allDevices.map((d) => [d.uid, d.callsign])), [allDevices]);

    const rows: Row[] = useMemo(() => devices.map((d) => {
        const age = ageSeconds(d.last_heard, now);
        return {
            ...d,
            age,
            health: healthOfAge(age, thresholds),
            networkName: clusterName(d.cluster, networks, t),
            lastPing: latestPing.get(d.uid),
        };
    }), [devices, now, thresholds, networks, t, latestPing]);

    const sorted = useMemo(() => {
        const dir = sortStatus.direction === 'asc' ? 1 : -1;
        const key = (r: Row): number | string => {
            switch (sortStatus.columnAccessor) {
                case 'kind': return r.kind;
                case 'network': return r.networkName.toLowerCase();
                case 'ip': return r.ip ?? '';
                case 'last_heard': return r.age ?? Number.MAX_SAFE_INTEGER;
                case 'battery': return r.battery ?? -1;
                case 'msg_rate_per_min': return r.msg_rate_per_min ?? -1;
                case 'connected_since': return r.connected_since ? -Date.parse(r.connected_since) : Number.MIN_SAFE_INTEGER;
                case 'reconnects_1h': return r.reconnects_1h;
                case 'last_ping': return pingSortKey(r.lastPing);
                case 'callsign':
                default: return r.callsign.toLowerCase();
            }
        };
        return [...rows].sort((a, b) => {
            const ka = key(a);
            const kb = key(b);
            if (ka < kb) { return -dir; }
            if (ka > kb) { return dir; }
            return a.callsign.localeCompare(b.callsign);
        });
    }, [rows, sortStatus]);

    // A narrower filter can leave the page past the end
    const pages = Math.max(1, Math.ceil(sorted.length / pageSize));
    useEffect(() => { if (page > pages) { setPage(1); } }, [page, pages]);
    const records = sorted.slice((page - 1) * pageSize, page * pageSize);

    return (
        <div id={TABLE_ANCHOR_ID} tabIndex={-1} aria-label={t('Device table')} role="region">
        <Panel p={0}>
            <DataTable<Row>
                {...PANEL_TABLE}
                highlightOnHover
                verticalSpacing="sm"
                idAccessor="uid"
                records={records}
                totalRecords={sorted.length}
                page={page}
                onPageChange={setPage}
                recordsPerPage={pageSize}
                recordsPerPageOptions={PAGE_SIZE_OPTIONS}
                onRecordsPerPageChange={(size) => { setPage(1); setPageSize(size); }}
                sortStatus={sortStatus as unknown as DataTableSortStatus<Row>}
                onSortStatusChange={(s) => onSortStatusChange(s as unknown as DataTableSortStatus<RadioDevice>)}
                minHeight={records.length === 0 ? 260 : undefined}
                noRecordsText=""
                emptyState={emptyBecauseFilters ? (
                    <EmptyState icon={<Filter20Regular />} title={t('No devices match these filters.')} />
                ) : (
                    <EmptyState icon={<CheckmarkCircle16Regular />} title={t('No devices to show.')} />
                )}
                columns={[
                    {
                        accessor: 'callsign',
                        title: t('Callsign'),
                        sortable: true,
                        render: (d) => (
                            <UnstyledButton className={classes.callsignButton} onClick={() => onOpenDevice(d.uid)} aria-label={t('Open {{callsign}}', { callsign: d.callsign, ...RAW })}>
                                <div className={classes.callsign}>{d.callsign}</div>
                                <Text size="xs" c="dimmed">{[d.platform, d.user].filter(Boolean).join(' · ') || '—'}</Text>
                            </UnstyledButton>
                        ),
                    },
                    {
                        accessor: 'kind',
                        title: t('Kind'),
                        sortable: true,
                        render: (d) => (
                            <Stack gap={2} align="flex-start">
                                <Badge size="sm" variant="light" color={KIND_COLOR[d.kind]}>{kindLabel(d.kind, t)}</Badge>
                                {d.relayed_by && (
                                    <Text size="xs" c="dimmed">{t('via {{gateway}}', { gateway: callsignOf.get(d.relayed_by) ?? d.relayed_by, ...RAW })}</Text>
                                )}
                                {d.relays.length > 0 && <Text size="xs" c="dimmed">{t('{{n}} relayed', { n: d.relays.length })}</Text>}
                            </Stack>
                        ),
                    },
                    {
                        accessor: 'network',
                        title: t('Network'),
                        sortable: true,
                        render: (d) => {
                            const net = d.network_id !== null ? networks.find((n) => n.id === d.network_id) : undefined;
                            return (
                                <Stack gap={0}>
                                    <Text size="sm">{d.networkName}</Text>
                                    {net && (net.cidr
                                        ? <Text size="xs" c="dimmed" className={classes.mono}>{net.cidr}</Text>
                                        : <Text size="xs" c="dimmed">{t('Range hidden')}</Text>)}
                                </Stack>
                            );
                        },
                    },
                    {
                        accessor: 'ip',
                        title: t('IP address'),
                        sortable: true,
                        hidden: !showIp,
                        render: (d) => <Text size="sm" className={classes.mono}>{d.relayed_by ? '—' : d.ip ?? '—'}</Text>,
                    },
                    {
                        accessor: 'last_heard',
                        title: t('Last heard'),
                        sortable: true,
                        render: (d) => (
                            <Group gap={6} wrap="nowrap">
                                <Text size="sm">{d.age === null ? t('Never') : t('{{age}} ago', { age: formatAge(d.age) })}</Text>
                                {d.health !== 'live' && <HealthBadge health={d.health} />}
                            </Group>
                        ),
                    },
                    {
                        accessor: 'battery',
                        title: t('Battery'),
                        sortable: true,
                        visibleMediaQuery: WIDE,
                        render: (d) => (d.battery === null ? '—' : `${d.battery}%`),
                    },
                    {
                        accessor: 'msg_rate_per_min',
                        title: t('Msg rate'),
                        sortable: true,
                        visibleMediaQuery: WIDE,
                        render: (d) => (d.msg_rate_per_min === null ? '—' : t('{{n}}/min', { n: Math.round(d.msg_rate_per_min * 10) / 10 })),
                    },
                    {
                        accessor: 'connected_since',
                        title: t('Connected for'),
                        sortable: true,
                        visibleMediaQuery: WIDE,
                        render: (d) => {
                            if (d.relayed_by) { return <Text size="sm" c="dimmed">{t('via gateway')}</Text>; }
                            const since = ageSeconds(d.connected_since, now);
                            return since === null ? '—' : formatAge(since);
                        },
                    },
                    {
                        accessor: 'reconnects_1h',
                        title: t('Reconnects (1 h)'),
                        sortable: true,
                        visibleMediaQuery: WIDE,
                        render: (d) => (d.relayed_by ? '—' : (
                            <Group gap={6} wrap="nowrap">
                                <Text size="sm">{d.reconnects_1h}</Text>
                                {isFlapping(d) && (
                                    <Badge size="sm" variant="light" color="orange" leftSection={<ArrowRepeatAll16Regular style={{ width: 12, height: 12 }} />}>
                                        {t('Flapping')}
                                    </Badge>
                                )}
                            </Group>
                        )),
                    },
                    {
                        accessor: 'last_ping',
                        title: t('Last ping'),
                        sortable: true,
                        render: (d) => {
                            if (!d.lastPing) { return <Text size="sm" c="dimmed">—</Text>; }
                            const v = pingView(d.lastPing, d.callsign, t);
                            return (
                                <Text size="sm" className={v.tone === 'ok' ? undefined : v.tone === 'warn' ? classes.toneWarn : classes.toneBad} title={v.detail}>
                                    {v.tone === 'warn' ? t('Sent data, no reply') : v.headline}
                                </Text>
                            );
                        },
                    },
                ]}
            />
        </Panel>
        </div>
    );
}

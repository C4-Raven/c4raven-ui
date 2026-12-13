import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    Alert,
    Button,
    Group,
    SegmentedControl,
    Select,
    Skeleton,
    Stack,
    Switch,
    TextInput,
    VisuallyHidden,
} from '@mantine/core';
import {
    ArrowClockwise20Regular,
    Communication20Regular,
    Dismiss20Regular,
    ErrorCircle20Regular,
    Eye20Regular,
    Info20Regular,
    Map20Regular,
    PlugDisconnected20Regular,
    Search20Regular,
    Table20Regular,
} from '@fluentui/react-icons';
import type { DataTableSortStatus } from 'mantine-datatable';
import { useTranslation } from 'react-i18next';
import { PageHeader, Panel, Section } from '../../components/ui';
import { isReadOnlyAdmin } from '../../adminAccess';
import { EmptyState } from '../ServerRequests/shared';
import { notifyFailure } from '../pageUtils';
import { radioErrorText } from './api';
import { DeviceDrawer } from './DeviceDrawer';
import { DEFAULT_SORT, DevicesTable, TABLE_ANCHOR_ID } from './DevicesTable';
import {
    clusterName,
    type DeviceFilters,
    deviceMatches,
    filtersActive,
    type HealthFilter,
    kindLabel,
    NO_FILTERS,
} from './helpers';
import { EMPTY_FORM, type EditorState, NETWORKS_SECTION_ID, NetworksSection } from './NetworksSection';
import { PingAllConfirm, PingAllProgress } from './PingAllParts';
import { RadioMapSlot } from './RadioMapSlot';
import { StatTiles } from './StatTiles';
import {
    CLUSTER_INTERNET,
    CLUSTER_UNMATCHED,
    DEFAULT_THRESHOLDS,
    DEVICE_KINDS,
    type RadioDevice,
    type RadioNetwork,
} from './types';
import { UpdatedAge } from './UpdatedAge';
import { usePingAll } from './usePingAll';
import { usePingLog } from './usePingLog';
import { useRadioData } from './useRadioData';
import { useFederationLayer } from './useFederationLayer';
import classes from './RadioNetwork.module.css';

const RAW = { interpolation: { escapeValue: false } } as const;
type View = 'map' | 'table';

/** Map on wide screens, the table below md. */
const initialView = (): View =>
    (typeof window !== 'undefined' && window.matchMedia?.('(min-width: 62em)').matches ? 'map' : 'table');

/** Shown in place of the page in TAK Server mode. */
export function RadioNetworkUnavailable() {
    const { t } = useTranslation();
    return (
        <>
            <PageHeader title={t('Network')} />
            <Alert variant="light" color="gray" icon={<Info20Regular />}>
                {t('The Network page isn’t available when Raven runs on top of a TAK Server: the TAK Server holds the device connections.')}
            </Alert>
        </>
    );
}

function ViewerNotice() {
    const { t } = useTranslation();
    if (!isReadOnlyAdmin()) { return null; }
    return (
        <Alert variant="light" color="gray" icon={<Eye20Regular />} mb="md">
            {t('You can look but not change anything. Networks can’t be edited, devices can’t be pinged or disconnected, and IP addresses and ranges are hidden.')}
        </Alert>
    );
}

function scrollToId(id: string) {
    const el = document.getElementById(id);
    el?.scrollIntoView?.({ block: 'start' });
    return el;
}

export default function RadioNetworkPage() {
    const { t } = useTranslation();
    const data = useRadioData();
    const pingLog = usePingLog();
    const pingAll = usePingAll(pingLog.record);
    const [filters, setFilters] = useState<DeviceFilters>(NO_FILTERS);
    const [view, setView] = useState<View>(initialView);
    const federationLayer = useFederationLayer();
    const [selectedUid, setSelectedUid] = useState<string | null>(null);
    const [editor, setEditor] = useState<EditorState>(null);
    const [confirmPingAll, setConfirmPingAll] = useState<RadioNetwork | null>(null);
    const [startingPingAll, setStartingPingAll] = useState(false);
    const [sortStatus, setSortStatus] = useState<DataTableSortStatus<RadioDevice>>(DEFAULT_SORT);
    const [announce, setAnnounce] = useState('');
    const lastSelected = useRef<RadioDevice | null>(null);

    const topology = data.topology;
    const networks = useMemo(() => data.networks?.networks ?? [], [data.networks]);
    const devices = useMemo(() => topology?.devices ?? [], [topology]);
    const thresholds = topology?.thresholds ?? DEFAULT_THRESHOLDS;
    const generated = topology ? Date.parse(topology.generated_at) : NaN;
    const now = Number.isNaN(generated) ? Date.now() : generated;
    const readOnly = isReadOnlyAdmin() || data.networks?.can_edit === false;
    const canEdit = !readOnly;

    const matched = useMemo(
        () => devices.filter((d) => deviceMatches(d, filters, { now, thresholds, networks, t })),
        [devices, filters, now, thresholds, networks, t],
    );
    const active = filtersActive(filters);
    const matchUids = useMemo(() => (active ? new Set(matched.map((d) => d.uid)) : null), [active, matched]);

    // The drawer keeps showing a device that dropped out of the latest answer
    const found = selectedUid ? devices.find((d) => d.uid === selectedUid) ?? null : null;
    if (found) { lastSelected.current = found; }
    const selected = selectedUid ? found ?? (lastSelected.current?.uid === selectedUid ? lastSelected.current : null) : null;

    // Bring the form into view when the map (or a tile) opens it
    useEffect(() => {
        if (!editor) { return; }
        const id = editor.mode === 'edit' ? `radio-net-row-${editor.id}` : NETWORKS_SECTION_ID;
        requestAnimationFrame(() => scrollToId(id));
    }, [editor]);

    const openNetworks = useCallback(() => {
        const el = scrollToId(NETWORKS_SECTION_ID);
        const heading = el?.querySelector('h2');
        if (heading) {
            heading.setAttribute('tabindex', '-1');
            heading.focus();
        }
    }, []);

    const setHealth = (health: HealthFilter) => setFilters((f) => ({ ...f, health }));

    const pingableIn = (n: RadioNetwork) =>
        devices.filter((d) => d.cluster === String(n.id) && d.can.tak_ping && !d.relayed_by).length;

    const askPingAll = useCallback((n: RadioNetwork) => setConfirmPingAll(n), []);
    const askPingAllById = useCallback((id: number) => {
        const n = networks.find((x) => x.id === id);
        if (n) { setConfirmPingAll(n); }
    }, [networks]);

    async function runPingAll() {
        if (!confirmPingAll) { return; }
        setStartingPingAll(true);
        try {
            await pingAll.start(confirmPingAll.id, confirmPingAll.name);
            setConfirmPingAll(null);
        } catch (err) {
            notifyFailure(t('Couldn’t start ping all'), radioErrorText(err, t));
        } finally {
            setStartingPingAll(false);
        }
    }

    const seeResults = () => {
        const run = pingAll.run;
        setView('table');
        setSortStatus({ columnAccessor: 'last_ping', direction: 'asc' } as DataTableSortStatus<RadioDevice>);
        if (run) { setFilters({ ...NO_FILTERS, network: String(run.networkId) }); }
        requestAnimationFrame(() => scrollToId(TABLE_ANCHOR_ID)?.focus());
    };

    const onEditNetwork = useCallback((id: number) => setEditor({ mode: 'edit', id, key: Date.now() }), []);
    const onAddRangeForIp = useCallback(
        (ip: string) => setEditor({ mode: 'add', initial: { ...EMPTY_FORM, cidr: ip }, key: Date.now() }),
        [],
    );
    // The skip link: the table exists only after the switch, so focus it on the next frame
    const showTable = useCallback(() => {
        setView('table');
        requestAnimationFrame(() => document.getElementById(TABLE_ANCHOR_ID)?.focus());
    }, []);

    if (data.notAvailable) { return <RadioNetworkUnavailable />; }

    const header = (
        <PageHeader
            title={t('Network')}
            description={t('Every device reaching this server, grouped by the radio network it comes from, and how recently each was heard.')}
            actions={<UpdatedAge updatedAt={data.updatedAt} failed={data.failed} />}
        />
    );

    if (data.loading) {
        return (
            <>
                {header}
                <ViewerNotice />
                <Stack gap="md" aria-busy="true" aria-label={t('Loading')}>
                    <Skeleton height={120} />
                    <Skeleton height={180} />
                    <Skeleton height={360} />
                </Stack>
            </>
        );
    }

    if (!topology && data.failed) {
        return (
            <>
                {header}
                <ViewerNotice />
                <Alert variant="light" color="red" icon={<ErrorCircle20Regular />} title={t('Couldn’t reach the radio network service')}>
                    {t('Raven keeps trying every 10 seconds.')}
                    <Group mt="sm">
                        <Button size="xs" variant="default" leftSection={<ArrowClockwise20Regular />} onClick={() => void data.reload()}>
                            {t('Try again')}
                        </Button>
                    </Group>
                </Alert>
            </>
        );
    }

    const summary = topology?.summary ?? { online_by_kind: { radio: 0, gateway: 0, relayed: 0, phone: 0 }, stale: 0, lost: 0, networks: networks.length };
    const radioSide = devices.some((d) => d.cluster !== CLUSTER_INTERNET);
    const networkOptions = [
        { value: 'all', label: t('All networks') },
        ...networks.map((n) => ({ value: String(n.id), label: n.name })),
        { value: CLUSTER_UNMATCHED, label: clusterName(CLUSTER_UNMATCHED, networks, t) },
        { value: CLUSTER_INTERNET, label: clusterName(CLUSTER_INTERNET, networks, t) },
    ];

    return (
        <>
            {header}
            <ViewerNotice />
            <VisuallyHidden role="status" aria-live="polite" aria-atomic="true" data-testid="page-status">{announce}</VisuallyHidden>

            {data.failed && (
                <Alert variant="light" color="red" icon={<ErrorCircle20Regular />} title={t('Couldn’t reach the radio network service')} mb="md">
                    {data.updatedAt !== null
                        ? t('Showing what was known at {{time}}. Raven keeps trying every 10 seconds.', { time: new Date(data.updatedAt).toLocaleTimeString(), ...RAW })
                        : t('Raven keeps trying every 10 seconds.')}
                </Alert>
            )}

            <StatTiles
                summary={summary}
                networkCount={networks.length}
                health={filters.health}
                onHealth={setHealth}
                onNetworks={openNetworks}
            />

            <NetworksSection
                networks={networks}
                canEdit={canEdit}
                editor={editor}
                setEditor={setEditor}
                onChanged={() => void data.reload()}
                filterNetwork={filters.network}
                onFilterNetwork={(network) => setFilters((f) => ({ ...f, network }))}
                onPingAll={askPingAll}
                pingAllBusy={pingAll.running}
            />

            <Section
                divider
                title={t('Devices')}
                description={t('{{n}} known. Live: heard in the last minute. Stale: 1–10 min. Lost: over 10 min.', { n: devices.length })}
            >
                {networks.length === 0 && devices.length > 0 && (
                    <Alert variant="light" color="teal" icon={<Communication20Regular />} title={t('Radio users may be hiding under Internet & cellular')} mb="md">
                        {t('Phones on an IP radio connect with a certificate, just like phones on 4G. Add your radios’ address range above to see them under their radio network.')}
                    </Alert>
                )}
                {networks.length > 0 && !radioSide && (
                    <Alert variant="light" color="gray" icon={<Info20Regular />} title={t('No radios connected right now')} mb="md">
                        {t('Your radio networks are set up, but nothing is connecting from them, from a gateway or on the radio port (8088). Check the radio gateway is running and points at this server.')}
                    </Alert>
                )}
                {topology?.truncated && (
                    <Alert variant="light" color="blue" icon={<Info20Regular />} mb="md">
                        {t('Showing the 1000 most recently heard devices. Use the search to find others.')}
                    </Alert>
                )}

                {devices.length === 0 ? (
                    <Panel p="lg">
                        <EmptyState
                            icon={<PlugDisconnected20Regular />}
                            title={t('No devices connected')}
                            description={t('Devices show up here when they connect: phones with a certificate on port {{tls}}, radios and radio gateways on the plain radio port {{tcp}} (radios can’t use certificates). Relayed devices appear behind their gateway once it forwards their positions.', {
                                tls: topology?.server.tls_port ?? 8089,
                                tcp: topology?.server.tcp_port ?? 8088,
                            })}
                        />
                    </Panel>
                ) : (
                    <>
                        <div className={classes.toolbar} role="search" aria-label={t('Find devices')}>
                            <SegmentedControl
                                aria-label={t('View')}
                                value={view}
                                onChange={(v) => setView(v as View)}
                                data={[
                                    { value: 'map', label: <Group gap={6} wrap="nowrap"><Map20Regular style={{ width: 16, height: 16 }} />{t('Map')}</Group> },
                                    { value: 'table', label: <Group gap={6} wrap="nowrap"><Table20Regular style={{ width: 16, height: 16 }} />{t('Table')}</Group> },
                                ]}
                            />
                            <TextInput
                                className={classes.search}
                                leftSection={<Search20Regular style={{ width: 16, height: 16 }} />}
                                placeholder={readOnly ? t('Search callsign, user, platform, network') : t('Search callsign, user, network, IP')}
                                aria-label={t('Search devices')}
                                value={filters.query}
                                onChange={(e) => {
                                    const query = e.currentTarget.value;
                                    setFilters((f) => ({ ...f, query }));
                                }}
                            />
                            <Select
                                aria-label={t('Health')}
                                w={160}
                                allowDeselect={false}
                                value={filters.health}
                                onChange={(v) => setHealth((v as HealthFilter) ?? 'all')}
                                data={[
                                    { value: 'all', label: t('Any health') },
                                    { value: 'problems', label: t('Stale or lost') },
                                    { value: 'live', label: t('Live') },
                                    { value: 'stale', label: t('Stale') },
                                    { value: 'lost', label: t('Lost') },
                                ]}
                            />
                            <Select
                                aria-label={t('Kind')}
                                w={140}
                                allowDeselect={false}
                                value={filters.kind}
                                onChange={(v) => setFilters((f) => ({ ...f, kind: (v as DeviceFilters['kind']) ?? 'all' }))}
                                data={[
                                    { value: 'all', label: t('All kinds') },
                                    ...DEVICE_KINDS.map((k) => ({ value: k, label: kindLabel(k, t) })),
                                ]}
                            />
                            <Select
                                aria-label={t('Network')}
                                w={220}
                                allowDeselect={false}
                                value={filters.network}
                                onChange={(v) => setFilters((f) => ({ ...f, network: v ?? 'all' }))}
                                data={networkOptions}
                            />
                            {view === 'map' && (
                                <Switch
                                    label={t('Federation')}
                                    aria-describedby="rm-federation-help"
                                    checked={federationLayer.on}
                                    onChange={(e) => federationLayer.setOn(e.currentTarget.checked)}
                                />
                            )}
                            <VisuallyHidden id="rm-federation-help">{t('Adds each federated server to the map as a connection, with the users heard on it')}</VisuallyHidden>
                            {active && (
                                <Button variant="subtle" color="gray" leftSection={<Dismiss20Regular />} onClick={() => setFilters(NO_FILTERS)}>
                                    {t('Clear filters')}
                                </Button>
                            )}
                        </div>

                        {pingAll.run && (
                            <PingAllProgress
                                run={pingAll.run}
                                onCancel={() => void pingAll.cancel()}
                                onDismiss={pingAll.dismiss}
                                onSeeResults={seeResults}
                                announce={setAnnounce}
                            />
                        )}

                        {view === 'map' ? (
                            <RadioMapSlot
                                devices={devices}
                                networks={networks}
                                server={topology?.server}
                                thresholds={thresholds}
                                now={now}
                                matchUids={matchUids}
                                healthFilter={filters.health}
                                searchKey={filters.query.trim()}
                                canEdit={canEdit}
                                selectedUid={selectedUid}
                                tableAnchorId={TABLE_ANCHOR_ID}
                                onShowTable={showTable}
                                onOpenDevice={setSelectedUid}
                                onEditNetwork={onEditNetwork}
                                onAddRangeForIp={onAddRangeForIp}
                                onPingAll={askPingAllById}
                                federation={federationLayer.routes}
                                federationError={federationLayer.error}
                                federatedDevices={topology?.federated ?? null}
                            />
                        ) : (
                            <DevicesTable
                                devices={matched}
                                allDevices={devices}
                                networks={networks}
                                now={now}
                                thresholds={thresholds}
                                showIp={!readOnly}
                                latestPing={pingLog.latest}
                                sortStatus={sortStatus}
                                onSortStatusChange={setSortStatus}
                                onOpenDevice={setSelectedUid}
                                emptyBecauseFilters={active}
                            />
                        )}
                    </>
                )}
            </Section>

            <DeviceDrawer
                device={selected}
                devices={devices}
                networks={networks}
                now={now}
                thresholds={thresholds}
                ports={topology?.server ?? null}
                icmpAvailable={topology?.icmp_available ?? false}
                readOnly={readOnly}
                pingLog={pingLog}
                pingAllBusy={pingAll.running}
                onClose={() => setSelectedUid(null)}
                onOpenDevice={setSelectedUid}
                onPingAll={askPingAll}
                onDisconnected={() => void data.reload()}
            />

            <PingAllConfirm
                network={confirmPingAll}
                count={confirmPingAll ? pingableIn(confirmPingAll) : 0}
                busy={startingPingAll}
                onCancel={() => setConfirmPingAll(null)}
                onConfirm={() => void runPingAll()}
            />
        </>
    );
}

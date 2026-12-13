import { useEffect, useState } from 'react';
import {
    ActionIcon,
    Alert,
    Anchor,
    Badge,
    Button,
    Divider,
    Drawer,
    Group,
    Loader,
    Modal,
    SegmentedControl,
    Stack,
    Text,
    Tooltip,
    VisuallyHidden,
} from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import {
    ArrowRepeatAll16Regular,
    CheckmarkCircle20Regular,
    Communication20Regular,
    Copy20Regular,
    DismissCircle20Regular,
    Live20Regular,
    Phone20Regular,
    PlugDisconnected20Regular,
    Radar20Regular,
    Router20Regular,
    Warning20Regular,
} from '@fluentui/react-icons';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { ReadOnlyTip } from '../../components/ReadOnlyTip';
import { notifyFailure, notifySuccess } from '../pageUtils';
import { apiErrorOf, disconnectDevice, pingDevice, radioErrorText } from './api';
import { HealthBadge } from './DevicesTable';
import { clusterName, KIND_COLOR, kindLabel, pingView, relayedBy } from './helpers';
import type { PingLog } from './usePingLog';
import {
    ageSeconds,
    CLUSTER_INTERNET,
    type DeviceKind,
    formatAge,
    healthOfAge,
    isFlapping,
    type PingMethod,
    type RadioDevice,
    type RadioNetwork,
    type ServerPorts,
    type Thresholds,
} from './types';
import classes from './RadioNetwork.module.css';

const RAW = { interpolation: { escapeValue: false } } as const;

export const KIND_ICON: Record<DeviceKind, typeof Phone20Regular> = {
    radio: Communication20Regular,
    gateway: Router20Regular,
    relayed: Live20Regular,
    phone: Phone20Regular,
};

const isBridged = (d: RadioDevice) => /meshtastic|dmr/i.test(d.platform ?? '');

/** Why a TAK ping can't be sent to this device, or null when it can. */
export function takDisabledReason(d: RadioDevice, t: TFunction): string | null {
    if (d.can.tak_ping) { return null; }
    if (d.cluster === CLUSTER_INTERNET) { return t('Ping is for radios. This device is on the internet or cellular: if it’s connected, it’s talking to the server.'); }
    if (isBridged(d)) { return t('Meshtastic and DMR radios can’t answer a TAK ping. Ping their gateway instead.'); }
    if (d.transport === 'udp') { return t('This device sends over UDP, so there is no connection to ping over.'); }
    return t('This device isn’t connected right now, so a TAK ping can’t reach it.');
}

/** Why an ICMP ping can't be sent, or null when it can. */
export function icmpDisabledReason(d: RadioDevice, icmpAvailable: boolean, t: TFunction): string | null {
    if (d.cluster === CLUSTER_INTERNET) { return t('Ping is for radios. This device is on the internet or cellular: if it’s connected, it’s talking to the server.'); }
    if (d.relayed_by) { return t('This device has no address of its own: its reports arrive over its gateway’s connection.'); }
    if (!icmpAvailable) { return t('This server isn’t allowed to send ICMP pings. Use TAK ping instead.'); }
    if (!d.can.icmp_ping) { return t('Raven has no address for this device, so it can’t be pinged.'); }
    return null;
}

/** Seconds left until `until` (ms epoch), ticking each second while above zero. */
function useCountdown(until: number): number {
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        setNow(Date.now());
        if (until <= Date.now()) { return undefined; }
        const id = setInterval(() => {
            const at = Date.now();
            setNow(at);
            if (at >= until) { clearInterval(id); }
        }, 250);
        return () => clearInterval(id);
    }, [until]);
    return Math.max(0, Math.ceil((until - now) / 1000));
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
    return (
        <>
            <dt>{label}</dt>
            <dd>{children}</dd>
        </>
    );
}

export interface DeviceDrawerProps {
    /** The device shown; null closes the drawer. */
    device: RadioDevice | null;
    devices: RadioDevice[];
    networks: RadioNetwork[];
    now: number;
    thresholds: Thresholds;
    ports: ServerPorts | null;
    icmpAvailable: boolean;
    readOnly: boolean;
    pingLog: PingLog;
    pingAllBusy: boolean;
    onClose: () => void;
    onOpenDevice: (uid: string) => void;
    onPingAll: (network: RadioNetwork) => void;
    onDisconnected: () => void;
}

/** One device's connection, details, reachability check and disconnect. */
export function DeviceDrawer({
    device, devices, networks, now, thresholds, ports, icmpAvailable, readOnly, pingLog, pingAllBusy,
    onClose, onOpenDevice, onPingAll, onDisconnected,
}: DeviceDrawerProps) {
    const { t } = useTranslation();
    const isPhone = useMediaQuery('(max-width: 48em)') ?? false;
    const [method, setMethod] = useState<PingMethod>('tak');
    const [busy, setBusy] = useState(false);
    const [pingError, setPingError] = useState<string | null>(null);
    const [icmpDown, setIcmpDown] = useState(false);
    const [announce, setAnnounce] = useState('');
    const [confirmDisconnect, setConfirmDisconnect] = useState(false);
    const [disconnecting, setDisconnecting] = useState(false);
    const uid = device?.uid ?? '';
    const cooldown = useCountdown(pingLog.cooldownUntil(uid));

    // A new device: start from the method it can use and forget the last device's messages
    useEffect(() => {
        if (!device) { return; }
        setMethod(!device.can.tak_ping && device.can.icmp_ping && !device.relayed_by ? 'icmp' : 'tak');
        setPingError(null);
        setAnnounce('');
        setConfirmDisconnect(false);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [device?.uid]);

    if (!device) {
        return <Drawer opened={false} onClose={onClose} position="right" withCloseButton={false}>{null}</Drawer>;
    }

    const d = device;
    const byUid = new Map(devices.map((x) => [x.uid, x]));
    const gateway = d.relayed_by ? byUid.get(d.relayed_by) ?? null : null;
    const gatewayName = gateway?.callsign ?? d.relayed_by ?? '';
    const relayed = d.kind === 'gateway' || d.relays.length > 0 ? relayedBy(d, devices) : [];
    const network = d.network_id !== null ? networks.find((n) => n.id === d.network_id) ?? null : null;
    const age = ageSeconds(d.last_heard, now);
    const health = healthOfAge(age, thresholds);
    const KindIcon = KIND_ICON[d.kind];
    const results = pingLog.results(d.uid);
    const icmpOk = icmpAvailable && !icmpDown;
    const reason = method === 'tak' ? takDisabledReason(d, t) : icmpDisabledReason(d, icmpOk, t);
    const cannotPing = readOnly || reason !== null;
    const coolingDown = cooldown > 0;

    // Disconnecting a relayed device means disconnecting its gateway
    const target = d.relayed_by ? gateway : d;
    const targetRelays = target ? relayedBy(target, devices).length : 0;

    async function ping() {
        if (cannotPing || coolingDown || busy) { return; }
        setBusy(true);
        setPingError(null);
        try {
            const result = await pingDevice(d.uid, method);
            pingLog.record(d.uid, result);
            pingLog.startCooldown(d.uid);
            setAnnounce(pingView(result, d.callsign, t).announce);
        } catch (err) {
            const { status, body } = apiErrorOf(err);
            if (status === 429) {
                const wait = body?.retry_after_s ?? 15;
                pingLog.startCooldown(d.uid, wait);
                const text = t('Too many pings. You can ping {{callsign}} again in {{n}} s.', { callsign: d.callsign, n: wait, ...RAW });
                setPingError(text);
                setAnnounce(text);
            } else {
                if (status === 503 && body?.error === 'icmp_unavailable') { setIcmpDown(true); }
                const text = radioErrorText(err, t);
                setPingError(text);
                setAnnounce(t('Ping to {{callsign}} failed: {{reason}}', { callsign: d.callsign, reason: text, ...RAW }));
            }
        } finally {
            setBusy(false);
        }
    }

    async function copyIp() {
        if (!d.ip) { return; }
        try {
            await navigator.clipboard.writeText(d.ip);
            notifySuccess(t('Copied {{ip}}', { ip: d.ip, ...RAW }));
        } catch {
            notifyFailure(t('Couldn’t copy the address'), t('Your browser blocked the clipboard. Select the address and copy it by hand.'));
        }
    }

    async function disconnect() {
        if (!target) { return; }
        setDisconnecting(true);
        try {
            const { dropped } = await disconnectDevice(target.uid);
            const others = dropped.filter((u) => u !== target.uid).length;
            notifySuccess(others > 0
                ? t('Disconnected {{callsign}}. {{n}} relayed devices dropped off too.', { callsign: target.callsign, n: others, ...RAW })
                : t('Disconnected {{callsign}}.', { callsign: target.callsign, ...RAW }));
            setConfirmDisconnect(false);
            onDisconnected();
        } catch (err) {
            notifyFailure(t('Couldn’t disconnect {{callsign}}', { callsign: target.callsign, ...RAW }), radioErrorText(err, t));
        } finally {
            setDisconnecting(false);
        }
    }

    let howConnects: React.ReactNode;
    if (d.relayed_by) {
        howConnects = (
            <>
                {t('Relayed by')}{' '}
                {gateway
                    ? <Anchor component="button" type="button" size="sm" onClick={() => onOpenDevice(gateway.uid)}>{gateway.callsign}</Anchor>
                    : gatewayName}
            </>
        );
    } else if (d.transport === 'tls') {
        howConnects = t('Certificate, TLS port {{port}}', { port: ports?.tls_port ?? 8089 });
    } else if (d.transport === 'tcp') {
        howConnects = t('Radio port {{port}} (plain TCP)', { port: ports?.tcp_port ?? 8088 });
    } else if (d.transport === 'udp') {
        howConnects = t('UDP (plain, no connection)');
    } else {
        howConnects = t('Not connected now');
    }

    const since = ageSeconds(d.connected_since, now);
    const heardAt = d.last_heard ? new Date(d.last_heard) : null;
    const pingButtonLabel = busy
        ? t('Pinging…')
        : coolingDown ? t('Ping again in {{n}} s', { n: cooldown }) : t('Ping');

    return (
        <Drawer
            opened
            onClose={onClose}
            position="right"
            size={isPhone ? '100%' : 460}
            transitionProps={{ duration: 0 }}
            classNames={{ content: classes.drawerContent, title: classes.drawerTitle }}
            title={d.callsign}
        >
            <VisuallyHidden role="status" aria-live="polite" aria-atomic="true">{announce}</VisuallyHidden>

            <Group gap="sm" wrap="nowrap" align="center" mb="md">
                <span className={classes.kindTile} style={{ '--kind-color': `var(--mantine-color-${KIND_COLOR[d.kind]}-filled)` } as React.CSSProperties} aria-hidden>
                    <KindIcon />
                </span>
                <Group gap={6}>
                    <HealthBadge health={health} age={age} />
                    <Badge size="sm" variant="light" color={KIND_COLOR[d.kind]}>{kindLabel(d.kind, t)}</Badge>
                    {isFlapping(d) && (
                        <Badge size="sm" variant="light" color="orange" leftSection={<ArrowRepeatAll16Regular style={{ width: 12, height: 12 }} />}>
                            {t('Flapping')}
                        </Badge>
                    )}
                </Group>
            </Group>

            <div className={classes.drawerSectionLabel}>{t('Connection')}</div>
            <dl className={classes.facts}>
                <Fact label={t('How it connects')}>{howConnects}</Fact>
                <Fact label={t('Network')}>
                    {clusterName(d.cluster, networks, t)}
                    {network?.cidr && <> <span className={classes.mono}>{network.cidr}</span></>}
                </Fact>
                {!readOnly && (
                    <Fact label={t('IP address')}>
                        {d.relayed_by
                            ? t('None of its own (uses {{gateway}})', { gateway: gatewayName, ...RAW })
                            : d.ip
                                ? (
                                    <Group gap={4} wrap="nowrap">
                                        <span className={classes.mono}>{d.ip}</span>
                                        <Tooltip label={t('Copy IP')}>
                                            <ActionIcon size="sm" variant="subtle" color="gray" aria-label={t('Copy IP')} onClick={() => void copyIp()}>
                                                <Copy20Regular style={{ width: 16, height: 16 }} />
                                            </ActionIcon>
                                        </Tooltip>
                                    </Group>
                                )
                                : '—'}
                    </Fact>
                )}
                <Fact label={t('Last heard')}>
                    {age === null ? t('Never') : t('{{age}} ago', { age: formatAge(age) })}
                    {heardAt && <Text span size="sm" c="dimmed"> ({heardAt.toLocaleTimeString()})</Text>}
                </Fact>
                <Fact label={t('Connected for')}>
                    {d.relayed_by
                        ? t('rides {{gateway}}’s connection', { gateway: gatewayName, ...RAW })
                        : since === null ? t('Not connected now') : formatAge(since)}
                </Fact>
                <Fact label={t('Reconnects, last hour')}>
                    {d.relayed_by ? '—' : (
                        <>
                            {d.reconnects_1h}
                            {isFlapping(d) && <Text span size="sm" className={classes.toneWarn}> · {t('Flapping')}</Text>}
                        </>
                    )}
                </Fact>
                <Fact label={t('Message rate')}>
                    {d.msg_rate_per_min === null ? '—' : t('{{n}} per min', { n: Math.round(d.msg_rate_per_min * 10) / 10 })}
                </Fact>
            </dl>

            <Divider my="md" />
            <div className={classes.drawerSectionLabel}>{t('Device')}</div>
            <dl className={classes.facts}>
                <Fact label={t('Platform')}>{d.platform ?? '—'}</Fact>
                <Fact label={t('User')}>{d.user ?? t('No user account')}</Fact>
                <Fact label={t('Battery')}>{d.battery === null ? t('Not reported') : `${d.battery}%`}</Fact>
                <Fact label={t('Position')}>
                    {d.position
                        ? (
                            <span className={classes.mono}>
                                {d.position.lat.toFixed(5)}, {d.position.lon.toFixed(5)}
                                {d.position.hae !== null && ` ${Math.round(d.position.hae)} m`}
                            </span>
                        )
                        : t('Not reported')}
                </Fact>
                <Fact label={t('Routed to partners')}>
                    {d.partners.length > 0
                        ? <Group gap={4}>{d.partners.map((p) => <Badge key={p.id} size="sm" variant="light" color="indigo">{p.name}</Badge>)}</Group>
                        : t('Not shared with any federation partner')}
                </Fact>
            </dl>

            {relayed.length > 0 && (
                <>
                    <Divider my="md" />
                    <div className={classes.drawerSectionLabel}>{t('Relayed devices ({{n}})', { n: relayed.length })}</div>
                    <Stack gap={0}>
                        {relayed.map((r) => {
                            const rAge = ageSeconds(r.last_heard, now);
                            return (
                                <button type="button" key={r.uid} className={classes.relayedButton} onClick={() => onOpenDevice(r.uid)}>
                                    <span>{r.callsign}</span>
                                    <HealthBadge health={healthOfAge(rAge, thresholds)} age={rAge} />
                                </button>
                            );
                        })}
                    </Stack>
                </>
            )}

            <Divider my="md" />
            <div className={classes.drawerSectionLabel}>{t('Reachability check')}</div>
            <Stack gap="sm">
                <SegmentedControl
                    aria-label={t('Ping method')}
                    value={method}
                    onChange={(v) => { setMethod(v as PingMethod); setPingError(null); }}
                    data={[
                        { value: 'tak', label: t('TAK ping') },
                        { value: 'icmp', label: t('ICMP ping') },
                    ]}
                    style={{ alignSelf: 'flex-start' }}
                />
                <Text size="sm">
                    {method === 'tak'
                        ? (d.relayed_by
                            ? t('Sends a TAK ping over {{gateway}}’s live connection and times the reply. Works over any link. The radio hop between the gateway and this device isn’t included.', { gateway: gatewayName, ...RAW })
                            : t('Sends a TAK ping over the device’s live connection and times the reply. Works over any link.'))
                        : (
                            <>
                                {d.ip
                                    ? t('Pings {{ip}} from the server: 3 packets.', { ip: d.ip, ...RAW })
                                    : t('Pings its IP address from the server: 3 packets.')}
                                {d.cluster === CLUSTER_INTERNET && d.transport === 'tls' && ` ${t('Phones on mobile data usually sit behind the carrier’s firewall, so no reply doesn’t mean the phone is gone.')}`}
                            </>
                        )}
                </Text>
                {reason && !readOnly && <Text size="sm" c="dimmed" data-testid="ping-disabled-reason">{reason}</Text>}
                <Alert variant="light" color="yellow" icon={<Warning20Regular />} p="xs" role="note">
                    <Text size="sm">{t('Every ping uses airtime. On narrow radio links keep checks occasional. Limited to one ping per device every 15 seconds.')}</Text>
                </Alert>
                <Group gap="sm">
                    <ReadOnlyTip>
                        <Button
                            // Not `loading`/`disabled` while busy or cooling down: that would drop keyboard focus
                            leftSection={busy ? <Loader size={16} color="currentColor" /> : coolingDown ? undefined : <Radar20Regular />}
                            disabled={cannotPing}
                            aria-disabled={busy || coolingDown || undefined}
                            aria-busy={busy || undefined}
                            data-cooldown={busy || coolingDown || undefined}
                            className={classes.coolingButton}
                            onClick={() => void ping()}
                        >
                            {pingButtonLabel}
                        </Button>
                    </ReadOnlyTip>
                    {network && (
                        <ReadOnlyTip>
                            <Button variant="subtle" disabled={readOnly || pingAllBusy} onClick={() => onPingAll(network)}>
                                {t('Ping all in {{name}}', { name: network.name, ...RAW })}
                            </Button>
                        </ReadOnlyTip>
                    )}
                </Group>
                {pingError && <Text size="sm" className={classes.toneBad} role="alert">{pingError}</Text>}
                {results.length > 0 && (
                    <div className={classes.panelish} data-testid="ping-results">
                        {results.map((r) => {
                            const v = pingView(r, d.callsign, t);
                            const Icon = v.tone === 'ok' ? CheckmarkCircle20Regular : v.tone === 'warn' ? Warning20Regular : DismissCircle20Regular;
                            const color = v.tone === 'ok' ? 'var(--mantine-color-green-text)' : v.tone === 'warn' ? 'var(--mantine-color-orange-text)' : 'var(--mantine-color-red-text)';
                            return (
                                <div key={`${r.at}-${r.method}`} className={classes.pingRow} data-tone={v.tone}>
                                    <Icon style={{ color }} aria-hidden />
                                    <div style={{ flex: 1, minWidth: 0 }}>
                                        <Text size="sm">
                                            <Text span fw={700} size="md">{v.headline}</Text>{' '}
                                            <Text span size="sm" c="dimmed">{v.method}</Text>
                                        </Text>
                                        <Text size="xs" c={v.tone === 'warn' ? undefined : 'dimmed'} className={v.tone === 'warn' ? classes.toneWarn : undefined}>{v.detail}</Text>
                                    </div>
                                    <Text size="xs" c="dimmed">{new Date(r.at).toLocaleTimeString()}</Text>
                                </div>
                            );
                        })}
                    </div>
                )}
            </Stack>

            <div className={classes.drawerFooter}>
                {!readOnly && d.ip && !d.relayed_by ? (
                    <Button variant="default" leftSection={<Copy20Regular />} onClick={() => void copyIp()}>{t('Copy IP')}</Button>
                ) : <span />}
                <ReadOnlyTip>
                    <Button
                        variant="outline"
                        color="red"
                        leftSection={<PlugDisconnected20Regular />}
                        disabled={readOnly || !target || !target.can.disconnect}
                        onClick={() => setConfirmDisconnect(true)}
                    >
                        {d.relayed_by ? t('Disconnect gateway {{gateway}}', { gateway: gatewayName, ...RAW }) : t('Disconnect')}
                    </Button>
                </ReadOnlyTip>
            </div>

            <Modal
                opened={confirmDisconnect && !!target}
                onClose={() => setConfirmDisconnect(false)}
                title={t('Disconnect {{callsign}}?', { callsign: target?.callsign ?? '', ...RAW })}
            >
                <Stack gap="sm">
                    <Text size="sm">
                        {t('Raven closes its connection now.')}
                        {targetRelays > 0 && ` ${t('The {{n}} devices it relays drop off too.', { n: targetRelays })}`}
                        {' '}
                        {t('Most devices reconnect on their own within a minute, so this is for clearing a stuck connection, not for blocking someone.')}
                    </Text>
                    <Alert variant="light" color="yellow" icon={<Warning20Regular />}>
                        {t('To keep a device off, revoke its certificate or disable its user.')}
                    </Alert>
                    <Group justify="flex-end" gap="xs">
                        <Button variant="default" onClick={() => setConfirmDisconnect(false)}>{t('Cancel')}</Button>
                        <Button color="red" loading={disconnecting} leftSection={<PlugDisconnected20Regular />} onClick={() => void disconnect()}>
                            {t('Disconnect')}
                        </Button>
                    </Group>
                </Stack>
            </Modal>
        </Drawer>
    );
}

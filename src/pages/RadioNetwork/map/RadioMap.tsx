/**
 * The Radio network page's map: this server in the middle, a dashed cluster box per
 * radio network (plus "Radio port, no matching network" and "Internet & cellular")
 * in two stacks either side, gateways fanning out to the devices they relay, and a
 * health-styled line wherever there is a real hop. With the Federation layer on, each
 * partner server gets a box of its own in the same stacks, holding the devices heard
 * from it (read-only cards: they aren't ours to ping or edit). Same look as the Federation Hub
 * connection map (FederationPolicyDiagram) and "Who Can See Whom" (UserVisibilityDiagram):
 * dot-grid board, 172x52 cards with a tinted icon tile, zoom group with the %, legend.
 *
 * Geometry comes from ./radioMapLayout and is memoised on structure only, so the
 * 10 s poll re-renders cards (ages) without re-running the layout.
 */
import React, { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ActionIcon, Box, Button, Drawer, Group, Stack, Text, TextInput, Tooltip, UnstyledButton } from '@mantine/core';
import {
    Add20Regular,
    ArrowRepeatAll16Regular,
    ArrowMinimize16Regular,
    Battery120Regular,
    CheckmarkCircle12Regular,
    ChevronDown16Regular,
    ChevronRight16Regular,
    Clock12Regular,
    Communication20Regular,
    Edit20Regular,
    Globe20Regular,
    Live20Regular,
    Organization20Regular,
    Phone20Regular,
    PlugDisconnected20Regular,
    Radar20Regular,
    Router20Regular,
    ServerLink20Regular,
    ScaleFit20Regular,
    Search20Regular,
    Warning12Regular,
    ZoomIn20Regular,
    ZoomOut20Regular,
} from '@fluentui/react-icons';
import { t } from 'i18next';
import { fitView, type XY } from '../../../components/federationMap';
import { READ_ONLY_LABEL } from '../../../components/ReadOnlyTip';
import type { UserRoutes } from '../../FederationHub/routing/types';
import { isRemoteUid, partnerClusters, type PartnerCluster, type RemoteDevice } from './partnerClusters';
import {
    ageSeconds,
    CLUSTER_UNMATCHED,
    DEFAULT_THRESHOLDS,
    formatAge,
    healthOfAge,
    isFlapping,
    isLowBattery,
    networkClusterId,
    type DeviceKind,
    type FederatedDevice,
    type Health,
    type RadioDevice,
    type RadioNetwork,
    type RadioType,
    type ServerPorts,
    type Thresholds,
} from '../types';
import { healthPasses, type HealthFilter } from '../helpers';
import {
    ATTENTION_GAP,
    ATTENTION_ROW_H,
    ATTENTION_ROWS,
    CARD_H,
    CARD_W,
    cardDims,
    cardPositions,
    type CardDims,
    COMPACT_EXIT_ZOOM,
    COMPACT_ZOOM,
    HEADER_H,
    SERVER_ROW_H,
    SUMMARY_CHIPS_H,
    SUMMARY_KIND_H,
    layoutMap,
    MORE_H,
    relayPath,
    structureKey,
    trunkPath,
    type ClusterLayout,
    type LayoutDevice,
    type LayoutOptions,
    type MapLayout,
    type NavItem,
} from './radioMapLayout';
import './radioMap.css';

export interface RadioMapProps {
    devices: RadioDevice[];
    networks: RadioNetwork[];
    server?: ServerPorts;
    thresholds?: Thresholds;
    /** ms epoch ages are measured from: the time of the last poll, not a 1 s ticker. */
    now: number;
    /** Devices passing the search and filters; null = nothing active (nothing dimmed). */
    matchUids: ReadonlySet<string> | null;
    /**
     * The page's health filter. Partner devices aren't in matchUids (the page filters our
     * devices only): the map applies this filter and the search to them itself, while the kind
     * and network filters (which partner devices have no value for) leave them undimmed.
     */
    healthFilter?: HealthFilter;
    /** Trimmed search text; non-empty opens clusters and families holding a match and frames them. */
    searchKey: string;
    /** False for read-only admins: ranges hidden, edit / add / ping-all disabled. */
    canEdit: boolean;
    selectedUid?: string | null;
    /** Id of the device table (or its section) the "Skip the map" link jumps to. */
    tableAnchorId?: string;
    /** Called by the skip link before focus moves to the table (switch the view to Table). */
    onShowTable?: () => void;
    onOpenDevice: (uid: string) => void;
    onEditNetwork: (id: number) => void;
    onAddRangeForIp: (ip: string) => void;
    onPingAll: (networkId: number) => void;
    /**
     * Users routing (GET /api/fedhub/user_routes): partner names and connection state for
     * the partner server boxes. undefined = the Federation layer is off (no partner boxes);
     * null = on but not loaded (boxes drawn from the devices' server names, state unknown).
     */
    federation?: UserRoutes | null;
    /** Why Users routing couldn't be loaded (a line under the map). */
    federationError?: string | null;
    /** Devices on the partner servers (topology.federated), drawn in their server's box. */
    federatedDevices?: FederatedDevice[] | null;
}

const BOARD_HEIGHT = 640;
const MIN_ZOOM = 0.15;
const MAX_ZOOM = 2.5;
/** Fit never enlarges past 100%. */
const FIT_MAX_ZOOM = 1;
/** Room for the legend and zoom controls along the bottom edge. */
const FIT_INSETS = { top: 36, right: 30, bottom: 70, left: 30 };
/** Extra room the line layer keeps round the boxes. */
const LAYER_PAD = 60;
/** Opacity of anything outside the current search, filter or hovered family. */
export const DIM_OPACITY = 0.3;

// ---- Health styling ----------------------------------------------------------
// Solid / dashed / dotted as on the federation map, plus per-scheme colours
// (radioMap.css) that keep 3:1 on the board in light and dark.

export const HEALTH_STROKE: Record<Health, { color: string; dash: string | undefined }> = {
    live: { color: 'var(--rm-live, var(--mantine-color-green-8))', dash: undefined },
    stale: { color: 'var(--rm-stale, var(--mantine-color-orange-8))', dash: '6 5' },
    lost: { color: 'var(--rm-lost, var(--mantine-color-red-8))', dash: '2 5' },
};
/** One character per health, for the cheap "did any health change" signature. */
const HEALTH_CHAR: Record<Health, string> = { live: 'L', stale: 'S', lost: 'X' };
const NO_DEVICES_STROKE = { color: 'var(--raven-border-strong)', dash: '2 5' };

function healthWord(h: Health): string {
    if (h === 'live') { return t('Live'); }
    return h === 'stale' ? t('Stale') : t('Lost');
}

function HealthIcon({ health }: { health: Health }) {
    const style = { color: HEALTH_STROKE[health].color, flexShrink: 0, display: 'inline-flex' } as const;
    if (health === 'live') { return <span aria-hidden style={style}><CheckmarkCircle12Regular /></span>; }
    if (health === 'stale') { return <span aria-hidden style={style}><Clock12Regular /></span>; }
    return <span aria-hidden style={style}><Warning12Regular /></span>;
}

// ---- Kinds -------------------------------------------------------------------

const KIND_TONE: Record<DeviceKind, string> = { radio: 'teal', gateway: 'violet', relayed: 'cyan', phone: 'blue' };

function kindIcon(kind: DeviceKind): React.ReactNode {
    switch (kind) {
        case 'gateway': return <Router20Regular />;
        case 'relayed': return <Live20Regular />;
        case 'phone': return <Phone20Regular />;
        default: return <Communication20Regular />;
    }
}

function kindLabel(kind: DeviceKind): string {
    switch (kind) {
        case 'gateway': return t('Gateway');
        case 'relayed': return t('Relayed');
        case 'phone': return t('Phone');
        default: return t('Radio');
    }
}

/** "2 gateways · 11 relayed · 3 radios · 4 phones". */
export function kindSummary(counts: Record<DeviceKind, number>): string {
    const parts: string[] = [];
    if (counts.gateway) { parts.push(counts.gateway === 1 ? t('1 gateway') : t('{{count}} gateways', { count: counts.gateway })); }
    if (counts.relayed) { parts.push(t('{{count}} relayed', { count: counts.relayed })); }
    if (counts.radio) { parts.push(counts.radio === 1 ? t('1 radio') : t('{{count}} radios', { count: counts.radio })); }
    if (counts.phone) { parts.push(counts.phone === 1 ? t('1 phone') : t('{{count}} phones', { count: counts.phone })); }
    return parts.join(' · ');
}

function radioTypeLabel(type: RadioType | null): string {
    switch (type) {
        case 'mpu5': return t('Persistent Systems MPU5');
        case 'silvus': return t('Silvus StreamCaster');
        case 'trellisware': return t('TrellisWare');
        case 'harris': return t('L3Harris');
        case 'other': return t('Other IP radio');
        default: return '';
    }
}

function devicesText(n: number): string {
    return n === 1 ? t('1 device') : t('{{count}} devices', { count: n });
}

// ---- Device card ---------------------------------------------------------------

interface CardView {
    uid: string;
    callsign: string;
    kind: DeviceKind;
    health: Health;
    sub: string;
    label: string;
    flapping: boolean;
    reconnects: number;
    lowBattery: boolean;
    battery: number | null;
    /** Seconds since last heard (null = never): orders "needs attention" and the member panel. */
    age: number | null;
    /** On a partner server: read-only, nothing to open. */
    remote?: boolean;
}

const HEALTH_RANK: Record<Health, number> = { lost: 0, stale: 1, live: 2 };

/** Worst health first, then longest unheard (never heard counts as oldest), then callsign. */
export function worstFirst(a: CardView, b: CardView): number {
    return HEALTH_RANK[a.health] - HEALTH_RANK[b.health]
        || (b.age ?? Infinity) - (a.age ?? Infinity)
        || a.callsign.localeCompare(b.callsign);
}

/** Worth a row in a collapsed box: not live, or flapping, or low on battery. */
const needsAttention = (v: CardView) => v.health !== 'live' || v.flapping || v.lowBattery;

function cardView(d: RadioDevice, now: number, thresholds: Thresholds, gatewayCallsign: string | null): CardView {
    const age = ageSeconds(d.last_heard, now);
    const health = healthOfAge(age, thresholds);
    const ageText = age === null ? t('never') : formatAge(age);
    const sub = health === 'live'
        ? [t('{{age}} ago', { age: ageText }), d.platform].filter(Boolean).join(' · ')
        : `${healthWord(health)} · ${ageText}`;
    const flapping = isFlapping(d);
    const lowBattery = isLowBattery(d);
    const parts = [
        d.callsign,
        gatewayCallsign ? t('{{kind}} via {{gateway}}', { kind: kindLabel(d.kind), gateway: gatewayCallsign }) : kindLabel(d.kind),
        healthWord(health),
        age === null ? t('never heard') : t('heard {{age}} ago', { age: ageText }),
    ];
    if (flapping) { parts.push(t('flapping, {{count}} reconnects in the last hour', { count: d.reconnects_1h })); }
    if (lowBattery) { parts.push(t('battery {{pct}}%', { pct: d.battery })); }
    return {
        uid: d.uid,
        callsign: d.callsign,
        kind: d.kind,
        health,
        sub,
        label: parts.join(', '),
        flapping,
        reconnects: d.reconnects_1h,
        lowBattery,
        battery: d.battery,
        age,
    };
}

/** A partner-side device's health; the server worked it out when it had no time to give. */
function remoteHealth(d: RemoteDevice, now: number, thresholds: Thresholds): Health {
    const age = ageSeconds(d.remote.last_heard, now);
    return age === null ? d.remote.health : healthOfAge(age, thresholds);
}

/** A partner-side device's card: the hub tells us little, so callsign, health and age. */
function remoteCardView(d: RemoteDevice, now: number, thresholds: Thresholds): CardView {
    const f = d.remote;
    const age = ageSeconds(f.last_heard, now);
    const health = remoteHealth(d, now, thresholds);
    let ageText = t('never');
    if (age !== null) { ageText = formatAge(age); } else if (health !== 'lost') { ageText = t('recently'); }
    const server = d.server || t('Unknown server');
    return {
        uid: d.uid,
        callsign: d.callsign,
        kind: 'phone',
        health,
        sub: health === 'live' ? t('{{age}} ago', { age: ageText }) : `${healthWord(health)} · ${ageText}`,
        label: [
            d.callsign,
            t('on {{server}}, read only', { server }),
            healthWord(health),
            age === null ? ageText : t('heard {{age}} ago', { age: ageText }),
        ].join(', '),
        flapping: false,
        reconnects: 0,
        lowBattery: false,
        battery: null,
        age,
        remote: true,
    };
}

interface CardHandlers {
    onActivate: (uid: string) => void;
    onHover: (uid: string, on: boolean) => void;
    onFocusItem: (clusterId: string, itemId: string) => void;
}

interface DeviceCardProps extends CardHandlers {
    view: CardView;
    clusterId: string;
    x: number;
    y: number;
    dimmed: boolean;
    matched: boolean;
    selected: boolean;
    tabStop: boolean;
    /** Zoomed out: a health dot instead of the card. */
    compact?: boolean;
}

const flagStyle: React.CSSProperties = {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: 18,
    height: 18,
    borderRadius: '50%',
    background: 'var(--raven-surface)',
    border: '1px solid var(--raven-border-strong)',
};

/** The dashed "+N more" buttons (a family's relayed devices, a cluster past its card cap). */
const moreStyle: React.CSSProperties = {
    position: 'absolute',
    height: MORE_H,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    margin: 0,
    font: 'inherit',
    fontSize: 12,
    fontWeight: 600,
    color: 'var(--raven-text-muted)',
    background: 'var(--raven-surface)',
    border: '1px dashed var(--raven-border-strong)',
    borderRadius: 'var(--mantine-radius-sm)',
    cursor: 'pointer',
};

/** One device card. Plain elements and memo keep 200 of them cheap; only cards whose look changed re-render. */
const DeviceCard = memo(({ view, clusterId, x, y, dimmed, matched, selected, tabStop, compact, onActivate, onHover, onFocusItem }: DeviceCardProps) => {
    const { health } = view;
    if (compact) {
        // The dot keeps the card's whole label for screen readers, the callsign as a
        // native title, and the line style (solid / dashed / dotted) so colour isn't the only cue.
        const dims = cardDims(true);
        const st = HEALTH_STROKE[health];
        let dotRing = 'none';
        if (selected) { dotRing = '0 0 0 3px color-mix(in srgb, var(--raven-accent) 45%, transparent)'; } else if (matched) { dotRing = '0 0 0 3px color-mix(in srgb, var(--raven-accent) 55%, transparent)'; }
        return (
            <button
                type="button"
                className="rm-card"
                data-rm-card={view.uid}
                data-rm-dot
                data-nav-id={view.uid}
                data-health={health}
                data-dimmed={dimmed || undefined}
                data-matched={matched || undefined}
                tabIndex={tabStop ? 0 : -1}
                aria-label={view.label}
                aria-current={selected || undefined}
                title={view.callsign}
                style={{
                    position: 'absolute',
                    left: x,
                    top: y,
                    width: dims.w,
                    height: dims.h,
                    boxSizing: 'border-box',
                    padding: 0,
                    margin: 0,
                    cursor: view.remote ? 'default' : 'pointer',
                    borderRadius: '50%',
                    background: `color-mix(in srgb, ${st.color} ${health === 'live' ? 70 : 30}%, var(--raven-surface))`,
                    border: `2px ${health === 'live' ? 'solid' : health === 'stale' ? 'dashed' : 'dotted'} ${st.color}`,
                    boxShadow: dotRing,
                    opacity: dimmed ? DIM_OPACITY : 1,
                    zIndex: selected ? 3 : 1,
                }}
                onClick={(e) => { e.stopPropagation(); onActivate(view.uid); }}
                onPointerEnter={() => onHover(view.uid, true)}
                onPointerLeave={() => onHover(view.uid, false)}
                onFocus={() => onFocusItem(clusterId, view.uid)}
            />
        );
    }
    let border = '1px solid var(--raven-border-strong)';
    if (selected) { border = '1px solid var(--raven-accent)'; } else if (health === 'stale') { border = `1px solid color-mix(in srgb, ${HEALTH_STROKE.stale.color} 75%, transparent)`; } else if (health === 'lost') { border = `1px dashed color-mix(in srgb, ${HEALTH_STROKE.lost.color} 70%, transparent)`; }
    let ring = '0 1px 2px rgba(0, 0, 0, 0.06)';
    if (selected) { ring = '0 0 0 3px color-mix(in srgb, var(--raven-accent) 35%, transparent)'; } else if (matched) { ring = '0 0 0 3px color-mix(in srgb, var(--raven-accent) 55%, transparent)'; }
    return (
        <button
            type="button"
            className="rm-card"
            data-rm-card={view.uid}
            data-nav-id={view.uid}
            data-health={health}
            data-dimmed={dimmed || undefined}
            data-matched={matched || undefined}
            tabIndex={tabStop ? 0 : -1}
            aria-label={view.label}
            aria-current={selected || undefined}
            style={{
                position: 'absolute',
                left: x,
                top: y,
                width: CARD_W,
                height: CARD_H,
                boxSizing: 'border-box',
                display: 'flex',
                alignItems: 'center',
                gap: 9,
                padding: '0 9px',
                margin: 0,
                font: 'inherit',
                color: 'var(--raven-text)',
                textAlign: 'left',
                cursor: view.remote ? 'default' : 'pointer',
                userSelect: 'none',
                borderRadius: 'var(--mantine-radius-md)',
                background: 'var(--raven-surface)',
                border,
                boxShadow: ring,
                opacity: dimmed ? DIM_OPACITY : 1,
                zIndex: selected ? 3 : 1,
            }}
            onClick={(e) => { e.stopPropagation(); onActivate(view.uid); }}
            onPointerEnter={() => onHover(view.uid, true)}
            onPointerLeave={() => onHover(view.uid, false)}
            onFocus={() => onFocusItem(clusterId, view.uid)}
        >
            <span
                aria-hidden
                style={{
                    flexShrink: 0,
                    width: 34,
                    height: 34,
                    borderRadius: 'var(--mantine-radius-sm)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    background: `var(--mantine-color-${KIND_TONE[view.kind]}-light)`,
                    color: `var(--mantine-color-${KIND_TONE[view.kind]}-light-color)`,
                }}
            >
                {kindIcon(view.kind)}
            </span>
            <span style={{ minWidth: 0, flex: 1, display: 'flex', flexDirection: 'column', gap: 1 }}>
                <span style={{ fontSize: 'var(--mantine-font-size-sm)', fontWeight: 600, lineHeight: 1.25, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: health === 'lost' ? 'var(--raven-text-muted)' : undefined }}>
                    {view.callsign}
                </span>
                <span style={{ display: 'flex', alignItems: 'center', gap: 4, minWidth: 0, fontSize: 'var(--mantine-font-size-xs)', color: 'var(--raven-text-muted)', lineHeight: 1.3 }}>
                    <HealthIcon health={health} />
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{view.sub}</span>
                </span>
            </span>
            {(view.flapping || view.lowBattery) && (
                <span aria-hidden style={{ position: 'absolute', top: -8, right: -6, display: 'flex', gap: 3 }}>
                    {view.flapping && (
                        <span data-flag="flapping" style={{ ...flagStyle, color: 'var(--rm-flap, var(--mantine-color-orange-8))', borderColor: 'var(--rm-flap, var(--mantine-color-orange-8))' }}>
                            <ArrowRepeatAll16Regular style={{ width: 12, height: 12 }} />
                        </span>
                    )}
                    {view.lowBattery && (
                        <span data-flag="battery" style={{ ...flagStyle, color: HEALTH_STROKE.lost.color, borderColor: HEALTH_STROKE.lost.color }}>
                            <Battery120Regular style={{ width: 12, height: 12 }} />
                        </span>
                    )}
                </span>
            )}
        </button>
    );
});
DeviceCard.displayName = 'DeviceCard';

// ---- Lines -------------------------------------------------------------------

interface LineLayerProps {
    layout: MapLayout;
    /** Health of every device on a relay line, keyed by uid. */
    health: Record<string, Health>;
    trunkHealth: Record<string, Health | 'none'>;
    dimmedLinks: ReadonlySet<string>;
    dimmedClusters: ReadonlySet<string>;
}

/** Trunks (server -> cluster) and gateway -> relayed curves; re-renders only when health or dimming changes. */
const LineLayer = memo(({ layout, health, trunkHealth, dimmedLinks, dimmedClusters }: LineLayerProps) => {
    const { bounds } = layout;
    const x = Math.floor(bounds.minX - LAYER_PAD);
    const y = Math.floor(bounds.minY - LAYER_PAD);
    const w = Math.ceil(bounds.maxX - bounds.minX + 2 * LAYER_PAD);
    const h = Math.ceil(bounds.maxY - bounds.minY + 2 * LAYER_PAD);
    return (
        <svg
            width={w}
            height={h}
            viewBox={`${x} ${y} ${w} ${h}`}
            style={{ position: 'absolute', left: x, top: y, pointerEvents: 'none', overflow: 'visible' }}
            aria-hidden
            data-rm-lines
        >
            {layout.clusters.map((c) => {
                const th = trunkHealth[c.id] ?? 'none';
                const st = th === 'none' ? NO_DEVICES_STROKE : HEALTH_STROKE[th];
                return (
                    <path
                        key={`trunk-${c.id}`}
                        data-trunk={c.id}
                        data-health={th}
                        d={trunkPath(c, layout.own).d}
                        fill="none"
                        stroke={st.color}
                        strokeWidth={1.75}
                        strokeDasharray={st.dash}
                        strokeLinecap="round"
                        opacity={dimmedClusters.has(c.id) ? 0.2 : 1}
                    />
                );
            })}
            {layout.clusters.map((c) => (c.collapsed ? null : c.links.map((l) => {
                const hl = health[l.uid] ?? 'lost';
                const st = HEALTH_STROKE[hl];
                return (
                    <path
                        key={l.key}
                        data-relay={l.uid}
                        data-health={hl}
                        d={relayPath(l, c)}
                        fill="none"
                        stroke={st.color}
                        strokeWidth={1.5}
                        strokeDasharray={st.dash}
                        strokeLinecap="round"
                        opacity={dimmedLinks.has(l.key) ? 0.18 : 1}
                    />
                );
            })))}
        </svg>
    );
});
LineLayer.displayName = 'LineLayer';

function LegendLine({ health }: { health: Health }) {
    const st = HEALTH_STROKE[health];
    return (
        <svg width={26} height={10} aria-hidden style={{ flexShrink: 0 }}>
            <line x1={2} y1={5} x2={24} y2={5} stroke={st.color} strokeWidth={1.75} strokeDasharray={st.dash} strokeLinecap="round" />
        </svg>
    );
}

// ---- Cluster header actions ----------------------------------------------------

function HeaderAction({ label, disabledReason, onClick, icon, expanded }: {
    label: string;
    /** Why it can't be used (tooltip), or null when it can. */
    disabledReason: string | null;
    onClick: () => void;
    icon: React.ReactNode;
    expanded?: boolean;
}) {
    return (
        <Tooltip label={disabledReason ?? label} withinPortal openDelay={250}>
            <span style={{ display: 'inline-flex' }}>
                <ActionIcon
                    size="sm"
                    variant="subtle"
                    color="gray"
                    aria-label={label}
                    aria-expanded={expanded}
                    disabled={disabledReason !== null}
                    onClick={(e) => { e.stopPropagation(); onClick(); }}
                >
                    {icon}
                </ActionIcon>
            </span>
        </Tooltip>
    );
}

// ---- Partner servers (Federation layer) ---------------------------------------

const PARTNER_STATUS: Record<string, { color: string; label: () => string }> = {
    connected: { color: HEALTH_STROKE.live.color, label: () => t('Connected') },
    waiting: { color: HEALTH_STROKE.stale.color, label: () => t('Waiting to connect') },
    error: { color: HEALTH_STROKE.lost.color, label: () => t('Connection error') },
    disabled: { color: 'var(--raven-text-muted)', label: () => t('Disabled') },
    unknown: { color: 'var(--raven-text-muted)', label: () => t('State unknown') },
};

function partnerStatus(p: PartnerCluster | undefined) {
    if (!p || !p.known) { return PARTNER_STATUS.unknown; }
    if (!p.enabled) { return PARTNER_STATUS.disabled; }
    return PARTNER_STATUS[p.status ?? 'waiting'] ?? PARTNER_STATUS.waiting;
}

function usersText(n: number): string {
    return n === 1 ? t('1 user') : t('{{count}} users', { count: n });
}

/** "34 live · 5 stale · 2 lost" as coloured chips (zero counts left out, all-zero = nothing). */
function HealthChips({ counts }: { counts: Record<Health, number> }) {
    const parts: { h: Health; text: string }[] = [];
    if (counts.live) { parts.push({ h: 'live', text: t('{{count}} live', { count: counts.live }) }); }
    if (counts.stale) { parts.push({ h: 'stale', text: t('{{count}} stale', { count: counts.stale }) }); }
    if (counts.lost) { parts.push({ h: 'lost', text: t('{{count}} lost', { count: counts.lost }) }); }
    return (
        <div data-rm-summary style={{ display: 'flex', gap: 6, flexWrap: 'nowrap', overflow: 'hidden' }}>
            {parts.map((p) => (
                <span
                    key={p.h}
                    data-health-chip={p.h}
                    style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                        padding: '1px 7px',
                        borderRadius: 'var(--mantine-radius-sm)',
                        border: `1px solid color-mix(in srgb, ${HEALTH_STROKE[p.h].color} 55%, transparent)`,
                        background: 'var(--raven-surface)',
                        color: HEALTH_STROKE[p.h].color,
                        fontSize: 11,
                        fontWeight: 600,
                        lineHeight: '16px',
                        whiteSpace: 'nowrap',
                    }}
                >
                    <HealthIcon health={p.h} />
                    {p.text}
                </span>
            ))}
        </div>
    );
}

function ageText(age: number | null): string {
    return age === null ? t('never heard') : t('heard {{age}} ago', { age: formatAge(age) });
}

/** Board rectangle a tooltip hangs from. */
interface Anchor { x: number; y: number; w: number; h: number }

/** "Worst of partners" for the merged box's trunk: a partner's own trunk is its best member. */
function worstOfPartners(best: Health[]): Health | 'none' {
    if (best.length === 0) { return 'none'; }
    return best.reduce((w, h) => (HEALTH_RANK[h] < HEALTH_RANK[w] ? h : w));
}

// ---- The map -------------------------------------------------------------------

export function RadioMap({
    devices,
    networks,
    server,
    thresholds = DEFAULT_THRESHOLDS,
    now,
    matchUids: localMatchUids,
    healthFilter = 'all',
    searchKey,
    canEdit,
    selectedUid = null,
    tableAnchorId = 'radio-devices-table',
    onShowTable,
    onOpenDevice,
    onEditNetwork,
    onAddRangeForIp,
    onPingAll,
    federation,
    federationError = null,
    federatedDevices = null,
}: RadioMapProps) {
    const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
    const [expandedFamilies, setExpandedFamilies] = useState<ReadonlySet<string>>(() => new Set());
    const [hoverUid, setHoverUid] = useState<string | null>(null);
    const [rove, setRove] = useState<Record<string, string>>({});
    const [zoom, setZoom] = useState(1);
    const [pan, setPan] = useState<XY>({ x: 0, y: 0 });
    const [boardWidth, setBoardWidth] = useState(0);
    const [panning, setPanning] = useState(false);
    /** Remote card whose details were asked for by click or Enter (it has no drawer). */
    const [pinned, setPinned] = useState<string | null>(null);
    /** With partners merged into "Federated servers": the one opened as its own box. */
    const [expandedPartner, setExpandedPartner] = useState<string | null>(null);
    /** Cluster whose full member list is open in the side panel ("+N more"). */
    const [panelCluster, setPanelCluster] = useState<string | null>(null);
    const [panelQuery, setPanelQuery] = useState('');
    /** Remote row in the panel showing its read-only details inline. */
    const [panelOpenRow, setPanelOpenRow] = useState<string | null>(null);

    const boardRef = useRef<HTMLDivElement>(null);
    const panDragRef = useRef<{ x: number; y: number; px: number; py: number } | null>(null);
    const panRef = useRef(pan);
    panRef.current = pan;
    const zoomRef = useRef(zoom);
    zoomRef.current = zoom;
    const needsFit = useRef(true);
    /** The user panned or zoomed by hand since the last whole-map fit: automatic fits stop. */
    const userMoved = useRef(false);
    const lastFitSearch = useRef('');
    const pendingFocus = useRef<string | null>(null);
    // Zoomed out, cards become dots. Two thresholds, so a fit that lands near the line
    // (fit measures the dot layout, which then fits at a larger zoom) doesn't flip back and forth.
    const compactRef = useRef(false);
    compactRef.current = compactRef.current ? zoom < COMPACT_EXIT_ZOOM : zoom < COMPACT_ZOOM;
    const compact = compactRef.current;
    const dims = cardDims(compact);

    // ---- Federation layer: partner servers as clusters, their devices as cards ----
    const layerOn = federation !== undefined;
    const byUid = useMemo(() => new Map(devices.map((d) => [d.uid, d])), [devices]);
    const fed = useMemo(
        () => (layerOn ? partnerClusters(federation ?? null, federatedDevices, new Set(byUid.keys())) : null),
        [layerOn, federation, federatedDevices, byUid],
    );
    const partnerById = useMemo(() => new Map((fed?.clusters ?? []).map((c) => [c.id, c])), [fed]);
    const remoteByUid = useMemo(() => new Map((fed?.devices ?? []).map((d) => [d.uid, d])), [fed]);
    const layoutDevices: LayoutDevice[] = useMemo(() => (fed?.devices.length ? [...devices, ...fed.devices] : devices), [devices, fed]);
    // The page filters our devices only. Partner devices match here: the search finds them
    // by callsign, user or server and the health filter applies to them; the kind and
    // network filters don't (partner devices have neither), so those leave them lit.
    const matchUids = useMemo(() => {
        if (!localMatchUids || !fed?.devices.length) { return localMatchUids; }
        const q = searchKey.toLowerCase();
        const out = new Set(localMatchUids);
        fed.devices.forEach((d) => {
            if (q && ![d.callsign, d.remote.user, d.server].some((v) => v && v.toLowerCase().includes(q))) { return; }
            if (!healthPasses(remoteHealth(d, now, thresholds), healthFilter)) { return; }
            out.add(d.uid);
        });
        return out;
    }, [localMatchUids, fed, searchKey, healthFilter, now, thresholds]);

    // ---- Layout: structure only ----
    const searchHits = searchKey && matchUids ? matchUids : null;
    const networkClusterIds = networks.map((n) => networkClusterId(n.id));
    const partnerClusterIds = fed ? fed.clusters.map((c) => c.id) : [];
    const layoutOptions: LayoutOptions = { networkClusterIds, partnerClusterIds, collapsed, expandedFamilies, searchHits, compact, expandedPartner };
    const layoutKey = structureKey(layoutDevices, layoutOptions);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    const layout = useMemo(() => layoutMap(layoutDevices, layoutOptions), [layoutKey]);

    const networkById = useMemo(() => new Map(networks.map((n) => [networkClusterId(n.id), n])), [networks]);

    /** Gateway uid of each card's family (gateways map to themselves). */
    const familyOf = useMemo(() => {
        const m = new Map<string, string>();
        layout.clusters.forEach((c) => {
            c.items.forEach((it) => { if (it.type === 'card' && it.role === 'gateway') { m.set(it.uid, it.uid); } });
            c.links.forEach((l) => m.set(l.uid, l.gatewayUid));
        });
        return m;
    }, [layout]);
    const itemPos = useMemo(() => {
        const m = new Map<string, { cluster: ClusterLayout; item: NavItem }>();
        layout.clusters.forEach((c) => c.items.forEach((it) => m.set(it.id, { cluster: c, item: it })));
        return m;
    }, [layout]);

    const hoverFamily = hoverUid ? familyOf.get(hoverUid) ?? null : null;

    // ---- Per-poll views (ages, health) ----
    const views = useMemo(() => {
        const m = new Map<string, CardView>();
        devices.forEach((d) => {
            const gw = d.relayed_by ? byUid.get(d.relayed_by)?.callsign ?? null : null;
            m.set(d.uid, cardView(d, now, thresholds, gw));
        });
        fed?.devices.forEach((d) => m.set(d.uid, remoteCardView(d, now, thresholds)));
        return m;
    }, [devices, byUid, fed, now, thresholds]);

    // In layout order (stable across polls), so the line layer re-renders only when a health changes.
    const healthSig = layout.clusters.map((c) => c.members.map((uid) => HEALTH_CHAR[views.get(uid)?.health ?? 'lost']).join('')).join('|');
    const health = useMemo(() => {
        const out: Record<string, Health> = {};
        views.forEach((v, uid) => { out[uid] = v.health; });
        return out;
    }, [healthSig]); // eslint-disable-line react-hooks/exhaustive-deps

    const clusterCounts = useMemo(() => {
        const out: Record<string, Record<Health, number>> = {};
        layout.clusters.forEach((c) => {
            const counts: Record<Health, number> = { live: 0, stale: 0, lost: 0 };
            c.members.forEach((uid) => { counts[health[uid] ?? 'lost'] += 1; });
            out[c.id] = counts;
        });
        return out;
    }, [layout, health]);
    /** Remote devices per partner server (the merged box's rows and trunk). */
    const partnerMembers = useMemo(() => {
        const m = new Map<string, string[]>();
        fed?.devices.forEach((d) => { const l = m.get(d.cluster) ?? []; l.push(d.uid); m.set(d.cluster, l); });
        return m;
    }, [fed]);
    const trunkHealth = useMemo(() => {
        const out: Record<string, Health | 'none'> = {};
        const best = (uids: readonly string[]): Health | 'none' => {
            if (uids.length === 0) { return 'none'; }
            if (uids.some((u) => health[u] === 'live')) { return 'live'; }
            return uids.some((u) => health[u] === 'stale') ? 'stale' : 'lost';
        };
        layout.clusters.forEach((c) => {
            if (c.kind === 'federated') {
                // One line for many servers: it shows the worst of them, so one partner going quiet isn't hidden.
                const each = (fed?.clusters ?? []).map((p) => best(partnerMembers.get(p.id) ?? [])).filter((h): h is Health => h !== 'none');
                out[c.id] = worstOfPartners(each);
                return;
            }
            out[c.id] = best(c.members);
        });
        return out;
    }, [layout, health, fed, partnerMembers]);

    /** Up to ATTENTION_ROWS members per collapsed box that need a look, worst first. */
    const attention = useMemo(() => {
        const out: Record<string, CardView[]> = {};
        layout.clusters.forEach((c) => {
            if (!c.collapsed) { return; }
            out[c.id] = c.members.map((u) => views.get(u)).filter((v): v is CardView => !!v && needsAttention(v)).sort(worstFirst).slice(0, ATTENTION_ROWS);
        });
        return out;
    }, [layout, views]);

    // ---- Dimming: filters/search, then the hovered gateway family ----
    const isDimmed = useCallback((uid: string) => {
        if (matchUids && !matchUids.has(uid)) { return true; }
        return !!hoverFamily && familyOf.get(uid) !== hoverFamily;
    }, [matchUids, hoverFamily, familyOf]);

    const { dimmedLinks, dimmedClusters } = useMemo(() => {
        const links = new Set<string>();
        const clusters = new Set<string>();
        layout.clusters.forEach((c) => {
            const anyMatch = !matchUids || c.members.some((u) => matchUids.has(u));
            const hasFamily = !hoverFamily || c.links.some((l) => l.gatewayUid === hoverFamily) || c.members.includes(hoverFamily);
            if (!anyMatch || !hasFamily) { clusters.add(c.id); }
            c.links.forEach((l) => {
                const outOfFilter = !!matchUids && !matchUids.has(l.uid);
                if (outOfFilter || (hoverFamily && l.gatewayUid !== hoverFamily)) { links.add(l.key); }
            });
        });
        return { dimmedLinks: links, dimmedClusters: clusters };
    }, [layout, matchUids, hoverFamily]);

    // ---- Board size, fit, search framing ----
    useLayoutEffect(() => {
        const el = boardRef.current;
        if (!el) { return undefined; }
        setBoardWidth(el.clientWidth);
        if (typeof ResizeObserver === 'undefined') { return undefined; }
        const ro = new ResizeObserver(() => setBoardWidth(el.clientWidth));
        ro.observe(el);
        return () => ro.disconnect();
    }, []);

    // Fitting picks the card mode too. Dots take about a ninth of a card's room, so a
    // fit measured in one mode lands at a zoom that flips to the other (and the layout
    // under it moves). Fit the full cards first; if that needs a zoom under
    // COMPACT_ZOOM, fit the dot layout instead, capped inside the dot range, and pin the mode.
    const layoutInput = useRef({ layoutDevices, layoutOptions });
    layoutInput.current = { layoutDevices, layoutOptions };
    const fitWith = useCallback((frame: (l: MapLayout, d: CardDims) => { pts: XY[]; w: number; h: number }) => {
        const width = boardRef.current?.clientWidth || boardWidth;
        if (width <= 0) { return false; }
        const board = { width, height: BOARD_HEIGHT };
        const { layoutDevices: devs, layoutOptions: opts } = layoutInput.current;
        const full = frame(layoutMap(devs, { ...opts, compact: false }), cardDims(false));
        if (full.pts.length === 0) { return false; }
        let fit = fitView(full.pts, full.w, full.h, board, FIT_INSETS, { min: MIN_ZOOM, max: FIT_MAX_ZOOM });
        if (fit.zoom >= COMPACT_ZOOM) {
            compactRef.current = false;
        } else {
            const small = frame(layoutMap(devs, { ...opts, compact: true }), cardDims(true));
            if (small.pts.length === 0) { return false; }
            fit = fitView(small.pts, small.w, small.h, board, FIT_INSETS, { min: MIN_ZOOM, max: COMPACT_EXIT_ZOOM - 0.01 });
            compactRef.current = true;
        }
        setZoom(fit.zoom);
        setPan(fit.pan);
        return true;
    }, [boardWidth]);

    const fitAll = useCallback(() => {
        userMoved.current = false;
        // Two corners, sized 0x0: fitView frames the whole bounding box.
        fitWith((l) => ({ pts: [{ x: l.bounds.minX, y: l.bounds.minY }, { x: l.bounds.maxX, y: l.bounds.maxY }], w: 0, h: 0 }));
    }, [fitWith]);

    // Fit once the board's width is known. Never again on a poll or a collapse
    // toggle: the view stays where the user put it.
    useLayoutEffect(() => {
        if (!needsFit.current || boardWidth <= 0) { return; }
        needsFit.current = false;
        fitAll();
    }, [boardWidth, fitAll]);

    // Switching the Federation layer adds or removes boxes, maybe out of view: fit once.
    const lastLayerOn = useRef(layerOn);
    useLayoutEffect(() => {
        if (lastLayerOn.current === layerOn) { return; }
        lastLayerOn.current = layerOn;
        if (!layerOn) { setPinned(null); }
        fitAll();
    }, [layerOn, fitAll]);

    // Partner boxes arrive after the switch (Users routing and the topology load on their
    // own), and partners come and go: re-fit when the set of partner boxes changes, unless
    // the user has moved the view by hand since the last fit.
    const partnerKey = partnerClusterIds.join('|');
    const lastPartnerKey = useRef(partnerKey);
    useLayoutEffect(() => {
        if (lastPartnerKey.current === partnerKey) { return; }
        lastPartnerKey.current = partnerKey;
        if (!layerOn || userMoved.current || boardWidth <= 0) { return; }
        fitAll();
    }, [partnerKey, layerOn, boardWidth, fitAll]);

    // A new search frames its matches (never past 100%).
    useLayoutEffect(() => {
        if (!searchKey) { lastFitSearch.current = ''; return; }
        if (searchKey === lastFitSearch.current || !matchUids || boardWidth <= 0) { return; }
        // Search hits are drawn in both modes (past the card cap too), so both layouts have them.
        if (fitWith((l, d) => ({ pts: cardPositions(l, matchUids), w: d.w, h: d.h }))) { lastFitSearch.current = searchKey; }
    }, [searchKey, matchUids, layout, boardWidth, fitWith]);

    // ---- Pan and zoom ----
    const zoomAt = useCallback((delta: number, cx: number, cy: number) => {
        const current = zoomRef.current;
        const next = Math.round(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, current + delta)) * 100) / 100;
        if (next === current) { return; }
        userMoved.current = true;
        const k = next / current;
        const p = panRef.current;
        setZoom(next);
        setPan({ x: cx - (cx - p.x) * k, y: cy - (cy - p.y) * k });
    }, []);

    function zoomBy(delta: number) {
        const width = boardRef.current?.clientWidth || boardWidth;
        zoomAt(delta, width / 2, BOARD_HEIGHT / 2);
    }

    // Wheel zooms only with Ctrl or ⌘, so the page still scrolls over the map. A native,
    // non-passive listener: React's onWheel is passive and can't preventDefault.
    useEffect(() => {
        const el = boardRef.current;
        if (!el) { return undefined; }
        const onWheel = (e: WheelEvent) => {
            if (!e.ctrlKey && !e.metaKey) { return; }
            e.preventDefault();
            const r = el.getBoundingClientRect();
            zoomAt(e.deltaY < 0 ? 0.1 : -0.1, e.clientX - r.left, e.clientY - r.top);
        };
        el.addEventListener('wheel', onWheel, { passive: false });
        return () => el.removeEventListener('wheel', onWheel);
    }, [zoomAt]);

    // Leaving the page mid-drag must not leave the whole page unselectable.
    useEffect(() => () => { document.body.style.userSelect = ''; }, []);
    function onBoardPointerDown(e: React.PointerEvent<HTMLDivElement>) {
        if (e.button !== 0) { return; }
        const target = e.target as HTMLElement;
        // The boxes cover most of the board: pan from anywhere that isn't a control.
        if (target.closest('button, a, [data-rm-control]')) { return; }
        setPinned(null);
        panDragRef.current = { x: e.clientX, y: e.clientY, px: panRef.current.x, py: panRef.current.y };
        e.currentTarget.setPointerCapture?.(e.pointerId);
        // A drag would otherwise select text outside the board (the legend
        // under it): block selection on the whole page while panning.
        window.getSelection()?.removeAllRanges();
        document.body.style.userSelect = 'none';
        setPanning(true);
    }
    function onBoardPointerMove(e: React.PointerEvent<HTMLDivElement>) {
        const d = panDragRef.current;
        if (!d) { return; }
        if (e.clientX !== d.x || e.clientY !== d.y) { userMoved.current = true; }
        setPan({ x: d.px + e.clientX - d.x, y: d.py + e.clientY - d.y });
    }
    function onBoardPointerUp() {
        panDragRef.current = null;
        document.body.style.userSelect = '';
        setPanning(false);
    }

    // ---- Stable handlers for the memoised cards ----
    const latest = useRef({ onOpenDevice, layout, zoom, pan, boardWidth, dims });
    latest.current = { onOpenDevice, layout, zoom, pan, boardWidth, dims };

    const handlers: CardHandlers = useMemo(() => ({
        onActivate: (uid: string) => {
            // A partner's device has no drawer (nothing to ping, edit or disconnect): show its details instead.
            if (isRemoteUid(uid)) { setPinned((p) => (p === uid ? null : uid)); return; }
            latest.current.onOpenDevice(uid);
        },
        onHover: (uid: string, on: boolean) => setHoverUid((h) => (on ? uid : h === uid ? null : h)),
        onFocusItem: (clusterId: string, itemId: string) => {
            setPinned((p) => (p === itemId ? p : null));
            setRove((r) => (r[clusterId] === itemId ? r : { ...r, [clusterId]: itemId }));
            // Keep the focused card on screen: pan just enough to bring it in.
            const { layout: l, zoom: z, pan: p, boardWidth: bw, dims: dm } = latest.current;
            const c = l.clusters.find((x) => x.id === clusterId);
            const it = c?.items.find((x) => x.id === itemId);
            const width = boardRef.current?.clientWidth || bw;
            if (!c || !it || width <= 0) { return; }
            const left = (c.x + it.x) * z + p.x;
            const top = (c.y + it.y) * z + p.y;
            const right = left + (it.type === 'card' ? dm.w : CARD_W) * z;
            const bottom = top + (it.type === 'card' ? dm.h : MORE_H) * z;
            const margin = 24;
            let dx = 0;
            let dy = 0;
            if (left < margin) { dx = margin - left; } else if (right > width - margin) { dx = width - margin - right; }
            if (top < margin) { dy = margin - top; } else if (bottom > BOARD_HEIGHT - FIT_INSETS.bottom) { dy = BOARD_HEIGHT - FIT_INSETS.bottom - bottom; }
            if (dx || dy) { setPan({ x: p.x + dx, y: p.y + dy }); }
        },
    }), []);

    function expandFamily(gatewayUid: string, clusterId: string) {
        setExpandedFamilies((prev) => new Set(prev).add(gatewayUid));
        // The "+N more" button goes away: focus moves to the first relayed card it revealed.
        // Members run gateway, then every relayed device in family order.
        const c = layout.clusters.find((x) => x.id === clusterId);
        if (!c) { return; }
        const shown = c.links.filter((l) => l.gatewayUid === gatewayUid).length;
        const next = c.members[c.members.indexOf(gatewayUid) + 1 + shown];
        if (next) {
            pendingFocus.current = next;
            setRove((r) => ({ ...r, [clusterId]: next }));
        }
    }

    function toggleCollapsed(c: ClusterLayout) {
        setCollapsed((prev) => ({ ...prev, [c.id]: !c.collapsed }));
    }

    function openPanel(clusterId: string) {
        setPanelQuery('');
        setPanelOpenRow(null);
        setPanelCluster(clusterId);
    }

    // A merged partner that went away (or the merge itself) leaves nothing to show.
    useEffect(() => {
        if (expandedPartner && !layout.clusters.some((c) => c.kind === 'federated')) { setExpandedPartner(null); }
    }, [expandedPartner, layout]);

    // Focus a card that only exists after the next render (a "+N more" just opened).
    useEffect(() => {
        const id = pendingFocus.current;
        if (!id || !boardRef.current) { return; }
        const el = Array.from(boardRef.current.querySelectorAll<HTMLElement>('[data-nav-id]')).find((x) => x.dataset.navId === id);
        if (el) {
            pendingFocus.current = null;
            el.focus({ preventScroll: true });
        }
    });

    function onClusterKeyDown(e: React.KeyboardEvent<HTMLDivElement>, c: ClusterLayout) {
        if (!['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp', 'Home', 'End'].includes(e.key)) { return; }
        const target = (e.target as HTMLElement).closest<HTMLElement>('[data-nav-id]');
        if (!target || c.items.length === 0) { return; }
        e.preventDefault();
        const ids = c.items.map((it) => it.id);
        let i = ids.indexOf(target.dataset.navId ?? '');
        if (e.key === 'Home') { i = 0; } else if (e.key === 'End') { i = ids.length - 1; } else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { i = Math.min(ids.length - 1, i + 1); } else { i = Math.max(0, i - 1); }
        const nextId = ids[i];
        setRove((r) => ({ ...r, [c.id]: nextId }));
        const el = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('[data-nav-id]')).find((x) => x.dataset.navId === nextId);
        el?.focus({ preventScroll: true });
    }

    // overflow:hidden boxes still scroll when focus lands off-screen; panning does that job here.
    function onBoardScroll(e: React.UIEvent<HTMLDivElement>) {
        const el = e.currentTarget;
        if (el.scrollTop || el.scrollLeft) {
            el.scrollTop = 0;
            el.scrollLeft = 0;
        }
    }

    // ---- Render pieces ----
    // A failed Users routing poll leaves the last good list behind: don't vouch for it.
    const statusOf = (id: string) => (federationError ? PARTNER_STATUS.unknown : partnerStatus(partnerById.get(id)));
    function clusterName(c: ClusterLayout): string {
        if (c.kind === 'unmatched') { return t('Radio port, no matching network'); }
        if (c.kind === 'internet') { return t('Internet & cellular'); }
        if (c.kind === 'partner') { return partnerById.get(c.id)?.name || t('Unknown server'); }
        if (c.kind === 'federated') { return t('Federated servers'); }
        return networkById.get(c.id)?.name ?? t('Radio network');
    }

    function clusterSub(c: ClusterLayout): { text: string; mono: boolean } {
        const tcp = server?.tcp_port ?? 8088;
        const tls = server?.tls_port ?? 8089;
        if (c.kind === 'unmatched') { return { text: t('Plain TCP {{port}} from an address outside every range', { port: tcp }), mono: false }; }
        if (c.kind === 'internet') { return { text: t('Certificate (TLS {{port}}) from outside your radio ranges', { port: tls }), mono: false }; }
        if (c.kind === 'partner') { return { text: `${t('Federated server')} · ${statusOf(c.id).label()}`, mono: false }; }
        if (c.kind === 'federated') { return { text: t('{{count}} partner servers, select one to open it', { count: c.items.length }), mono: false }; }
        const net = networkById.get(c.id);
        const type = radioTypeLabel(net?.radio_type ?? null);
        const range = net?.cidr ?? null;
        if (!net) { return { text: t('Not in the list of radio networks'), mono: false }; }
        if (!range) { return { text: [t('Address range hidden'), type].filter(Boolean).join(' · '), mono: false }; }
        return { text: [range, type].filter(Boolean).join(' · '), mono: true };
    }

    const addRangeIp = useMemo(() => {
        const c = layout.clusters.find((x) => x.id === CLUSTER_UNMATCHED);
        if (!c) { return null; }
        for (const uid of c.members) {
            const d = byUid.get(uid);
            if (d && d.ip && !d.relayed_by) { return d.ip; }
        }
        return null;
    }, [layout, byUid]);

    function headerActions(c: ClusterLayout, name: string) {
        const actions: React.ReactNode[] = [];
        const network = c.kind === 'network' ? networkById.get(c.id) : undefined;
        if (network) {
            actions.push(
                <HeaderAction
                    key="edit"
                    label={t('Edit the range of {{name}}', { name })}
                    disabledReason={canEdit ? null : READ_ONLY_LABEL}
                    onClick={() => onEditNetwork(network.id)}
                    icon={<Edit20Regular style={{ width: 16, height: 16 }} />}
                />,
            );
        }
        if (c.kind === 'unmatched') {
            const label = addRangeIp
                ? t('Add a range for this address ({{ip}})', { ip: addRangeIp })
                : t('Add a range for this address');
            let reason: string | null = null;
            if (!canEdit) { reason = READ_ONLY_LABEL; } else if (!addRangeIp) { reason = t('No device here has an address of its own'); }
            actions.push(
                <HeaderAction
                    key="add"
                    label={label}
                    disabledReason={reason}
                    onClick={() => { if (addRangeIp) { onAddRangeForIp(addRangeIp); } }}
                    icon={<Add20Regular style={{ width: 16, height: 16 }} />}
                />,
            );
        }
        if (network && c.members.length > 0) {
            actions.push(
                <HeaderAction
                    key="ping"
                    label={t('Ping every device in {{name}}, one at a time', { name })}
                    disabledReason={canEdit ? null : READ_ONLY_LABEL}
                    onClick={() => onPingAll(network.id)}
                    icon={<Radar20Regular style={{ width: 16, height: 16 }} />}
                />,
            );
        }
        if (c.kind === 'partner' && c.id === expandedPartner) {
            actions.push(
                <HeaderAction
                    key="merge"
                    label={t('Put {{name}} back in Federated servers', { name })}
                    disabledReason={null}
                    onClick={() => setExpandedPartner(null)}
                    icon={<ArrowMinimize16Regular />}
                />,
            );
        }
        if (c.members.length > 0 && c.kind !== 'federated') {
            actions.push(
                <HeaderAction
                    key="collapse"
                    label={c.collapsed ? t('Show the devices in {{name}}', { name }) : t('Collapse {{name}}', { name })}
                    disabledReason={c.openedBySearch ? t('Open to show search matches: clear the search to collapse it') : null}
                    expanded={!c.collapsed}
                    onClick={() => toggleCollapsed(c)}
                    icon={c.collapsed ? <ChevronRight16Regular /> : <ChevronDown16Regular />}
                />,
            );
        }
        return actions;
    }

    function renderCluster(c: ClusterLayout) {
        const name = clusterName(c);
        const sub = clusterSub(c);
        const activeId = c.items.some((it) => it.id === rove[c.id]) ? rove[c.id] : c.items[0]?.id;
        let tile: { icon: React.ReactNode; tone: string };
        const partner = c.kind === 'partner' || c.kind === 'federated';
        if (c.kind === 'internet') { tile = { icon: <Globe20Regular />, tone: 'gray' }; } else if (c.kind === 'unmatched') { tile = { icon: <PlugDisconnected20Regular />, tone: 'gray' }; } else if (partner) { tile = { icon: <ServerLink20Regular />, tone: 'indigo' }; } else { tile = { icon: <Communication20Regular />, tone: 'teal' }; }
        let hint = '';
        if (c.kind === 'federated') {
            hint = ` ${t('Arrow keys move between servers, Enter opens one.')}`;
        } else if (!c.collapsed && c.items.length > 0) {
            hint = ` ${partner ? t('Arrow keys move between users, Enter shows details.') : t('Arrow keys move between devices, Enter opens details.')}`;
        }
        const countText = partner ? usersText(c.members.length) : devicesText(c.members.length);
        const status = c.kind === 'partner' ? statusOf(c.id) : null;
        return (
            // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- arrow keys bubble up from the card buttons inside (roving tabindex); the group itself never takes focus
            <div
                key={c.id}
                role="group"
                aria-label={`${name}, ${countText}.${hint}`}
                data-cluster={c.id}
                data-kind={c.kind}
                data-collapsed={c.collapsed || undefined}
                onKeyDown={(e) => onClusterKeyDown(e, c)}
                style={{
                    position: 'absolute',
                    left: c.x,
                    top: c.y,
                    width: c.w,
                    height: c.h,
                    boxSizing: 'border-box',
                    border: '1px dashed var(--raven-border-strong)',
                    borderRadius: 'var(--mantine-radius-md)',
                    background: 'color-mix(in srgb, var(--raven-surface) 45%, transparent)',
                    opacity: dimmedClusters.has(c.id) && c.members.length === 0 ? DIM_OPACITY : 1,
                }}
            >
                <div style={{ position: 'absolute', left: 0, right: 0, top: 0, height: HEADER_H - 4, display: 'flex', alignItems: 'center', gap: 9, padding: '0 8px 0 10px' }}>
                    <span
                        aria-hidden
                        style={{
                            flexShrink: 0,
                            width: 28,
                            height: 28,
                            borderRadius: 'var(--mantine-radius-sm)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            background: `var(--mantine-color-${tile.tone}-light)`,
                            color: `var(--mantine-color-${tile.tone}-light-color)`,
                        }}
                    >
                        {tile.icon}
                    </span>
                    <div style={{ minWidth: 0, flex: 1 }}>
                        <div style={{ fontWeight: 600, fontSize: 'var(--mantine-font-size-sm)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{name}</div>
                        <div
                            data-rm-sub
                            style={{
                                fontSize: 'var(--mantine-font-size-xs)',
                                color: 'var(--raven-text-muted)',
                                whiteSpace: 'nowrap',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                fontFamily: sub.mono ? 'var(--mantine-font-family-monospace)' : undefined,
                            }}
                        >
                            {status && <span aria-hidden style={{ display: 'inline-block', width: 7, height: 7, borderRadius: '50%', marginRight: 5, verticalAlign: 'middle', background: status.color }} />}
                            {sub.text}
                        </div>
                    </div>
                    <span style={{ flexShrink: 0, fontSize: 'var(--mantine-font-size-xs)', color: 'var(--raven-text-muted)' }}>{countText}</span>
                    <Group gap={2} wrap="nowrap" data-rm-control style={{ flexShrink: 0 }}>{headerActions(c, name)}</Group>
                </div>

                {c.members.length === 0 && (
                    <div style={{ position: 'absolute', left: 14, right: 14, top: HEADER_H + 4, fontSize: 'var(--mantine-font-size-xs)', color: 'var(--raven-text-muted)', textAlign: 'center' }}>
                        {partner ? t('No users heard in 24 h') : t('No devices heard from this network.')}
                        {c.kind === 'network' && canEdit ? ` ${t('Is the range right?')}` : ''}
                    </div>
                )}

                {c.collapsed && (
                    <div style={{ position: 'absolute', left: 12, right: 12, top: HEADER_H, fontSize: 'var(--mantine-font-size-xs)', color: 'var(--raven-text-muted)' }}>
                        <div style={{ height: SUMMARY_CHIPS_H }}><HealthChips counts={clusterCounts[c.id]} /></div>
                        {!compact && (
                            <>
                                <div style={{ height: SUMMARY_KIND_H, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{partner ? countText : kindSummary(c.kindCounts)}</div>
                                <div data-rm-attention style={{ height: Math.min(ATTENTION_ROWS, c.members.length) * (ATTENTION_ROW_H + ATTENTION_GAP) }}>
                                    {(attention[c.id] ?? []).length === 0 && (
                                        <div style={{ lineHeight: `${ATTENTION_ROW_H}px` }}>{partner ? t('Every user is live') : t('Every device is live, nothing needs attention')}</div>
                                    )}
                                    {(attention[c.id] ?? []).map((v) => (
                                        <UnstyledButton
                                            key={v.uid}
                                            data-rm-attention-row={v.uid}
                                            aria-label={v.label}
                                            onClick={(e: React.MouseEvent) => { e.stopPropagation(); handlers.onActivate(v.uid); }}
                                            onPointerEnter={() => handlers.onHover(v.uid, true)}
                                            onPointerLeave={() => handlers.onHover(v.uid, false)}
                                            style={{
                                                display: 'flex',
                                                alignItems: 'center',
                                                gap: 6,
                                                width: '100%',
                                                height: ATTENTION_ROW_H,
                                                marginBottom: ATTENTION_GAP,
                                                padding: '0 8px',
                                                boxSizing: 'border-box',
                                                borderRadius: 'var(--mantine-radius-sm)',
                                                border: '1px solid var(--raven-border)',
                                                background: 'var(--raven-surface)',
                                                color: 'var(--raven-text)',
                                                fontSize: 12,
                                                cursor: v.remote ? 'default' : 'pointer',
                                            }}
                                        >
                                            <HealthIcon health={v.health} />
                                            <span style={{ fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', flex: 1, minWidth: 0 }}>{v.callsign}</span>
                                            <span style={{ color: 'var(--raven-text-muted)', whiteSpace: 'nowrap' }}>{v.sub}</span>
                                        </UnstyledButton>
                                    ))}
                                </div>
                                <Button size="compact-xs" variant="default" onClick={() => toggleCollapsed(c)} aria-expanded={false}>
                                    {partner ? t('Show {{count}} users', { count: c.members.length }) : t('Show {{count}} devices', { count: c.members.length })}
                                </Button>
                            </>
                        )}
                    </div>
                )}

                {!c.collapsed && c.items.map((it) => {
                    if (it.type === 'server') {
                        const p = partnerById.get(it.partnerId);
                        const st = statusOf(it.partnerId);
                        const pname = p?.name || t('Unknown server');
                        const users = usersText(partnerMembers.get(it.partnerId)?.length ?? 0);
                        const open = !!c.openPartners?.includes(it.partnerId);
                        return (
                            <button
                                key={it.id}
                                type="button"
                                className="rm-more"
                                data-nav-id={it.id}
                                data-rm-server={it.partnerId}
                                tabIndex={activeId === it.id ? 0 : -1}
                                aria-expanded={open}
                                aria-label={`${pname}, ${st.label()}, ${users}`}
                                onFocus={() => handlers.onFocusItem(c.id, it.id)}
                                onClick={(e) => { e.stopPropagation(); setExpandedPartner((x) => (x === it.partnerId ? null : it.partnerId)); }}
                                style={{
                                    position: 'absolute',
                                    left: it.x,
                                    top: it.y,
                                    width: it.w,
                                    height: SERVER_ROW_H,
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: 8,
                                    padding: '0 10px',
                                    margin: 0,
                                    font: 'inherit',
                                    fontSize: 12,
                                    color: 'var(--raven-text)',
                                    textAlign: 'left',
                                    background: open ? 'color-mix(in srgb, var(--raven-accent) 8%, var(--raven-surface))' : 'var(--raven-surface)',
                                    border: `1px solid ${open ? 'var(--raven-accent)' : 'var(--raven-border-strong)'}`,
                                    borderRadius: 'var(--mantine-radius-sm)',
                                    cursor: 'pointer',
                                }}
                            >
                                <span aria-hidden style={{ flexShrink: 0, width: 8, height: 8, borderRadius: '50%', background: st.color }} />
                                <span style={{ fontWeight: 600, flex: 1, minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{pname}</span>
                                <span style={{ color: 'var(--raven-text-muted)', whiteSpace: 'nowrap' }}>{st.label()}</span>
                                <span style={{ color: 'var(--raven-text-muted)', whiteSpace: 'nowrap', minWidth: 56, textAlign: 'right' }}>{users}</span>
                                {open ? <ChevronDown16Regular aria-hidden /> : <ChevronRight16Regular aria-hidden />}
                            </button>
                        );
                    }
                    if (it.type === 'overflow') {
                        return (
                            <button
                                key={it.id}
                                type="button"
                                className="rm-more"
                                data-nav-id={it.id}
                                data-rm-overflow={c.id}
                                tabIndex={activeId === it.id ? 0 : -1}
                                aria-haspopup="dialog"
                                onFocus={() => handlers.onFocusItem(c.id, it.id)}
                                onClick={(e) => { e.stopPropagation(); openPanel(c.id); }}
                                style={{ ...moreStyle, left: it.x, top: it.y, width: CARD_W }}
                            >
                                {partner ? t('{{count}} more users', { count: it.hidden }) : t('{{count}} more devices', { count: it.hidden })}
                            </button>
                        );
                    }
                    if (it.type === 'more') {
                        return (
                            <button
                                key={it.id}
                                type="button"
                                className="rm-more"
                                data-nav-id={it.id}
                                tabIndex={activeId === it.id ? 0 : -1}
                                onFocus={() => handlers.onFocusItem(c.id, it.id)}
                                onClick={(e) => { e.stopPropagation(); expandFamily(it.gatewayUid, c.id); }}
                                style={{
                                    ...moreStyle,
                                    left: it.x,
                                    top: it.y,
                                    width: dims.moreW,
                                    opacity: hoverFamily && hoverFamily !== it.gatewayUid ? DIM_OPACITY : 1,
                                }}
                            >
                                <ChevronDown16Regular aria-hidden />
                                {t('{{count}} more relayed', { count: it.hidden })}
                            </button>
                        );
                    }
                    const view = views.get(it.uid);
                    if (!view) { return null; }
                    return (
                        <DeviceCard
                            key={it.id}
                            view={view}
                            clusterId={c.id}
                            x={it.x}
                            y={it.y}
                            dimmed={isDimmed(it.uid)}
                            matched={!!searchHits && searchHits.has(it.uid)}
                            selected={selectedUid === it.uid}
                            tabStop={activeId === it.id}
                            compact={compact}
                            {...handlers}
                        />
                    );
                })}
            </div>
        );
    }

    // One shared tooltip for the hovered card, instead of a Mantine Tooltip on each of 200.
    // A remote card also shows it when clicked (pinned): it has no drawer.
    let tooltip: React.ReactNode = null;
    const tipUid = hoverUid ?? pinned;
    let hovered: Anchor | undefined;
    const tipItem = tipUid ? itemPos.get(tipUid) : undefined;
    if (tipItem) {
        hovered = { x: tipItem.cluster.x + tipItem.item.x, y: tipItem.cluster.y + tipItem.item.y, w: dims.w, h: dims.h };
    } else if (tipUid) {
        // A "needs attention" row in a collapsed box.
        const c = layout.clusters.find((x) => x.collapsed && attention[x.id]?.some((v) => v.uid === tipUid));
        const i = c ? attention[c.id].findIndex((v) => v.uid === tipUid) : -1;
        if (c && i >= 0 && !compact) {
            hovered = { x: c.x + 12, y: c.y + HEADER_H + SUMMARY_CHIPS_H + SUMMARY_KIND_H + i * (ATTENTION_ROW_H + ATTENTION_GAP), w: c.w - 24, h: ATTENTION_ROW_H };
        }
    }
    const hoveredDevice = tipUid ? byUid.get(tipUid) : undefined;
    const hoveredRemote = tipUid ? remoteByUid.get(tipUid) : undefined;
    const hoveredView = tipUid ? views.get(tipUid) : undefined;
    if (hovered && hoveredView && (hoveredDevice || hoveredRemote) && !panning) {
        const ax = (hovered.x + hovered.w / 2) * zoom + pan.x;
        const ay = (hovered.y + hovered.h) * zoom + pan.y;
        const flipY = ay > BOARD_HEIGHT - 140;
        let body: React.ReactNode;
        if (hoveredDevice) {
            const gw = hoveredDevice.relayed_by ? byUid.get(hoveredDevice.relayed_by)?.callsign : null;
            const age = ageSeconds(hoveredDevice.last_heard, now);
            body = (
                <>
                    <Text size="sm" fw={600} style={{ wordBreak: 'break-word' }}>{hoveredDevice.callsign}</Text>
                    <Text size="xs" c="dimmed">
                        {[gw ? t('{{kind}} via {{gateway}}', { kind: kindLabel(hoveredDevice.kind), gateway: gw }) : kindLabel(hoveredDevice.kind), hoveredDevice.platform, hoveredDevice.user].filter(Boolean).join(' · ')}
                    </Text>
                    <Group gap={6} wrap="nowrap" mt={2}>
                        <HealthIcon health={hoveredView.health} />
                        <Text size="xs">
                            {healthWord(hoveredView.health)} · {age === null ? t('never heard') : t('heard {{age}} ago', { age: formatAge(age) })}
                        </Text>
                    </Group>
                    {hoveredView.flapping && <Text size="xs">{t('Flapping: reconnected {{count}} times in the last hour', { count: hoveredView.reconnects })}</Text>}
                    {hoveredView.lowBattery && <Text size="xs">{t('Battery {{pct}}%', { pct: hoveredView.battery })}</Text>}
                    {hoveredDevice.kind === 'gateway' && <Text size="xs" c="dimmed">{t('Relays {{count}}', { count: hoveredDevice.relays.length })}</Text>}
                </>
            );
        } else if (hoveredRemote) {
            const f = hoveredRemote.remote;
            const age = ageSeconds(f.last_heard, now);
            body = (
                <>
                    <Text size="sm" fw={600} style={{ wordBreak: 'break-word' }}>{hoveredRemote.callsign}</Text>
                    <Text size="xs" c="dimmed">
                        {[f.user, t('on {{server}}', { server: hoveredRemote.server || t('Unknown server') })].filter(Boolean).join(' · ')}
                    </Text>
                    <Group gap={6} wrap="nowrap" mt={2}>
                        <HealthIcon health={hoveredView.health} />
                        <Text size="xs">
                            {healthWord(hoveredView.health)}{age === null ? '' : ` · ${t('heard {{age}} ago', { age: formatAge(age) })}`}
                        </Text>
                    </Group>
                    <Text size="xs" c="dimmed">{t('On a federated server: read only')}</Text>
                </>
            );
        }
        tooltip = (
            <Box
                data-rm-tooltip
                pos="absolute"
                left={ax}
                top={flipY ? hovered.y * zoom + pan.y - 8 : ay + 8}
                px={12}
                py={8}
                style={{
                    pointerEvents: 'none',
                    zIndex: 6,
                    maxWidth: 300,
                    transform: `translate(-50%, ${flipY ? '-100%' : '0'})`,
                    background: 'var(--raven-surface)',
                    border: '1px solid var(--raven-border-strong)',
                    borderRadius: 'var(--mantine-radius-sm)',
                    boxShadow: '0 4px 14px rgba(0, 0, 0, 0.14)',
                }}
            >
                {body}
            </Box>
        );
    }

    // ---- "+N more" side panel: every member of one cluster, worst first ----
    const panelOf = panelCluster ? layout.clusters.find((c) => c.id === panelCluster) : undefined;
    let panel: React.ReactNode = null;
    if (panelOf) {
        const q = panelQuery.trim().toLowerCase();
        const userOf = (uid: string) => byUid.get(uid)?.user ?? remoteByUid.get(uid)?.remote.user ?? null;
        const rows = panelOf.members
            .map((u) => views.get(u))
            .filter((v): v is CardView => !!v)
            .filter((v) => !q || [v.callsign, userOf(v.uid), remoteByUid.get(v.uid)?.server].some((x) => x && x.toLowerCase().includes(q)))
            .sort(worstFirst);
        panel = (
            <Stack gap="sm">
                <TextInput
                    size="sm"
                    placeholder={t('Search callsign or user')}
                    aria-label={t('Search this list')}
                    leftSection={<Search20Regular style={{ width: 16, height: 16 }} />}
                    value={panelQuery}
                    onChange={(e) => setPanelQuery(e.currentTarget.value)}
                    data-autofocus
                />
                <Text size="xs" c="dimmed">{t('{{shown}} of {{count}}, worst health first', { shown: rows.length, count: panelOf.members.length })}</Text>
                <Stack gap={4} role="list">
                    {rows.map((v) => {
                        const user = userOf(v.uid);
                        const openRow = v.remote && panelOpenRow === v.uid;
                        const r = remoteByUid.get(v.uid);
                        return (
                            <div key={v.uid} role="listitem">
                                <UnstyledButton
                                    data-rm-panel-row={v.uid}
                                    aria-label={v.label}
                                    aria-expanded={v.remote ? openRow : undefined}
                                    onClick={() => {
                                        if (v.remote) { setPanelOpenRow((x) => (x === v.uid ? null : v.uid)); return; }
                                        // One drawer at a time: the device's replaces this list.
                                        setPanelCluster(null);
                                        onOpenDevice(v.uid);
                                    }}
                                    style={{
                                        display: 'flex',
                                        alignItems: 'center',
                                        gap: 8,
                                        width: '100%',
                                        padding: '6px 10px',
                                        boxSizing: 'border-box',
                                        borderRadius: 'var(--mantine-radius-sm)',
                                        border: '1px solid var(--raven-border)',
                                        background: 'var(--raven-surface)',
                                        cursor: v.remote ? 'default' : 'pointer',
                                    }}
                                >
                                    <span aria-hidden style={{ flexShrink: 0, width: 9, height: 9, borderRadius: '50%', background: HEALTH_STROKE[v.health].color }} />
                                    <span style={{ minWidth: 0, flex: 1 }}>
                                        <Text size="sm" fw={600} truncate>{v.callsign}</Text>
                                        {user && <Text size="xs" c="dimmed" truncate>{user}</Text>}
                                    </span>
                                    <Text size="xs" c="dimmed" style={{ whiteSpace: 'nowrap' }}>{v.age === null && v.remote ? healthWord(v.health) : ageText(v.age)}</Text>
                                </UnstyledButton>
                                {openRow && r && (
                                    <Box data-rm-panel-details px={10} py={6} style={{ fontSize: 'var(--mantine-font-size-xs)', color: 'var(--raven-text-muted)' }}>
                                        <div>{t('on {{server}}', { server: r.server || t('Unknown server') })} · {healthWord(v.health)}</div>
                                        <div>{t('On a federated server: read only')}</div>
                                    </Box>
                                )}
                            </div>
                        );
                    })}
                    {rows.length === 0 && <Text size="sm" c="dimmed">{t('Nothing matches.')}</Text>}
                </Stack>
            </Stack>
        );
    }

    const staleMin = Math.round(thresholds.stale_s / 60);
    const lostMin = Math.round(thresholds.lost_s / 60);
    const legend = (
        <>
            <Group gap={6} wrap="nowrap"><LegendLine health="live" /><HealthIcon health="live" /><Text size="xs" c="dimmed">{t('Live · heard under {{min}} min ago', { min: staleMin })}</Text></Group>
            <Group gap={6} wrap="nowrap"><LegendLine health="stale" /><HealthIcon health="stale" /><Text size="xs" c="dimmed">{t('Stale · {{a}}–{{b}} min', { a: staleMin, b: lostMin })}</Text></Group>
            <Group gap={6} wrap="nowrap"><LegendLine health="lost" /><HealthIcon health="lost" /><Text size="xs" c="dimmed">{t('Lost · over {{min}} min', { min: lostMin })}</Text></Group>
            <Box w={1} h={14} bg="var(--raven-border)" />
            <Group gap={6} wrap="nowrap">
                <span aria-hidden style={{ ...flagStyle, width: 16, height: 16, color: 'var(--rm-flap, var(--mantine-color-orange-8))', borderColor: 'var(--rm-flap, var(--mantine-color-orange-8))' }}>
                    <ArrowRepeatAll16Regular style={{ width: 11, height: 11 }} />
                </span>
                <Text size="xs" c="dimmed">{t('Flapping')}</Text>
            </Group>
            <Group gap={6} wrap="nowrap">
                <span aria-hidden style={{ ...flagStyle, width: 16, height: 16, color: HEALTH_STROKE.lost.color, borderColor: HEALTH_STROKE.lost.color }}>
                    <Battery120Regular style={{ width: 11, height: 11 }} />
                </span>
                <Text size="xs" c="dimmed">{t('Battery under 20%')}</Text>
            </Group>
            <Text size="xs" c="dimmed" fz={11}>{t('Thresholds fixed at {{a}} and {{b}} min', { a: staleMin, b: lostMin })}</Text>
        </>
    );

    // Dot spacing follows the zoom, but never packs tighter than 11px.
    let gridSize = 22 * zoom;
    while (gridSize < 11) { gridSize *= 2; }
    const tcp = server?.tcp_port ?? 8088;
    const tls = server?.tls_port ?? 8089;

    return (
        <div className="rm-root">
            <a
                className="rm-skip"
                href={`#${tableAnchorId}`}
                onClick={(e) => {
                    e.preventDefault();
                    onShowTable?.();
                    // Let the table render first, then move focus into it.
                    setTimeout(() => {
                        const el = document.getElementById(tableAnchorId);
                        if (el) {
                            if (!el.hasAttribute('tabindex')) { el.setAttribute('tabindex', '-1'); }
                            el.focus();
                        }
                    }, 0);
                }}
            >
                {t('Skip the map: show the device table')}
            </a>
            <Box
                ref={boardRef}
                className="rm-board"
                pos="relative"
                w="100%"
                h={BOARD_HEIGHT}
                role="group"
                aria-label={t('Radio network map')}
                aria-describedby="rm-map-help"
                onPointerDown={onBoardPointerDown}
                onPointerMove={onBoardPointerMove}
                onPointerUp={onBoardPointerUp}
                onPointerCancel={onBoardPointerUp}
                onScroll={onBoardScroll}
                style={{
                    border: '1px solid var(--raven-border)',
                    borderRadius: 'var(--mantine-radius-md)',
                    overflow: 'hidden',
                    touchAction: 'none',
                    cursor: panning ? 'grabbing' : 'grab',
                    backgroundColor: 'var(--raven-bg)',
                    backgroundImage: 'radial-gradient(circle, var(--raven-border-strong) 1px, transparent 1.2px)',
                    backgroundSize: `${gridSize}px ${gridSize}px`,
                    backgroundPosition: `${pan.x}px ${pan.y}px`,
                }}
            >
                {/* A zero-size, transformed anchor: every layer inside is sized to its own content. */}
                <div
                    data-rm-world
                    style={{ position: 'absolute', left: 0, top: 0, width: 0, height: 0, transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`, transformOrigin: '0 0' }}
                >
                    <LineLayer layout={layout} health={health} trunkHealth={trunkHealth} dimmedLinks={dimmedLinks} dimmedClusters={dimmedClusters} />

                    {layout.clusters.map((c) => {
                        const { chip } = trunkPath(c, layout.own);
                        const n = clusterCounts[c.id];
                        const name = clusterName(c);
                        const label = c.members.length === 0
                            ? t('{{name}}: no devices', { name })
                            : t('{{name}}: {{live}} live, {{stale}} stale, {{lost}} lost', { name, live: n.live, stale: n.stale, lost: n.lost });
                        return (
                            <div
                                key={`chip-${c.id}`}
                                role="img"
                                aria-label={label}
                                data-chip={c.id}
                                style={{
                                    position: 'absolute',
                                    left: chip.x,
                                    top: chip.y,
                                    transform: 'translate(-50%, -50%)',
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: 7,
                                    padding: '2px 8px',
                                    borderRadius: 'var(--mantine-radius-sm)',
                                    border: '1px solid var(--raven-border-strong)',
                                    background: 'var(--raven-surface)',
                                    color: 'var(--raven-text-muted)',
                                    fontSize: 11,
                                    fontWeight: 600,
                                    lineHeight: '16px',
                                    whiteSpace: 'nowrap',
                                    zIndex: 1,
                                    opacity: dimmedClusters.has(c.id) ? DIM_OPACITY : 1,
                                }}
                            >
                                {c.members.length === 0 ? t('No devices') : (
                                    <>
                                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3, color: HEALTH_STROKE.live.color }}><CheckmarkCircle12Regular aria-hidden />{n.live}</span>
                                        {n.stale > 0 && <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3, color: HEALTH_STROKE.stale.color }}><Clock12Regular aria-hidden />{n.stale}</span>}
                                        {n.lost > 0 && <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3, color: HEALTH_STROKE.lost.color }}><Warning12Regular aria-hidden />{n.lost}</span>}
                                    </>
                                )}
                            </div>
                        );
                    })}

                    {layout.clusters.map(renderCluster)}

                    <div
                        role="img"
                        aria-label={t('This Raven server')}
                        style={{
                            position: 'absolute',
                            left: layout.own.x,
                            top: layout.own.y,
                            width: layout.own.w,
                            height: layout.own.h,
                            boxSizing: 'border-box',
                            display: 'flex',
                            alignItems: 'center',
                            gap: 10,
                            padding: '0 10px',
                            borderRadius: 'var(--mantine-radius-md)',
                            background: 'color-mix(in srgb, var(--raven-accent) 7%, var(--raven-surface))',
                            border: '1px solid var(--raven-accent)',
                            boxShadow: '0 0 0 1px var(--raven-accent), 0 1px 2px rgba(0, 0, 0, 0.06)',
                            zIndex: 2,
                        }}
                    >
                        <span aria-hidden style={{ flexShrink: 0, width: 34, height: 34, borderRadius: 'var(--mantine-radius-sm)', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--raven-accent)', color: 'var(--mantine-primary-color-contrast)' }}>
                            <Organization20Regular />
                        </span>
                        <span style={{ minWidth: 0, flex: 1, display: 'flex', flexDirection: 'column', gap: 1 }}>
                            <span style={{ fontSize: 'var(--mantine-font-size-sm)', fontWeight: 600, lineHeight: 1.25 }}>{t('This Raven')}</span>
                            <span style={{ fontSize: 'var(--mantine-font-size-xs)', color: 'var(--raven-text-muted)', lineHeight: 1.3 }}>{`TLS ${tls} · TCP ${tcp}`}</span>
                        </span>
                    </div>

                </div>

                {tooltip}

                <Group
                    gap={14}
                    pos="absolute"
                    left={10}
                    bottom={10}
                    px={10}
                    py={6}
                    wrap="wrap"
                    visibleFrom="md"
                    data-rm-control
                    data-rm-legend
                    style={{ background: 'var(--raven-surface)', border: '1px solid var(--raven-border)', borderRadius: 'var(--mantine-radius-sm)', zIndex: 5, maxWidth: 'calc(100% - 220px)', cursor: 'default' }}
                >
                    {legend}
                </Group>

                <ActionIcon.Group pos="absolute" right={10} bottom={10} style={{ zIndex: 5 }} data-rm-control>
                    <Tooltip label={t('Zoom out')}>
                        <ActionIcon variant="default" size="md" aria-label={t('Zoom out')} onClick={() => zoomBy(-0.1)} disabled={zoom <= MIN_ZOOM}>
                            <ZoomOut20Regular style={{ width: 16, height: 16 }} />
                        </ActionIcon>
                    </Tooltip>
                    <ActionIcon.GroupSection variant="default" size="md" miw={48} aria-live="polite" style={{ fontSize: 12, fontVariantNumeric: 'tabular-nums', color: 'var(--raven-text-muted)' }}>
                        {Math.round(zoom * 100)}%
                    </ActionIcon.GroupSection>
                    <Tooltip label={t('Zoom in')}>
                        <ActionIcon variant="default" size="md" aria-label={t('Zoom in')} onClick={() => zoomBy(0.1)} disabled={zoom >= MAX_ZOOM}>
                            <ZoomIn20Regular style={{ width: 16, height: 16 }} />
                        </ActionIcon>
                    </Tooltip>
                    <Tooltip label={t('Fit to view')}>
                        <ActionIcon variant="default" size="md" aria-label={t('Fit to view')} onClick={fitAll}>
                            <ScaleFit20Regular style={{ width: 16, height: 16 }} />
                        </ActionIcon>
                    </Tooltip>
                </ActionIcon.Group>
            </Box>
            <Group gap={14} wrap="wrap" mt={8} hiddenFrom="md">{legend}</Group>
            {layerOn && federationError && (
                <Text size="xs" c="dimmed" mt={8} data-rm-fed-error>{federationError}</Text>
            )}
            <Drawer
                opened={!!panelOf}
                onClose={() => setPanelCluster(null)}
                position="right"
                title={panelOf ? t('Everyone in {{name}}', { name: clusterName(panelOf) }) : ''}
            >
                {panel}
            </Drawer>
            <Text id="rm-map-help" size="xs" c="dimmed" mt={8}>
                {t('Lines are drawn only where there\'s a hop: server to network, gateway to relayed device. Every card also carries its own health. Drag to pan, Ctrl or ⌘ + scroll to zoom. Tab moves between clusters, arrow keys between devices, Enter opens details.')}
            </Text>
        </div>
    );
}

export default RadioMap;

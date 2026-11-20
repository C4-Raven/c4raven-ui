import React, { useRef, useState } from 'react';
import {
    ActionIcon,
    Badge,
    Box,
    Group,
    Modal,
    Select,
    Stack,
    Text,
    TextInput,
    Tooltip,
    Button,
    TagsInput,
    Switch,
} from '@mantine/core';
import { ArrowReset20Regular, ArrowSwap20Regular, Delete20Regular, Server20Regular, ZoomIn20Regular, ZoomOut20Regular } from '@fluentui/react-icons';
import { t } from 'i18next';

/** Outgoing-connection tint, readable on light and dark surfaces. */
const OUTGOING_TINT = 'var(--mantine-color-indigo-light)';

export interface DiagramEntity {
    id: string;
    type: string;
    displayName?: string;
    name?: string;
    config?: Record<string, any>;
}

// Matches Federation Hub's actual GroupsFilterType enum values exactly (decompiled
// from the native admin panel's JS bundle) -- these are NOT the same casing/words
// as anywhere else in this app, and a mismatched value here is silently ignored by
// the broker rather than erroring, so a rule can look configured in this UI while
// doing nothing (or the wrong thing) for real traffic.
export interface DiagramRuleFilter {
    groupsFilterType: 'allGroups' | 'allowed' | 'disallowed' | 'allowedAndDisallowed';
    allowedGroups: string[];
    disallowedGroups: string[];
}

export interface DiagramRule {
    id: string;
    name: string;
    source: string;
    destination: string;
    filter: DiagramRuleFilter;
}

interface XY { x: number; y: number; }

// "nodes" is typed loosely on purpose -- Federation Hub stores this as an
// arbitrary blob and doesn't reliably hand back an array (see viewNodesArray).
interface GraphView { nodes?: unknown; settings?: { zoom?: number; canvas_x?: number; canvas_y?: number } }

const VIEWPORT_WIDTH = 1250;
const VIEWPORT_HEIGHT = 560;
const NODE_WIDTH = 170;
const NODE_HEIGHT = 60;
const MIN_ZOOM = 0.3;
const MAX_ZOOM = 2.5;

function defaultLayout(entities: DiagramEntity[]): Record<string, XY> {
    const cx = VIEWPORT_WIDTH / 2;
    const cy = VIEWPORT_HEIGHT / 2;
    const radius = Math.max(160, (entities.length * (NODE_WIDTH + 20)) / (2 * Math.PI));
    const positions: Record<string, XY> = {};
    entities.forEach((e, i) => {
        const angle = (2 * Math.PI * i) / Math.max(entities.length, 1) - Math.PI / 2;
        positions[e.id] = {
            x: cx + radius * Math.cos(angle) - NODE_WIDTH / 2,
            y: cy + radius * Math.sin(angle) - NODE_HEIGHT / 2,
        };
    });
    return positions;
}

const EMPTY_FILTER: DiagramRuleFilter = { groupsFilterType: 'allGroups', allowedGroups: [], disallowedGroups: [] };

// bidirectional is a UI-only convenience on the add-rule form -- it isn't a
// real field in the saved rule, saving with it checked just creates a second
// mirrored rule alongside the first.
type RuleFormState = DiagramRule & { bidirectional?: boolean };

function filterTypeLabel(type: DiagramRuleFilter['groupsFilterType']): string {
    switch (type) {
        case 'allowed': return t('Allowed only');
        case 'disallowed': return t('Except disallowed');
        case 'allowedAndDisallowed': return t('Allowed, except disallowed');
        default: return t('All');
    }
}

// Federation Hub stores "views" as an arbitrary JsonNode blob and appears to
// normalize an empty array to `{}` on its own round-trip (confirmed live: we
// saved nodes: [] and a subsequent GET came back with nodes: {}) -- so never
// assume it's still an array on the way back in.
function viewNodesArray(nodes: unknown): { id: string; x: number; y: number }[] {
    return Array.isArray(nodes) ? nodes : [];
}

// Loosely typed on purpose -- this only needs whatever identifies which
// entity a live connection belongs to, not the connection table's full shape.
export interface DiagramConnection {
    remoteServerId?: string;
    groupIdentities?: string[];
}

interface Props {
    entities: DiagramEntity[];
    rules: DiagramRule[];
    views?: GraphView;
    knownGroups: string[];
    connections?: DiagramConnection[];
    onRulesChange?: (rules: DiagramRule[]) => void;
    onViewsChange?: (views: GraphView) => void;
    /**
     * View-only map: nodes can still be dragged and the board zoomed for a
     * better look, but nothing is saved and rules can't be added, edited or
     * removed.
     */
    readOnly?: boolean;
}

export default function FederationPolicyDiagram({ entities, rules, views, knownGroups, connections = [], onRulesChange = () => {}, onViewsChange, readOnly = false }: Props) {
    // An entity counts as live if any current connection names it -- either
    // as the remote server itself (FederationOutgoing) or as one of the
    // group identities it authenticated with (FederationGroup/CA). This is
    // the same "is it actually connected right now" signal the Connections
    // table above already lists; here it's just projected onto the nodes
    // and edges that touch it instead of a separate table row.
    const liveNames = React.useMemo(() => {
        const names = new Set<string>();
        connections.forEach((c) => {
            if (c.remoteServerId) {names.add(c.remoteServerId);}
            (c.groupIdentities ?? []).forEach((g) => names.add(g));
        });
        return names;
    }, [connections]);
    const isEntityLive = (id: string) => {
        const entity = entities.find((e) => e.id === id);
        return !!entity?.name && liveNames.has(entity.name);
    };
    const [positions, setPositions] = useState<Record<string, XY>>(() => {
        const stored: Record<string, XY> = {};
        viewNodesArray(views?.nodes).forEach((n) => { stored[n.id] = { x: n.x, y: n.y }; });
        return { ...defaultLayout(entities), ...stored };
    });

    // Entities can be added/removed after mount (e.g. a new outgoing
    // connection) -- backfill a default position for any that don't have
    // one yet instead of only laying out once at mount.
     
    const entityIds = entities.map((e) => e.id).join(',');
    React.useEffect(() => {
        setPositions((prev) => {
            const missing = entities.filter((e) => !prev[e.id]);
            if (missing.length === 0) {
                return prev;
            }
            const stored: Record<string, XY> = {};
            viewNodesArray(views?.nodes).forEach((n) => { stored[n.id] = { x: n.x, y: n.y }; });
            const next = { ...prev };
            const existingCount = Object.keys(prev).length;
            const totalCount = existingCount + missing.length;
            missing.forEach((e, i) => {
                if (stored[e.id]) {
                    next[e.id] = stored[e.id];
                    return;
                }
                // Spread every node (existing + new) evenly around the circle
                // by total count, continuing from where existing ones left
                // off -- angling purely by the new batch's own index would
                // put every lone addition at the same angle as the last one.
                const angle = (2 * Math.PI * (existingCount + i)) / Math.max(totalCount, 1);
                const radius = Math.max(160, (totalCount * (NODE_WIDTH + 20)) / (2 * Math.PI));
                next[e.id] = {
                    x: VIEWPORT_WIDTH / 2 + radius * Math.cos(angle) - NODE_WIDTH / 2,
                    y: VIEWPORT_HEIGHT / 2 + radius * Math.sin(angle) - NODE_HEIGHT / 2,
                };
            });
            return next;
        });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [entityIds]);

    const [zoom, setZoom] = useState(views?.settings?.zoom || 1);
    const [pan, setPan] = useState<XY>({ x: views?.settings?.canvas_x || 0, y: views?.settings?.canvas_y || 0 });
    const [selectedNode, setSelectedNode] = useState<string | null>(null);

    const [showRuleModal, setShowRuleModal] = useState(false);
    const [editingRuleId, setEditingRuleId] = useState<string | null>(null);
    const [ruleForm, setRuleForm] = useState<RuleFormState>({ id: '', name: '', source: '', destination: '', filter: EMPTY_FILTER, bidirectional: false });

    const boardRef = useRef<HTMLDivElement>(null);
    const dragRef = useRef<{ id: string; offsetX: number; offsetY: number } | null>(null);
    const panDragRef = useRef<{ startClientX: number; startClientY: number; startPanX: number; startPanY: number } | null>(null);
    const positionsRef = useRef(positions);
    positionsRef.current = positions;
    const panRef = useRef(pan);
    panRef.current = pan;
    const zoomRef = useRef(zoom);
    zoomRef.current = zoom;

    function persistViews(nextPositions: Record<string, XY>, nextZoom: number, nextPan: XY) {
        if (readOnly || !onViewsChange) {return;}
        onViewsChange({
            nodes: entities.map((e) => ({ id: e.id, x: nextPositions[e.id]?.x ?? 0, y: nextPositions[e.id]?.y ?? 0 })),
            settings: { zoom: nextZoom, canvas_x: nextPan.x, canvas_y: nextPan.y },
        });
    }

    function onNodePointerDown(e: React.PointerEvent<HTMLDivElement>, id: string) {
        const board = boardRef.current;
        if (!board) {return;}
        const rect = board.getBoundingClientRect();
        const pos = positionsRef.current[id];
        if (!pos) {return;}
        const p = panRef.current;
        dragRef.current = {
            id,
            offsetX: (e.clientX - rect.left - p.x) / zoomRef.current - pos.x,
            offsetY: (e.clientY - rect.top - p.y) / zoomRef.current - pos.y,
        };
        e.currentTarget.setPointerCapture(e.pointerId);
        e.stopPropagation();
    }

    function onBackgroundPointerDown(e: React.PointerEvent<HTMLDivElement>) {
        if (e.target !== e.currentTarget) {return;}
        panDragRef.current = { startClientX: e.clientX, startClientY: e.clientY, startPanX: panRef.current.x, startPanY: panRef.current.y };
        e.currentTarget.setPointerCapture(e.pointerId);
    }

    function onPointerMove(e: React.PointerEvent<HTMLDivElement>) {
        if (dragRef.current && boardRef.current) {
            const rect = boardRef.current.getBoundingClientRect();
            const { id, offsetX, offsetY } = dragRef.current;
            const p = panRef.current;
            const x = (e.clientX - rect.left - p.x) / zoomRef.current - offsetX;
            const y = (e.clientY - rect.top - p.y) / zoomRef.current - offsetY;
            setPositions((prev) => ({ ...prev, [id]: { x, y } }));
            return;
        }
        if (panDragRef.current) {
            const { startClientX, startClientY, startPanX, startPanY } = panDragRef.current;
            setPan({ x: startPanX + (e.clientX - startClientX), y: startPanY + (e.clientY - startClientY) });
        }
    }

    function onPointerUp() {
        if (dragRef.current) {
            dragRef.current = null;
            persistViews(positionsRef.current, zoomRef.current, panRef.current);
        }
        panDragRef.current = null;
    }

    function zoomBy(delta: number) {
        const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round((zoomRef.current + delta) * 20) / 20));
        setZoom(next);
        persistViews(positionsRef.current, next, panRef.current);
    }

    function center(id: string): XY {
        const p = positions[id];
        if (!p) {return { x: VIEWPORT_WIDTH / 2, y: VIEWPORT_HEIGHT / 2 };}
        return { x: p.x + NODE_WIDTH / 2, y: p.y + NODE_HEIGHT / 2 };
    }

    function edgePoint(nodeCenter: XY, dx: number, dy: number): XY {
        if (dx === 0 && dy === 0) {return nodeCenter;}
        const halfW = NODE_WIDTH / 2;
        const halfH = NODE_HEIGHT / 2;
        const scaleX = dx !== 0 ? halfW / Math.abs(dx) : Infinity;
        const scaleY = dy !== 0 ? halfH / Math.abs(dy) : Infinity;
        const scale = Math.min(scaleX, scaleY);
        return { x: nodeCenter.x + dx * scale, y: nodeCenter.y + dy * scale };
    }

    function entityLabel(id: string): string {
        const e = entities.find((x) => x.id === id);
        return e ? (e.displayName || e.name || id) : id;
    }

    function handleNodeClick(id: string) {
        if (readOnly) {return;}
        if (!selectedNode) {
            setSelectedNode(id);
            return;
        }
        if (selectedNode === id) {
            setSelectedNode(null);
            return;
        }
        const source = selectedNode;
        setSelectedNode(null);
        openAddRule(source, id);
    }

    function openAddRule(source: string, destination: string) {
        setRuleForm({
            id: crypto.randomUUID(),
            name: `${entityLabel(source)} -> ${entityLabel(destination)}`,
            source,
            destination,
            filter: { ...EMPTY_FILTER },
            bidirectional: false,
        });
        setEditingRuleId(null);
        setShowRuleModal(true);
    }

    function openEditRule(rule: DiagramRule) {
        if (readOnly) {return;}
        setRuleForm({ ...rule, filter: rule.filter || { ...EMPTY_FILTER }, bidirectional: false });
        setEditingRuleId(rule.id);
        setShowRuleModal(true);
    }

    function saveRule() {
        const { bidirectional, ...rule } = ruleForm;
        if (editingRuleId) {
            onRulesChange(rules.map((r) => (r.id === rule.id ? rule : r)));
        } else if (bidirectional) {
            const reverse: DiagramRule = {
                ...rule,
                id: crypto.randomUUID(),
                name: `${entityLabel(rule.destination)} -> ${entityLabel(rule.source)}`,
                source: rule.destination,
                destination: rule.source,
            };
            onRulesChange([...rules, rule, reverse]);
        } else {
            onRulesChange([...rules, rule]);
        }
        setShowRuleModal(false);
    }

    function deleteRule(id: string) {
        if (readOnly) {return;}
        onRulesChange(rules.filter((r) => r.id !== id));
    }

    const showAllowed = ruleForm.filter.groupsFilterType === 'allowed' || ruleForm.filter.groupsFilterType === 'allowedAndDisallowed';
    const showDisallowed = ruleForm.filter.groupsFilterType === 'disallowed' || ruleForm.filter.groupsFilterType === 'allowedAndDisallowed';

    return (
        <Stack gap="md">
            <Group justify="space-between" wrap="nowrap">
                <Group gap="lg" wrap="wrap">
                    <Text size="sm" c="dimmed">
                        {readOnly
                            ? t('Arrows show which way data is allowed to flow. Green means both ends are connected right now.')
                            : t('Click two partners to draw a federation rule between them.')}
                    </Text>
                    <Group gap="md">
                        <Group gap={6}>
                            <Box style={{ width: 10, height: 10, background: OUTGOING_TINT, border: '1px solid var(--mantine-color-indigo-5)' }} />
                            <Text size="xs" c="dimmed">{t('Outgoing connection')}</Text>
                        </Group>
                        <Group gap={6}>
                            <Box style={{ width: 10, height: 10, background: 'var(--raven-surface)', border: '1px solid var(--raven-border-strong)' }} />
                            <Text size="xs" c="dimmed">{t('CA group')}</Text>
                        </Group>
                    </Group>
                </Group>
                <Group gap="xs">
                    <Tooltip label={t('Zoom out')}>
                        <ActionIcon variant="default" aria-label={t('Zoom out')} onClick={() => zoomBy(-0.1)}><ZoomOut20Regular style={{ width: 16, height: 16 }} /></ActionIcon>
                    </Tooltip>
                    <Text size="xs" c="dimmed" w={40} ta="center">{Math.round(zoom * 100)}%</Text>
                    <Tooltip label={t('Zoom in')}>
                        <ActionIcon variant="default" aria-label={t('Zoom in')} onClick={() => zoomBy(0.1)}><ZoomIn20Regular style={{ width: 16, height: 16 }} /></ActionIcon>
                    </Tooltip>
                    <Tooltip label={t('Reset view')}>
                        <ActionIcon variant="default" aria-label={t('Reset view')} onClick={() => { setZoom(1); setPan({ x: 0, y: 0 }); persistViews(positionsRef.current, 1, { x: 0, y: 0 }); }}>
                            <ArrowReset20Regular style={{ width: 16, height: 16 }} />
                        </ActionIcon>
                    </Tooltip>
                </Group>
            </Group>

            <Box
                ref={boardRef}
                pos="relative"
                w="100%"
                h={VIEWPORT_HEIGHT}
                bg="var(--raven-bg)"
                style={{ border: '1px solid var(--raven-border)', borderRadius: 'var(--mantine-radius-md)', overflow: 'hidden', touchAction: 'none', cursor: 'grab' }}
                onPointerDown={onBackgroundPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onClick={(e) => { if (e.target === e.currentTarget) {setSelectedNode(null);} }}
            >
                <Box
                    pos="absolute"
                    left={0}
                    top={0}
                    w={VIEWPORT_WIDTH * 2}
                    h={VIEWPORT_HEIGHT * 2}
                    style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`, transformOrigin: '0 0' }}
                    onPointerDown={onBackgroundPointerDown}
                    onClick={(e) => { if (e.target === e.currentTarget) {setSelectedNode(null);} }}
                >
                    <svg width="100%" height="100%" style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
                        <defs>
                            <marker id="fpArrowEnd" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto-start-reverse">
                                <path d="M0,0 L9,4.5 L0,9 L2.5,4.5 z" fill="var(--mantine-color-indigo-4)" />
                            </marker>
                            <marker id="fpArrowEndGreen" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto-start-reverse">
                                <path d="M0,0 L9,4.5 L0,9 L2.5,4.5 z" fill="var(--mantine-color-green-5)" />
                            </marker>
                            <marker id="fpArrowEndRed" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto-start-reverse">
                                <path d="M0,0 L9,4.5 L0,9 L2.5,4.5 z" fill="var(--mantine-color-red-6)" />
                            </marker>
                        </defs>
                        {rules.map((rule) => {
                            if (!positions[rule.source] || !positions[rule.destination]) {return null;}
                            const aCenter = center(rule.source);
                            const bCenter = center(rule.destination);
                            const dx = bCenter.x - aCenter.x;
                            const dy = bCenter.y - aCenter.y;
                            const a = edgePoint(aCenter, dx, dy);
                            const b = edgePoint(bCenter, -dx, -dy);
                            // Bow the connector perpendicular to its own direction so
                            // parallel/overlapping rules between the same two nodes fan
                            // out instead of drawing exactly on top of each other.
                            const dist = Math.max(Math.hypot(b.x - a.x, b.y - a.y), 1);
                            const nx = -(b.y - a.y) / dist;
                            const ny = (b.x - a.x) / dist;
                            const bow = Math.min(40, dist * 0.18);
                            const cx = (a.x + b.x) / 2 + nx * bow;
                            const cy = (a.y + b.y) / 2 + ny * bow;
                            const labelX = 0.25 * a.x + 0.5 * cx + 0.25 * b.x;
                            const labelY = 0.25 * a.y + 0.5 * cy + 0.25 * b.y;
                            // Both ends currently connected -> green and animated
                            // ("data is actually flowing here right now"); either
                            // end down -> red and static, so a dead link reads as
                            // dead at a glance instead of looking identical to a
                            // live one.
                            const bothLive = connections.length > 0 && isEntityLive(rule.source) && isEntityLive(rule.destination);
                            const liveKnown = connections.length > 0;
                            const edgeColor = !liveKnown
                                ? 'var(--mantine-color-indigo-5)'
                                : bothLive ? 'var(--mantine-color-green-5)' : 'var(--mantine-color-red-6)';
                            const arrowMarker = !liveKnown ? 'fpArrowEnd' : bothLive ? 'fpArrowEndGreen' : 'fpArrowEndRed';
                            return (
                                <g key={rule.id}>
                                    <path
                                        d={`M${a.x},${a.y} Q${cx},${cy} ${b.x},${b.y}`}
                                        fill="none"
                                        stroke={edgeColor}
                                        strokeWidth={3}
                                        strokeLinecap="round"
                                        markerEnd={`url(#${arrowMarker})`}
                                        pointerEvents="stroke"
                                        style={{ cursor: readOnly ? 'default' : 'pointer' }}
                                        onClick={() => openEditRule(rule)}
                                    />
                                    {(!liveKnown || bothLive) && (
                                    <path
                                        d={`M${a.x},${a.y} Q${cx},${cy} ${b.x},${b.y}`}
                                        fill="none"
                                        stroke={!liveKnown ? 'var(--mantine-color-indigo-2)' : 'var(--mantine-color-green-2)'}
                                        strokeWidth={1.5}
                                        strokeDasharray="1 7"
                                        strokeLinecap="round"
                                        opacity={0.9}
                                        pointerEvents="none"
                                    >
                                        <animate attributeName="stroke-dashoffset" from="16" to="0" dur="0.6s" repeatCount="indefinite" />
                                    </path>
                                    )}
                                    <rect
                                        x={labelX - (rule.name.length * 3.4 + 10)} y={labelY - 11}
                                        width={rule.name.length * 6.8 + 20} height={20}
                                        fill="var(--raven-surface)"
                                        stroke="var(--raven-border-strong)"
                                        style={{ pointerEvents: 'all', cursor: readOnly ? 'default' : 'pointer' }}
                                        onClick={() => openEditRule(rule)}
                                    />
                                    <text
                                        x={labelX} y={labelY + 4}
                                        textAnchor="middle"
                                        fontSize={11}
                                        fontWeight={600}
                                        fill="var(--mantine-color-text)"
                                        style={{ pointerEvents: 'all', cursor: readOnly ? 'default' : 'pointer' }}
                                        onClick={() => openEditRule(rule)}
                                    >
                                        {rule.name}
                                    </text>
                                </g>
                            );
                        })}
                    </svg>

                    {entities.map((e) => {
                        const pos = positions[e.id];
                        if (!pos) {return null;}
                        const isSelected = selectedNode === e.id;
                        const isOutgoing = e.type === 'FederationOutgoing';
                        const liveKnown = connections.length > 0;
                        const isLive = isEntityLive(e.id);
                        return (
                            <Box
                                key={e.id}
                                pos="absolute"
                                left={pos.x}
                                top={pos.y}
                                w={NODE_WIDTH}
                                h={NODE_HEIGHT}
                                px="sm"
                                bg="var(--raven-surface)"
                                style={{
                                    cursor: 'grab',
                                    userSelect: 'none',
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: 8,
                                    position: 'relative',
                                    border: isSelected
                                        ? '2px solid var(--raven-accent)'
                                        : `1px solid ${isOutgoing ? 'var(--mantine-color-indigo-5)' : 'var(--raven-border-strong)'}`,
                                    transition: 'border-color var(--raven-transition)',
                                }}
                                onPointerDown={(ev) => onNodePointerDown(ev, e.id)}
                                onClick={(ev) => { ev.stopPropagation(); handleNodeClick(e.id); }}
                            >
                                {liveKnown && (
                                    <Tooltip label={isLive ? t('Connected') : t('Disconnected')}>
                                        <Box
                                            style={{
                                                position: 'absolute',
                                                top: -4,
                                                right: -4,
                                                width: 12,
                                                height: 12,
                                                border: '2px solid var(--raven-surface)',
                                                background: isLive ? 'var(--mantine-color-green-5)' : 'var(--mantine-color-red-6)',
                                            }}
                                        />
                                    </Tooltip>
                                )}
                                <Box
                                    style={{
                                        flexShrink: 0,
                                        width: 26,
                                        height: 26,
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        background: isOutgoing ? OUTGOING_TINT : 'var(--raven-hover)',
                                        color: isOutgoing ? 'var(--mantine-color-indigo-text)' : undefined,
                                    }}
                                >
                                    {isOutgoing ? <ArrowSwap20Regular style={{ width: 15, height: 15 }} /> : <Server20Regular style={{ width: 15, height: 15 }} />}
                                </Box>
                                <Stack gap={0} style={{ minWidth: 0 }}>
                                    <Text size="sm" fw={700} truncate style={{ lineHeight: 1.2 }}>
                                        {e.displayName || e.name}
                                    </Text>
                                    <Text size="10px" c="dimmed" truncate style={{ lineHeight: 1.4 }}>
                                        {isOutgoing ? t('Outgoing connection') : t('CA group')}
                                    </Text>
                                </Stack>
                            </Box>
                        );
                    })}

                    {entities.length === 0 && (
                        <Text pos="absolute" top={VIEWPORT_HEIGHT / 2} left={VIEWPORT_WIDTH / 2} maw={VIEWPORT_WIDTH - 40} ta="center" style={{ transform: 'translate(-50%, -50%)' }} c="dimmed" size="sm">
                            {readOnly
                                ? t('The active policy is empty. Connect a server to see it here.')
                                : t('No federation partners yet — add a CA group or an outgoing connection to see them mapped out here.')}
                        </Text>
                    )}
                </Box>
            </Box>

            <Stack gap={6}>
                <Text size="sm" fw={600} c="dimmed">{t('Federation Rules')} {rules.length > 0 && `(${rules.length})`}</Text>
                {rules.length === 0 ? (
                    <Text size="sm" c="dimmed">
                        {readOnly
                            ? t('No rules in the active policy, so no data flows between partners.')
                            : t('No rules yet — connect two partners above to allow data to flow between them.')}
                    </Text>
                ) : (
                    rules.map((rule) => (
                        <Box key={rule.id} p="xs" bg="var(--raven-surface)" style={{ border: '1px solid var(--raven-border)', borderRadius: 'var(--mantine-radius-sm)' }}>
                            <Group gap="xs" wrap="nowrap">
                                <Badge color="indigo" variant="light" style={{ flexShrink: 0 }}>
                                    {filterTypeLabel(rule.filter?.groupsFilterType || 'allGroups')}
                                </Badge>
                                <Group gap={6} style={{ flex: 1, cursor: readOnly ? 'default' : 'pointer', minWidth: 0 }} onClick={() => openEditRule(rule)}>
                                    <Text size="sm" fw={600} truncate>{rule.name}</Text>
                                    <Text size="xs" c="dimmed" style={{ flexShrink: 0 }}>
                                        {entityLabel(rule.source)} &rarr; {entityLabel(rule.destination)}
                                    </Text>
                                </Group>
                                {!readOnly && (
                                    <Tooltip label={t('Remove rule')}>
                                        <ActionIcon color="red" variant="subtle" aria-label={t('Remove rule')} onClick={() => deleteRule(rule.id)}>
                                            <Delete20Regular style={{ width: 16, height: 16 }} />
                                        </ActionIcon>
                                    </Tooltip>
                                )}
                            </Group>
                        </Box>
                    ))
                )}
            </Stack>

            <Modal opened={showRuleModal} onClose={() => setShowRuleModal(false)} title={editingRuleId ? t('Edit Rule') : t('Add Rule')}>
                <Stack gap="sm">
                    <Text size="sm" c="dimmed">
                        {entityLabel(ruleForm.source)} &rarr; {entityLabel(ruleForm.destination)}
                    </Text>
                    <TextInput
                        label={t('Name')}
                        value={ruleForm.name}
                        onChange={(e) => setRuleForm({ ...ruleForm, name: e.currentTarget.value })}
                    />
                    <Select
                        label={t('Group Filter')}
                        value={ruleForm.filter.groupsFilterType}
                        onChange={(v) => setRuleForm({ ...ruleForm, filter: { ...ruleForm.filter, groupsFilterType: (v as any) || 'allGroups' } })}
                        data={[
                            { value: 'allGroups', label: t('All groups') },
                            { value: 'allowed', label: t('Only allowed groups') },
                            { value: 'disallowed', label: t('All except disallowed groups') },
                            { value: 'allowedAndDisallowed', label: t('Allowed, except disallowed') },
                        ]}
                    />
                    {!editingRuleId && (
                        <Switch
                            label={t('Also allow the reverse direction')}
                            description={t('Creates a second rule for destination -> source with the same filter')}
                            checked={ruleForm.bidirectional}
                            onChange={(e) => setRuleForm({ ...ruleForm, bidirectional: e.currentTarget.checked })}
                        />
                    )}
                    {showAllowed && (
                        <TagsInput
                            label={t('Allowed Groups')}
                            data={knownGroups}
                            value={ruleForm.filter.allowedGroups}
                            onChange={(v) => setRuleForm({ ...ruleForm, filter: { ...ruleForm.filter, allowedGroups: v } })}
                        />
                    )}
                    {showDisallowed && (
                        <TagsInput
                            label={t('Disallowed Groups')}
                            data={knownGroups}
                            value={ruleForm.filter.disallowedGroups}
                            onChange={(v) => setRuleForm({ ...ruleForm, filter: { ...ruleForm.filter, disallowedGroups: v } })}
                        />
                    )}
                </Stack>
                <Group justify="space-between" mt="md">
                    {editingRuleId ? (
                        <Button color="red" variant="subtle" onClick={() => { deleteRule(ruleForm.id); setShowRuleModal(false); }}>
                            {t('Delete Rule')}
                        </Button>
                    ) : <div />}
                    <Group>
                        <Button variant="default" onClick={() => setShowRuleModal(false)}>{t('Cancel')}</Button>
                        <Button onClick={saveRule}>{t('Save')}</Button>
                    </Group>
                </Group>
            </Modal>
        </Stack>
    );
}

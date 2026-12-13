/**
 * Users routing: one server box on the board, styled like the connection map's
 * cards (flat). It lists the users routed to that server; they get in through the
 * "Add N selected" button, never through lines or drag and drop.
 */
import React, { forwardRef, useId, useImperativeHandle, useRef, useState } from 'react';
import { ActionIcon, Anchor, Badge, Button, Loader, Menu, ScrollArea, Stack, Text, ThemeIcon, Title, Tooltip } from '@mantine/core';
import {
    Delete20Regular,
    Dismiss20Regular,
    MoreHorizontal20Regular,
    People20Regular,
    Person20Regular,
    PersonAdd20Regular,
    SelectAllOn20Regular,
    Warning20Regular,
} from '@fluentui/react-icons';
import { useTranslation } from 'react-i18next';
import { ReadOnlyTip } from '../../../components/ReadOnlyTip';
import { kindLabel } from '../helpers';
import { KindIcon, StatusBadge } from '../parts';
import type { PartnerStatus } from '../types';
import { usersText } from './helpers';
import classes from './routing.module.css';
import type { Member, MemberKey, RoutingPartner } from './types';

const RAW = { interpolation: { escapeValue: false } } as const;
/** Rows shown before "Show all". */
const ROW_CAP = 8;
const SMALL_ICON = { width: 16, height: 16 };

export interface ServerBoxHandle {
    /** Moves focus to the Add button, or to the heading when Add is disabled. */
    focusAdd: () => void;
}

export interface ServerBoxProps {
    /** null for an orphan: a routed id the policy no longer has. */
    partner: RoutingPartner | null;
    id: string;
    name: string;
    /** Routed users, by name. */
    members: Member[];
    selected: ReadonlySet<MemberKey>;
    readOnly: boolean;
    saving: boolean;
    failed: boolean;
    onAdd: () => void;
    /** Resolves true once the user is gone. */
    onRemove: (member: Member) => Promise<boolean>;
    onRemoveAll: () => void;
    onSelectUsers: () => void;
    onForget: () => void;
    onGoToPartners: () => void;
}

/** Status for the badge: a turned-off partner is "Turned off" whatever the hub says. */
function boxStatus(p: RoutingPartner): PartnerStatus | null {
    return !p.enabled ? 'disabled' : p.status;
}

export const ServerBox = forwardRef<ServerBoxHandle, ServerBoxProps>((props, ref) => {
    const { partner, name, members, selected, readOnly, saving, failed } = props;
    const { t } = useTranslation();
    const headingId = useId();
    const [expanded, setExpanded] = useState(false);
    const addRef = useRef<HTMLButtonElement>(null);
    const headingRef = useRef<HTMLHeadingElement>(null);
    const removeRefs = useRef(new Map<MemberKey, HTMLButtonElement>());
    const orphan = partner === null;

    const here = new Set(members.map((m) => m.key));
    const ticked = [...selected];
    const addable = ticked.filter((k) => !here.has(k)).length;
    const already = ticked.length - addable;
    const canAdd = !orphan && addable > 0;

    useImperativeHandle(ref, () => ({
        focusAdd: () => {
            if (addRef.current && !addRef.current.disabled) { addRef.current.focus(); } else { headingRef.current?.focus(); }
        },
    }));

    async function remove(m: Member, index: number) {
        // Where focus goes once the row is gone: the next row, else the previous one.
        const neighbour = members[index + 1] ?? members[index - 1];
        const ok = await props.onRemove(m);
        if (!ok) { return; }
        requestAnimationFrame(() => {
            const el = neighbour && removeRefs.current.get(neighbour.key);
            if (el) { el.focus(); } else if (addRef.current && !addRef.current.disabled) { addRef.current.focus(); } else { headingRef.current?.focus(); }
        });
    }

    const status = partner ? boxStatus(partner) : null;
    const shown = expanded ? members : members.slice(0, ROW_CAP);
    const disabled = readOnly || saving;

    const addLabel = ticked.length === 0
        ? t('Add selected')
        : addable === 0 ? t('All selected are here') : t('Add {{count}} selected', { count: addable });
    const addTip = ticked.length === 0
        ? t('Tick users on the left first')
        : already > 0 && addable > 0 ? t('{{count}} already routed here', { count: already }) : null;

    const rows = (
        <ul className={classes.routedList} aria-label={t('Users routed to {{name}}', { name, ...RAW })} aria-busy={saving || undefined}>
            {shown.map((m, i) => (
                <li key={m.key} className={classes.routedRow} data-ticked={selected.has(m.key) || undefined}>
                    <Person20Regular style={{ ...SMALL_ICON, color: 'var(--raven-text-muted)', flexShrink: 0 }} aria-hidden />
                    <Text size="sm" truncate title={m.name} style={{ flex: 1, minWidth: 0 }}>{m.name}</Text>
                    {!m.user.active && <Badge size="xs" variant="outline" color="gray">{t('Inactive')}</Badge>}
                    {!orphan && (
                        <ReadOnlyTip>
                            <Tooltip label={t('Remove from this server')} disabled={readOnly}>
                                <ActionIcon
                                    ref={(el) => { if (el) { removeRefs.current.set(m.key, el); } else { removeRefs.current.delete(m.key); } }}
                                    variant="subtle"
                                    color="gray"
                                    size="sm"
                                    aria-label={t('Remove {{user}} from {{name}}', { user: m.name, name, ...RAW })}
                                    disabled={disabled}
                                    onClick={() => remove(m, i)}
                                >
                                    <Dismiss20Regular style={{ width: 14, height: 14 }} />
                                </ActionIcon>
                            </Tooltip>
                        </ReadOnlyTip>
                    )}
                </li>
            ))}
        </ul>
    );

    return (
        <li className={classes.box} data-orphan={orphan || undefined} data-can-add={(!readOnly && canAdd) || undefined}>
            <div className={classes.boxHeader}>
                {orphan ? (
                    <ThemeIcon variant="light" size="lg" color="yellow" aria-hidden><Warning20Regular /></ThemeIcon>
                ) : partner.kind ? (
                    <KindIcon kind={partner.kind} />
                ) : (
                    <ThemeIcon variant="light" size="lg" color="gray" aria-hidden><People20Regular /></ThemeIcon>
                )}
                <Stack gap={1} style={{ flex: 1, minWidth: 0 }}>
                    <Tooltip label={name} openDelay={400}>
                        <Title order={3} size="sm" fw={600} className={classes.boxName} id={headingId} ref={headingRef} tabIndex={-1} lineClamp={1}>
                            {name}
                        </Title>
                    </Tooltip>
                    <Text size="xs" c="dimmed" truncate>
                        {orphan ? t('No longer a partner') : partner.kind ? kindLabel(partner.kind, t) : ''}
                    </Text>
                </Stack>
                {!orphan && (saving ? (
                    <Loader size={16} aria-label={t('Saving')} />
                ) : (
                    <Menu position="bottom-end" withinPortal>
                        <Menu.Target>
                            <ActionIcon variant="subtle" color="gray" size="md" aria-label={t('More actions for {{name}}', { name, ...RAW })}>
                                <MoreHorizontal20Regular style={SMALL_ICON} />
                            </ActionIcon>
                        </Menu.Target>
                        <Menu.Dropdown>
                            <Menu.Item leftSection={<SelectAllOn20Regular style={SMALL_ICON} />} disabled={readOnly || members.length === 0} onClick={props.onSelectUsers}>
                                {t('Select these users')}
                            </Menu.Item>
                            <Menu.Divider />
                            <Menu.Item color="red" leftSection={<Delete20Regular style={SMALL_ICON} />} disabled={readOnly || members.length === 0} onClick={props.onRemoveAll}>
                                {t('Remove all users')}
                            </Menu.Item>
                        </Menu.Dropdown>
                    </Menu>
                ))}
            </div>

            <div className={classes.boxMode}>
                {orphan ? (
                    <Tooltip label={t('This server was removed from the hub, so these routes do nothing.')} multiline maw={280}>
                        <Badge variant="light" color="yellow" tt="none">{t('Not in use')}</Badge>
                    </Tooltip>
                ) : members.length > 0 ? (
                    <Tooltip
                        label={t('Only the users listed here send to {{name}} and receive what it sends. No one else shares with it.', { name, ...RAW })}
                        multiline
                        maw={300}
                    >
                        <Badge variant="light" color="indigo" tt="none">{t('Sharing · {{count}}', { count: members.length })}</Badge>
                    </Tooltip>
                ) : (
                    <Tooltip label={t('No users are routed here, so nothing goes to {{name}} and nothing from it reaches anyone here.', { name, ...RAW })} multiline maw={300}>
                        <Badge variant="light" color="gray" tt="none">{t('Nothing shared')}</Badge>
                    </Tooltip>
                )}
                {status && <StatusBadge status={status} />}
            </div>
            {partner && !partner.enabled && (
                <Text size="xs" c="dimmed" px={12} pb={10}>{t('Turned off. Routes are kept and apply when it\'s back on.')}</Text>
            )}
            {partner && partner.enabled && partner.status === 'error' && (
                <Text size="xs" c="red" px={12} pb={10}>
                    {t('This link has a problem. Routes are saved, but nothing flows to or from {{name}} until it\'s fixed.', { name, ...RAW })}{' '}
                    <Anchor component="button" type="button" size="xs" onClick={props.onGoToPartners}>{t('Check on the Partners tab')}</Anchor>
                </Text>
            )}

            <div className={classes.boxSection}>
                {members.length === 0 ? (
                    <div className={classes.boxEmpty}>
                        <Text size="xs" c="dimmed">{t('No users routed here.')}</Text>
                        {!orphan && <Text size="xs" c="dimmed">{t('Add users to start sharing with this server.')}</Text>}
                    </div>
                ) : expanded ? (
                    <ScrollArea.Autosize mah={320}>{rows}</ScrollArea.Autosize>
                ) : rows}
                {members.length > ROW_CAP && (
                    <Button variant="subtle" size="xs" fullWidth onClick={() => setExpanded((v) => !v)}>
                        {expanded ? t('Show less') : t('Show all {{count}}', { count: members.length })}
                    </Button>
                )}
            </div>

            <div className={classes.boxFooter}>
                {saving ? (
                    <Text size="xs" c="dimmed">{t('Saving…')}</Text>
                ) : failed ? (
                    <Text size="xs" c="red">{t('Not saved')}</Text>
                ) : (
                    <Text size="xs" c="dimmed">
                        {members.length === 0 ? t('No users') : usersText(members.length, t)}
                    </Text>
                )}
                {orphan ? (
                    <ReadOnlyTip>
                        <Button
                            size="xs"
                            color="red"
                            variant="subtle"
                            leftSection={<Delete20Regular style={SMALL_ICON} />}
                            disabled={disabled}
                            loading={saving}
                            onClick={props.onForget}
                            aria-label={t('Forget the routes to {{name}}', { name, ...RAW })}
                        >
                            {t('Forget')}
                        </Button>
                    </ReadOnlyTip>
                ) : (
                    <ReadOnlyTip>
                        <Tooltip label={addTip ?? ''} disabled={!addTip || readOnly}>
                            {/* A span, so the tip still shows while the button is disabled. */}
                            <span style={{ display: 'inline-flex' }}>
                            <Button
                                ref={addRef}
                                size="xs"
                                variant="default"
                                leftSection={<PersonAdd20Regular style={SMALL_ICON} />}
                                disabled={disabled || !canAdd}
                                onClick={props.onAdd}
                            >
                                {addLabel}
                            </Button>
                            </span>
                        </Tooltip>
                    </ReadOnlyTip>
                )}
            </div>
        </li>
    );
});
ServerBox.displayName = 'ServerBox';

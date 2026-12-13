/**
 * Federation Hub, "Users routing" tab: tick local users in the list, add them to one
 * or more server boxes. Users routing is the only way to federate: a server exchanges
 * data only with the users routed to it, both ways, and a server without any shares nothing.
 * State and saving live in useUserRoutes.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Anchor, Button, Checkbox, Group, List, Modal, Popover, Skeleton, Stack, Text, VisuallyHidden } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import { ArrowClockwise20Regular, CheckmarkCircle20Regular, ChevronDown20Regular, ErrorCircle20Regular, Info20Regular, Organization20Regular, Warning20Regular } from '@fluentui/react-icons';
import { useTranslation } from 'react-i18next';
import { cleanName, commonNameFromUid } from '../../../components/federationMap';
import { Panel, Section } from '../../../components/ui';
import { ReadOnlyTip } from '../../../components/ReadOnlyTip';
import { EmptyState } from '../../ServerRequests/shared';
import { EMPTY_ICON, openAdvanced } from '../parts';
import classes from './routing.module.css';
import { ServerBox, type ServerBoxHandle } from './ServerBox';
import { allMembers, usersText } from './helpers';
import type { Member, MemberKey, RoutingPartner } from './types';
import { type RouteLabel, UserList } from './UserList';
import { useUserRoutes } from './useUserRoutes';

const RAW = { interpolation: { escapeValue: false } } as const;

/** A board entry: a live partner, or an orphan (partner null). */
interface BoxEntry {
    id: string;
    name: string;
    partner: RoutingPartner | null;
}

type Confirm =
    /** Adding would take these servers from 0 routed users to some: sharing starts. */
    | { kind: 'start'; ids: string[]; adding: MemberKey[]; run: () => void }
    /** Removing would take this server back to 0 routed users: sharing stops. */
    | { kind: 'stop'; id: string; user?: string; count: number; what: string; run: () => void };

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });

export function UsersRoutingTab({ readOnly, active, onGoToPartners, onChanged }: {
    readOnly: boolean;
    /** False while another tab is showing: the selection is cleared on leaving. */
    active: boolean;
    onGoToPartners: () => void;
    /** A save succeeded: the page reloads its partners (their routed_users counts). */
    onChanged?: () => void;
}) {
    const { t } = useTranslation();
    const r = useUserRoutes();
    const { data, selected, pending, clear } = r;
    const isPhone = useMediaQuery('(max-width: 48em)') ?? false;
    const [failed, setFailed] = useState<ReadonlySet<string>>(() => new Set());
    const [confirm, setConfirm] = useState<Confirm | null>(null);
    const [announce, setAnnounce] = useState('');
    const announceTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const boxRefs = useRef(new Map<string, ServerBoxHandle>());
    const boardRef = useRef<HTMLUListElement>(null);

    // The tab stays mounted while hidden: partners can be added, removed or re-keyed on the
    // Partners tab meanwhile, so read the routes again each time the tab is shown again.
    const wasActive = useRef(active);
    const { reload } = r;
    useEffect(() => {
        if (!active) { clear(); } else if (!wasActive.current) { void reload(); }
        wasActive.current = active;
    }, [active, clear, reload]);
    useEffect(() => () => clearTimeout(announceTimer.current), []);

    const say = useCallback((msg: string) => {
        clearTimeout(announceTimer.current);
        setAnnounce(msg);
        announceTimer.current = setTimeout(() => setAnnounce(''), 1500);
    }, []);

    const hubError = data?.error ?? null;
    const partners = useMemo(() => [...(data?.partners ?? [])].sort(byName), [data]);
    const partnerById = useMemo(() => new Map(partners.map((p) => [p.id, p])), [partners]);
    const orphanIds = useMemo(() => new Set(r.orphans.map((o) => o.id)), [r.orphans]);

    const fallbackName = useCallback((id: string) => cleanName(id) || commonNameFromUid(id) || t('Unknown server'), [t]);
    const labelOf = useCallback((id: string): RouteLabel => {
        const p = partnerById.get(id);
        return p ? { name: p.name, orphan: false } : { name: fallbackName(id), orphan: orphanIds.has(id) };
    }, [partnerById, orphanIds, fallbackName]);

    const boxes: BoxEntry[] = useMemo(() => [
        ...partners.map((p) => ({ id: p.id, name: p.name, partner: p })),
        ...r.orphans.map((o) => ({ id: o.id, name: fallbackName(o.id), partner: null })).sort(byName),
    ], [partners, r.orphans, fallbackName]);
    const nameOf = (id: string) => boxes.find((b) => b.id === id)?.name ?? fallbackName(id);

    const members = useMemo(() => (data ? allMembers(data) : []), [data]);
    const sharing = partners.filter((p) => r.membersOf(p.id).length > 0).length;
    const routed = members.filter((m) => m.partners.some((id) => partnerById.has(id))).length;

    const markFailed = (id: string, bad: boolean) => setFailed((prev) => {
        if (prev.has(id) === bad) { return prev; }
        const next = new Set(prev);
        if (bad) { next.add(id); } else { next.delete(id); }
        return next;
    });

    /** Runs one partner's save; tracks "Not saved" and tells the page on success. */
    async function track(id: string, op: () => Promise<boolean>) {
        const ok = await op();
        markFailed(id, !ok);
        if (ok) { onChanged?.(); }
        return ok;
    }

    /** The ticked keys not yet routed to this partner. */
    const newTo = (id: string) => {
        const here = new Set(r.membersOf(id).map((m) => m.key));
        return [...selected].filter((k) => !here.has(k));
    };
    const addableTo = (id: string) => newTo(id).length;

    function addToBox(id: string) {
        const adding = newTo(id);
        if (!adding.length) { return; }
        const run = async () => {
            if (await track(id, () => r.addSelectedTo(id))) {
                say(t('Added {{what}} to {{name}}', { what: usersText(adding.length, t), name: nameOf(id), ...RAW }));
            }
            boxRefs.current.get(id)?.focusAdd();
        };
        if (r.membersOf(id).length === 0) { setConfirm({ kind: 'start', ids: [id], adding, run }); } else { void run(); }
    }

    function addToMany(ids: string[]) {
        const chosen = ids.filter((id) => addableTo(id) > 0);
        if (!chosen.length) { return; }
        // Users new to at least one chosen server: some may already be on others.
        const fresh = new Set(chosen.flatMap(newTo));
        const adding = [...selected].filter((k) => fresh.has(k));
        const run = async () => {
            // One call per partner from the same render: each adds the same ticked users.
            const results = await Promise.all(chosen.map((id) => track(id, () => r.addSelectedTo(id))));
            const done = results.filter(Boolean).length;
            if (done === chosen.length) {
                notifications.show({
                    color: 'green',
                    icon: <CheckmarkCircle20Regular />,
                    title: t('Users routed'),
                    message: t('Added {{what}} to {{servers}} servers.', { what: usersText(adding.length, t), servers: done, ...RAW }),
                });
            } else if (done > 0) {
                const names = chosen.filter((_, i) => !results[i]).map(nameOf).join(', ');
                notifications.show({
                    color: 'yellow',
                    icon: <Warning20Regular />,
                    title: t('Added to {{done}} of {{total}} servers', { done, total: chosen.length }),
                    message: t('Couldn\'t update {{names}}.', { names, ...RAW }),
                });
            }
        };
        const empty = chosen.filter((id) => r.membersOf(id).length === 0);
        if (empty.length) { setConfirm({ kind: 'start', ids: empty, adding, run }); } else { void run(); }
    }

    function removeOne(id: string, member: Member): Promise<boolean> {
        const go = async () => {
            const ok = await track(id, () => r.removeMember(id, member.key));
            if (ok) { say(t('Removed {{user}} from {{name}}', { user: member.name, name: nameOf(id), ...RAW })); }
            return ok;
        };
        if (r.membersOf(id).length > 1) { return go(); }
        // The last one routed: confirm first. Focus is handled after the modal instead.
        setConfirm({
            kind: 'stop', id, user: member.name, count: 1, what: usersText(1, t),
            run: () => { void go().then(() => boxRefs.current.get(id)?.focusAdd()); },
        });
        return Promise.resolve(false);
    }

    function removeAll(id: string) {
        const all = r.membersOf(id);
        setConfirm({
            kind: 'stop', id, count: all.length, what: usersText(all.length, t),
            run: async () => {
                // PUT [] for this partner (the hook's forget is exactly that).
                if (await track(id, () => r.forgetOrphan(id))) {
                    say(t('Removed all users from {{name}}', { name: nameOf(id), ...RAW }));
                }
                boxRefs.current.get(id)?.focusAdd();
            },
        });
    }

    async function forget(id: string) {
        if (await track(id, () => r.forgetOrphan(id))) {
            say(t('Forgot the routes to {{name}}', { name: nameOf(id), ...RAW }));
            requestAnimationFrame(() => boardRef.current?.focus());
        }
    }

    // ---- states before the board ----
    if (!data) {
        if (r.loading) {
            return (
                <div className={classes.layout} aria-busy>
                    <Skeleton h={480} />
                    <Stack gap="md"><Skeleton h={180} /><Skeleton h={180} /><Skeleton h={180} /></Stack>
                </div>
            );
        }
        return (
            <Alert color="red" variant="light" icon={<ErrorCircle20Regular />} title={t('Couldn\'t load user routes')}>
                <Stack gap="xs" align="flex-start">
                    <Text size="sm">{r.error}</Text>
                    <Button size="xs" variant="light" leftSection={<ArrowClockwise20Regular style={{ width: 14, height: 14 }} />} onClick={() => r.reload()}>
                        {t('Try again')}
                    </Button>
                </Stack>
            </Alert>
        );
    }

    if (!hubError && boxes.length === 0) {
        return (
            <Panel p="lg">
                <EmptyState
                    icon={<Organization20Regular style={EMPTY_ICON} />}
                    color="blue"
                    title={t('No servers to route to yet')}
                    description={t('Connect a server on the Partners tab first. Then come back here to choose which users it receives.')}
                    action={<Button mt="sm" onClick={onGoToPartners}>{t('Go to Partners')}</Button>}
                />
            </Panel>
        );
    }

    const anyRoutes = partners.some((p) => r.membersOf(p.id).length > 0);
    const selectedText = usersText(selected.size, t);
    const confirmName = confirm?.kind === 'stop' ? nameOf(confirm.id) : confirm?.ids.length === 1 ? nameOf(confirm.ids[0]) : '';
    const selectionActions = (
        <AddToServersButton
            partners={partners}
            what={selectedText}
            readOnly={readOnly}
            busy={pending}
            addableTo={addableTo}
            onSubmit={addToMany}
        />
    );

    return (
        <Section
            mb={0}
            title={t('Route users to servers')}
            description={t('Users routing is the only way to share with other servers. Tick users on the left and add them to a server: only those users send to it and receive what it sends. A server with no routed users shares nothing.')}
            actions={!hubError && (
                <Text size="xs" c="dimmed">
                    {t('Sharing with {{sharing}} of {{total}} servers · {{what}} routed', { sharing, total: partners.length, what: usersText(routed, t), ...RAW })}
                </Text>
            )}
        >
            <VisuallyHidden role="status" aria-live="polite" aria-atomic="true">{announce}</VisuallyHidden>

            <Stack gap="sm" mb="md">
                {hubError && (
                    <Alert color="red" variant="light" icon={<ErrorCircle20Regular />} title={t('Couldn\'t read the Federation Hub')}>
                        <Text size="sm">{hubError}</Text>
                        <Text size="sm" mt={4}>
                            {t('The routes below are kept, but servers can\'t be listed or changed until the hub answers.')}{' '}
                            <Anchor component="button" type="button" size="sm" onClick={() => openAdvanced()}>{t('Open Advanced')}</Anchor>
                        </Text>
                    </Alert>
                )}
                {!hubError && r.error && (
                    <Alert color="red" variant="light" icon={<ErrorCircle20Regular />} title={t('Couldn\'t load user routes')}>
                        <Group justify="space-between" gap="sm">
                            <Text size="sm">{r.error}</Text>
                            <Button size="xs" variant="light" onClick={() => r.reload()}>{t('Try again')}</Button>
                        </Group>
                    </Alert>
                )}
                {!hubError && partners.length > 0 && !anyRoutes && (
                    <Alert color="blue" variant="light" icon={<Info20Regular />} title={t('Nothing is shared yet')}>
                        {t('No users are routed, so no server receives anything from here and nothing from them reaches anyone here. To start sharing with a server, tick the users on the left and add them to it.')}
                    </Alert>
                )}
                {r.orphans.length > 0 && (
                    <Alert color="yellow" variant="light" icon={<Warning20Regular />}>
                        {r.orphans.length === 1
                            ? t('1 removed server still has users routed to it. Those routes do nothing now; forget them below.')
                            : t('{{count}} removed servers still have users routed to them. Those routes do nothing now; forget them below.', { count: r.orphans.length })}
                    </Alert>
                )}
            </Stack>

            <div className={classes.layout}>
                <UserList
                    members={members}
                    selected={selected}
                    readOnly={readOnly}
                    labelOf={labelOf}
                    onToggle={r.toggle}
                    onSelectAll={r.selectAll}
                    onClear={r.clear}
                    showFooter={!isPhone}
                />
                <ul id="routing-board" ref={boardRef} tabIndex={-1} className={classes.board} aria-label={t('Servers')}>
                    {!isPhone && (
                        <li className={classes.boardBar}>
                            {selected.size > 0 ? (
                                <>
                                    <Text size="sm" fw={600}>
                                        {t('{{what}} selected', { what: selectedText, ...RAW })}
                                    </Text>
                                    {selectionActions}
                                    <Button size="xs" variant="subtle" onClick={() => r.clear()}>{t('Clear selection')}</Button>
                                </>
                            ) : (
                                <Text size="sm" c="dimmed">
                                    {hubError
                                        ? t('No servers can be shown while the hub can\'t be read.')
                                        : t('Tick users on the left, then add them to a server.')}
                                </Text>
                            )}
                        </li>
                    )}
                    {boxes.map((b) => (
                        <ServerBox
                            key={b.id}
                            ref={(h) => { if (h) { boxRefs.current.set(b.id, h); } else { boxRefs.current.delete(b.id); } }}
                            id={b.id}
                            name={b.name}
                            partner={b.partner}
                            members={r.membersOf(b.id)}
                            selected={selected}
                            readOnly={readOnly}
                            saving={pending.has(b.id)}
                            failed={failed.has(b.id)}
                            onAdd={() => addToBox(b.id)}
                            onRemove={(u) => removeOne(b.id, u)}
                            onRemoveAll={() => removeAll(b.id)}
                            onSelectUsers={() => r.selectAll(r.membersOf(b.id).map((m) => m.key))}
                            onForget={() => forget(b.id)}
                            onGoToPartners={onGoToPartners}
                        />
                    ))}
                </ul>
            </div>

            {isPhone && selected.size > 0 && (
                <>
                    <div className={classes.phoneBarSpacer} />
                    <div className={classes.phoneBar} role="region" aria-label={t('Selection')}>
                        <Group justify="space-between" wrap="nowrap" gap="xs">
                            <Text size="sm" fw={600}>{t('{{count}} selected', { count: selected.size })}</Text>
                            <Group gap="xs" wrap="nowrap">
                                {selectionActions}
                                <Button size="xs" variant="subtle" onClick={() => r.clear()}>{t('Clear')}</Button>
                            </Group>
                        </Group>
                    </div>
                </>
            )}

            <Modal
                opened={confirm !== null}
                onClose={() => setConfirm(null)}
                fullScreen={isPhone}
                centered
                title={(
                    <Text fw={700}>
                        {confirm?.kind === 'start'
                            ? (confirm.ids.length === 1
                                ? t('Start sharing with {{name}}?', { name: confirmName, ...RAW })
                                : t('Start sharing with {{count}} servers?', { count: confirm.ids.length }))
                            : t('Stop sharing with {{name}}?', { name: confirmName, ...RAW })}
                    </Text>
                )}
            >
                {confirm?.kind === 'start' && (
                    <Stack gap="sm">
                        <Text size="sm">
                            {confirm.adding.length === 1
                                ? t('Nothing is shared with {{name}} right now. After this, only the {{what}} you add sends to it and receives what it sends. No one else shares with it.', {
                                    name: confirm.ids.length === 1 ? confirmName : t('these servers'),
                                    what: t('user'),
                                    ...RAW,
                                })
                                : t('Nothing is shared with {{name}} right now. After this, only the {{what}} you add send to it and receive what it sends. No one else shares with it.', {
                                    name: confirm.ids.length === 1 ? confirmName : t('these servers'),
                                    what: usersText(confirm.adding.length, t),
                                    ...RAW,
                                })}
                        </Text>
                        {confirm.ids.length > 1 && (
                            <>
                                <Text size="sm">{t('Sharing starts with:')}</Text>
                                <List size="sm">{confirm.ids.map((id) => <List.Item key={id}>{nameOf(id)}</List.Item>)}</List>
                            </>
                        )}
                    </Stack>
                )}
                {confirm?.kind === 'stop' && (
                    <Text size="sm">
                        {confirm.user && confirm.count === 1
                            ? t('{{user}} is the last user routed here. Without any routed users, nothing is shared with {{name}}: nothing goes to it and nothing from it reaches anyone here.', { user: confirm.user, name: confirmName, ...RAW })
                            : t('This removes all {{what}} routed here. Without any routed users, nothing is shared with {{name}}: nothing goes to it and nothing from it reaches anyone here.', { what: confirm.what, name: confirmName, ...RAW })}
                    </Text>
                )}
                <Group justify="flex-end" mt="lg" gap="sm">
                    <Button variant="default" onClick={() => setConfirm(null)}>{t('Cancel')}</Button>
                    {confirm?.kind === 'start' ? (
                        <Button onClick={() => { const c = confirm; setConfirm(null); c.run(); }}>{t('Start sharing')}</Button>
                    ) : (
                        <Button color="red" onClick={() => { const c = confirm; setConfirm(null); c?.run(); }}>{t('Remove and stop sharing')}</Button>
                    )}
                </Group>
            </Modal>
        </Section>
    );
}

/** "Add to servers…": adds the ticked users to several servers in one go. */
function AddToServersButton({ partners, what, readOnly, busy, addableTo, onSubmit }: {
    partners: RoutingPartner[];
    /** The selection in words, e.g. "3 users". */
    what: string;
    readOnly: boolean;
    busy: ReadonlySet<string>;
    addableTo: (id: string) => number;
    onSubmit: (ids: string[]) => void;
}) {
    const { t } = useTranslation();
    const [opened, setOpened] = useState(false);
    const [chosen, setChosen] = useState<string[]>([]);

    useEffect(() => { if (!opened) { setChosen([]); } }, [opened]);

    return (
        <Popover opened={opened} onChange={setOpened} position="bottom-start" width={300} trapFocus withinPortal>
            <Popover.Target>
                <span style={{ display: 'inline-flex' }}>
                    <ReadOnlyTip>
                        <Button
                            size="xs"
                            disabled={readOnly || partners.length === 0}
                            rightSection={<ChevronDown20Regular style={{ width: 14, height: 14 }} />}
                            onClick={() => setOpened((o) => !o)}
                            aria-expanded={opened}
                        >
                            {t('Add to servers…')}
                        </Button>
                    </ReadOnlyTip>
                </span>
            </Popover.Target>
            <Popover.Dropdown>
                <Checkbox.Group
                    value={chosen}
                    onChange={setChosen}
                    label={(
                        <Text size="xs" fw={600} tt="uppercase" c="dimmed">
                            {t('Add {{what}} to', { what, ...RAW })}
                        </Text>
                    )}
                >
                    <Stack gap="xs" mt="xs" mah={300} style={{ overflowY: 'auto' }}>
                        {partners.map((p, i) => {
                            const full = addableTo(p.id) === 0;
                            return (
                                <Checkbox
                                    key={p.id}
                                    value={p.id}
                                    label={p.name}
                                    description={full ? t('Already has all of them') : undefined}
                                    disabled={full || busy.has(p.id)}
                                    data-autofocus={i === 0 || undefined}
                                />
                            );
                        })}
                    </Stack>
                </Checkbox.Group>
                <Group justify="flex-end" gap="xs" mt="md">
                    <Button size="xs" variant="default" onClick={() => setOpened(false)}>{t('Cancel')}</Button>
                    <Button
                        size="xs"
                        disabled={chosen.length === 0}
                        onClick={() => { const ids = chosen; setOpened(false); onSubmit(ids); }}
                    >
                        {chosen.length === 1 ? t('Add to 1 server') : t('Add to {{count}} servers', { count: chosen.length })}
                    </Button>
                </Group>
            </Popover.Dropdown>
        </Popover>
    );
}

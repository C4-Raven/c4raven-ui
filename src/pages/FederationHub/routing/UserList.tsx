/** Users routing: the left-hand list of local users, ticked to add them to server boxes. */
import React, { useEffect, useId, useMemo, useState } from 'react';
import { Anchor, Badge, Button, Checkbox, CloseButton, Divider, Group, SegmentedControl, Select, Stack, Text, TextInput, Title, Tooltip, VisuallyHidden } from '@mantine/core';
import { People20Regular, Search20Regular } from '@fluentui/react-icons';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Panel } from '../../../components/ui';
import { ReadOnlyTip } from '../../../components/ReadOnlyTip';
import { EmptyState } from '../../ServerRequests/shared';
import { EMPTY_ICON } from '../parts';
import { getUserFilters } from './api';
import { filterMembers } from './helpers';
import classes from './routing.module.css';
import type { Member, MemberKey, UserFilter } from './types';

const RAW = { interpolation: { escapeValue: false } } as const;
/** Lists longer than this render only the first RENDER_CAP matches. */
const BIG_LIST = 500;
const RENDER_CAP = 200;

type Show = 'all' | 'filter' | 'routed' | 'unrouted';

/** A routed partner id as the list shows it: its name, and whether it is still a partner. */
export interface RouteLabel {
    name: string;
    /** Yellow badge: routed to a server that left the policy. */
    orphan: boolean;
}

export function UserList({ members, selected, readOnly, labelOf, onToggle, onSelectAll, onClear, showFooter }: {
    /** Users by name (see allMembers). */
    members: Member[];
    selected: ReadonlySet<MemberKey>;
    readOnly: boolean;
    labelOf: (partnerId: string) => RouteLabel;
    onToggle: (key: MemberKey) => void;
    onSelectAll: (keys: MemberKey[]) => void;
    /** Unticks these keys, or everything when omitted. */
    onClear: (keys?: MemberKey[]) => void;
    /** The count and "Clear selection" footer (desktop; phone uses the fixed bar). */
    showFooter: boolean;
}) {
    const { t } = useTranslation();
    const titleId = useId();
    const listId = useId();
    const [query, setQuery] = useState('');
    const [show, setShow] = useState<Show>('all');
    // The Users page's saved filters (e.g. "7 SQN"); null when this admin can't read them.
    const [filters, setFilters] = useState<UserFilter[] | null>(null);
    const [filterId, setFilterId] = useState<string | null>(null);

    useEffect(() => {
        let live = true;
        getUserFilters()
            .then((f) => { if (live) { setFilters(f); } })
            .catch(() => { if (live) { setFilters(null); } });
        return () => { live = false; };
    }, []);

    const filter = show === 'filter'
        ? (filters ?? []).find((f) => String(f.id) === filterId) ?? (filters ?? [])[0] ?? null
        : null;

    const matches = useMemo(() => {
        const inFilter = filter ? new Set(filter.usernames) : null;
        return filterMembers(members, query).filter((m) => {
            switch (show) {
                // Users page filters hold usernames
                case 'filter': return inFilter ? inFilter.has(m.user.username) : false;
                case 'routed': return m.partners.length > 0;
                case 'unrouted': return m.partners.length === 0;
                default: return true;
            }
        });
    }, [members, query, show, filter]);
    const capped = members.length > BIG_LIST && matches.length > RENDER_CAP;
    const shown = capped ? matches.slice(0, RENDER_CAP) : matches;
    const matchIds = matches.map((m) => m.key);
    const tickedShown = matchIds.filter((id) => selected.has(id)).length;
    const allTicked = matchIds.length > 0 && tickedShown === matchIds.length;

    const noMatch = query.trim()
        ? t('No users match "{{query}}"', { query: query.trim(), ...RAW })
        : show === 'filter'
            ? (filter ? t('No users in {{name}}', { name: filter.name, ...RAW }) : t('No filters yet. Make them on the Users page.'))
            : show === 'routed' ? t('No routed users')
            : t('Everyone is routed somewhere');
    const searchLabel = t('Search users');

    return (
        <Panel p={0} className={classes.listPanel}>
            <a href="#routing-board" className={classes.skipLink}>{t('Skip to servers')}</a>
            <Stack gap="sm" p="md">
                <Group justify="space-between" wrap="nowrap">
                    <Title order={3} size="sm" fw={600} id={titleId}>{t('Local users')}</Title>
                    <Badge variant="light" color="gray">{members.length}</Badge>
                </Group>
                <TextInput
                    size="sm"
                    placeholder={searchLabel}
                    aria-label={searchLabel}
                    leftSection={<Search20Regular style={{ width: 16, height: 16 }} />}
                    value={query}
                    onChange={(e) => setQuery(e.currentTarget.value)}
                    rightSection={query ? <CloseButton size="sm" aria-label={t('Clear search')} onClick={() => setQuery('')} /> : null}
                />
                <SegmentedControl
                    size="xs"
                    fullWidth
                    aria-label={t('Show')}
                    value={show}
                    onChange={(v) => setShow(v as Show)}
                    data={[
                        { value: 'all', label: t('All') },
                        ...(filters !== null ? [{ value: 'filter', label: t('Filters') }] : []),
                        { value: 'routed', label: t('Routed') },
                        { value: 'unrouted', label: t('Not routed') },
                    ]}
                />
                {show === 'filter' && (filters && filters.length > 0 ? (
                    <Select
                        size="sm"
                        aria-label={t('Filter')}
                        placeholder={t('Choose a filter')}
                        allowDeselect={false}
                        searchable={filters.length > 8}
                        value={filter ? String(filter.id) : null}
                        onChange={setFilterId}
                        data={filters.map((f) => ({ value: String(f.id), label: `${f.name} (${f.usernames.length})` }))}
                    />
                ) : (
                    <Text size="xs" c="dimmed">
                        {t('No filters yet.')}{' '}
                        <Anchor component={Link} to="/users" size="xs">{t('Make them on the Users page')}</Anchor>
                    </Text>
                ))}
                <ReadOnlyTip>
                    <Checkbox
                        label={filter && !query.trim()
                            ? t('Select all {{count}} in {{name}}', { count: matches.length, name: filter.name, ...RAW })
                            : capped
                            ? t('Select all {{count}} matches', { count: matches.length })
                            : t('Select all {{count}} shown', { count: matches.length })}
                        checked={allTicked}
                        indeterminate={tickedShown > 0 && !allTicked}
                        disabled={readOnly || matches.length === 0}
                        aria-controls={listId}
                        onChange={() => (allTicked ? onClear(matchIds) : onSelectAll(matchIds))}
                    />
                </ReadOnlyTip>
            </Stack>
            <Divider />
            <div className={classes.listScroll} role="group" aria-labelledby={titleId}>
                {members.length === 0 ? (
                    <EmptyState
                        icon={<People20Regular style={EMPTY_ICON} />}
                        title={t('No local users')}
                        description={t('Create accounts on the Users page. They\'ll show up here.')}
                        action={<Button variant="default" size="xs" component={Link} to="/users">{t('Open Users')}</Button>}
                    />
                ) : shown.length === 0 ? (
                    <Text size="sm" c="dimmed" ta="center" py="lg">{noMatch}</Text>
                ) : (
                    <ul id={listId} className={classes.userList} aria-labelledby={titleId}>
                        {shown.map((m) => (
                            <MemberRow key={m.key} member={m} checked={selected.has(m.key)} readOnly={readOnly} labelOf={labelOf} onToggle={onToggle} />
                        ))}
                    </ul>
                )}
                {capped && (
                    <Text size="xs" c="dimmed" ta="center" py="sm">
                        {t('Showing {{shown}} of {{count}}. Search to narrow the list.', { shown: RENDER_CAP, count: matches.length })}
                    </Text>
                )}
            </div>
            {showFooter && selected.size > 0 && (
                <>
                    <Divider />
                    <Group justify="space-between" p="sm">
                        <Text size="sm" fw={600}>{t('{{count}} selected', { count: selected.size })}</Text>
                        <Button size="xs" variant="subtle" onClick={() => onClear()}>{t('Clear selection')}</Button>
                    </Group>
                </>
            )}
        </Panel>
    );
}

function MemberRow({ member, checked, readOnly, labelOf, onToggle }: {
    member: Member;
    checked: boolean;
    readOnly: boolean;
    labelOf: (partnerId: string) => RouteLabel;
    onToggle: (key: MemberKey) => void;
}) {
    const { t } = useTranslation();
    const descId = useId();
    const routes = member.partners.map((id) => ({ id, ...labelOf(id) }))
        .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
    const names = routes.map((r) => r.name).join(', ');
    const inactive = !member.user.active;
    const description = [
        routes.length ? t('Routed to: {{names}}', { names, ...RAW }) : t('Not routed'),
        inactive ? t('Inactive') : '',
    ].filter(Boolean).join('. ');

    function rowClick(e: React.MouseEvent) {
        // The checkbox and its label toggle natively; the rest of the row toggles here.
        if (readOnly || (e.target as HTMLElement).closest('input, label')) { return; }
        onToggle(member.key);
    }

    return (
        // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions -- the checkbox is the keyboard control; this only widens the mouse target
        <li className={classes.userRow} data-checked={checked || undefined} data-disabled={readOnly || undefined} onClick={rowClick}>
            <Checkbox
                checked={checked}
                disabled={readOnly}
                onChange={() => onToggle(member.key)}
                aria-describedby={descId}
                styles={{ root: { flex: 1, minWidth: 0 }, body: { alignItems: 'center' }, labelWrapper: { minWidth: 0 } }}
                label={(
                    <Text size="sm" truncate title={member.name} c={inactive ? 'dimmed' : undefined} component="span" display="block">
                        {member.name}
                    </Text>
                )}
            />
            <VisuallyHidden id={descId}>{description}</VisuallyHidden>
            {inactive && <Badge size="xs" variant="outline" color="gray" aria-hidden>{t('Inactive')}</Badge>}
            {routes.length > 0 && (
                <Tooltip label={t('Routed to: {{names}}', { names, ...RAW })} multiline maw={280}>
                    <Group gap={4} wrap="nowrap" aria-hidden style={{ flexShrink: 0 }}>
                        {routes.slice(0, 2).map((r) => (
                            <Badge key={r.id} size="xs" variant="light" color={r.orphan ? 'yellow' : 'indigo'} tt="none" maw={96}>{r.name}</Badge>
                        ))}
                        {routes.length > 2 && (
                            <Badge size="xs" variant="outline" color="gray" tt="none">{t('+{{count}}', { count: routes.length - 2 })}</Badge>
                        )}
                    </Group>
                </Tooltip>
            )}
        </li>
    );
}

import React from 'react';
import { Alert, Button, Divider, Group, Select, Stack, Switch, TagsInput, Text } from '@mantine/core';
import { ArrowDownLeft20Regular, ArrowUpRight20Regular, PeopleList20Regular, Prohibited20Regular, Warning20Regular } from '@fluentui/react-icons';
import { useTranslation } from 'react-i18next';
import { receiveFilterWarning } from './helpers';
import { EVERYTHING, type FilterType, type PartnerKind, type ShareFilter } from './types';

const RAW = { interpolation: { escapeValue: false } } as const;

function FilterEditor({ title, description, icon, value, onChange, error, suggestions, warn }: {
    title: string;
    description: string;
    icon: React.ReactNode;
    value: ShareFilter;
    onChange: (f: ShareFilter) => void;
    error?: string;
    suggestions: string[];
    warn: boolean;
}) {
    const { t } = useTranslation();
    const blocked = value.type === 'none';
    const limited = value.type !== 'allGroups' && !blocked;
    const showAllowed = value.type === 'allowed' || value.type === 'allowedAndDisallowed';
    const showBlocked = value.type === 'disallowed' || value.type === 'allowedAndDisallowed';
    return (
        <Stack gap="sm">
            <div>
                <Text fw={600} size="sm" component="div" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    {icon}{title}
                </Text>
                <Text size="xs" c="dimmed">{description}</Text>
            </div>
            {blocked && (
                <Alert color="red" variant="light" icon={<Prohibited20Regular />} py="xs" title={t('Nothing flows this way')}>
                    <Stack gap="xs">
                        <Text size="xs">{t('The active policy has no rule for this direction, so the hub blocks all of it. Choose Everything to fix it.')}</Text>
                        <Group gap="xs">
                            <Button size="xs" color="red" onClick={() => onChange({ ...EVERYTHING })}>{t('Choose Everything')}</Button>
                            <Button size="xs" variant="subtle" onClick={() => onChange({ type: 'allowed', allowed: [], disallowed: [] })}>{t('Only some groups')}</Button>
                        </Group>
                    </Stack>
                </Alert>
            )}
            {!blocked && <Switch
                label={limited ? t('Only some groups') : t('Everything')}
                description={limited
                    ? t('Turn off to accept every group again (recommended).')
                    : t('Every group is accepted. Turn on to limit it by group (advanced).')}
                checked={limited}
                onChange={(e) => onChange(e.currentTarget.checked
                    ? { type: 'allowed', allowed: value.allowed, disallowed: value.disallowed }
                    : { ...EVERYTHING })}
            />}
            {limited && (
                <>
                    <Select
                        label={t('How to limit it')}
                        value={value.type}
                        onChange={(v) => onChange({ ...value, type: (v as FilterType) || 'allowed' })}
                        data={[
                            { value: 'allowed', label: t('Only the groups I list') },
                            { value: 'disallowed', label: t('Everything except the groups I list') },
                            { value: 'allowedAndDisallowed', label: t('Only listed groups, minus blocked ones') },
                        ]}
                        allowDeselect={false}
                        comboboxProps={{ withinPortal: true }}
                    />
                    {showAllowed && (
                        <TagsInput
                            label={t('Allowed groups')}
                            description={t('Type a group name and press Enter')}
                            data={suggestions}
                            value={value.allowed}
                            onChange={(allowed) => onChange({ ...value, allowed })}
                            clearable
                            comboboxProps={{ withinPortal: true }}
                        />
                    )}
                    {showBlocked && (
                        <TagsInput
                            label={t('Blocked groups')}
                            description={t('Type a group name and press Enter')}
                            data={suggestions}
                            value={value.disallowed}
                            onChange={(disallowed) => onChange({ ...value, disallowed })}
                            clearable
                            comboboxProps={{ withinPortal: true }}
                        />
                    )}
                </>
            )}
            {error && <Text size="sm" c="red">{error}</Text>}
            {warn && (
                <Alert color="yellow" variant="light" icon={<Warning20Regular />} py="xs">
                    {t('Raven servers don\'t label their traffic with federation groups, so a group filter on traffic coming from a Raven lets nothing through. Choose Everything here; Users routing on each server decides who shares.')}
                </Alert>
            )}
        </Stack>
    );
}

/**
 * "What we send them", read only: Users routing is the only way to share. A server with
 * no routed users gets nothing from here (and what it sends reaches no one here).
 */
function SendByRouting({ routedUsers, partnerName, onOpenRouting }: {
    /** Users routed to this partner; undefined in the wizard (the partner doesn't exist yet). */
    routedUsers?: number;
    partnerName: string;
    onOpenRouting?: () => void;
}) {
    const { t } = useTranslation();
    const name = partnerName.trim() || t('this server');
    let text: string;
    if (routedUsers === undefined) {
        text = t('Nothing is shared with a new server until you route users to it. After connecting, open the Users routing tab and add the users who should send to {{name}} and receive what it sends.', { name, ...RAW });
    } else if (routedUsers <= 0) {
        text = t('Nothing is shared: no users are routed to {{name}}. Add users on the Users routing tab to start sharing with it.', { name, ...RAW });
    } else if (routedUsers === 1) {
        text = t('Set by Users routing: only the 1 user routed to {{name}} sends to it and receives from it.', { name, ...RAW });
    } else {
        text = t('Set by Users routing: only the {{count}} users routed to {{name}} send to it and receive from it.', { count: routedUsers, name, ...RAW });
    }
    return (
        <Stack gap="sm">
            <div>
                <Text fw={600} size="sm" component="div" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <ArrowUpRight20Regular style={{ width: 16, height: 16 }} />{t('What we send them')}
                </Text>
                <Text size="xs" c="dimmed">{t('Chosen per user on the Users routing tab.')}</Text>
            </div>
            <Alert color={routedUsers ? 'indigo' : 'gray'} variant="light" icon={<PeopleList20Regular />} py="xs">
                <Stack gap="xs" align="flex-start">
                    <Text size="xs">{text}</Text>
                    {onOpenRouting && (
                        <Button size="xs" variant="light" onClick={onOpenRouting}>
                            {routedUsers ? t('Change on the Users routing tab') : t('Route users')}
                        </Button>
                    )}
                </Stack>
            </Alert>
        </Stack>
    );
}

/** Step "What to share": used by the wizard and by the partner editor. */
export default function ShareStep({
    kind, partnerName, routedUsers, onOpenRouting, receive, onReceive, interconnected, onInterconnected, suggestions, errors,
}: {
    kind: PartnerKind;
    partnerName: string;
    /** Users routed to the partner (editor); omitted in the wizard. */
    routedUsers?: number;
    /** Shows the Users routing tab (editor only). */
    onOpenRouting?: () => void;
    receive: ShareFilter;
    onReceive: (f: ShareFilter) => void;
    interconnected: boolean;
    onInterconnected: (v: boolean) => void;
    suggestions: string[];
    errors: { receive?: string };
}) {
    const { t } = useTranslation();
    return (
        <Stack gap="md">
            <Text size="sm" c="dimmed">
                {t('Users routing decides who shares with this server, both ways. Here you only set what the hub accepts from them; "Everything" is right for almost every setup.')}
            </Text>
            <SendByRouting routedUsers={routedUsers} partnerName={partnerName} onOpenRouting={onOpenRouting} />
            <Divider />
            <FilterEditor
                title={t('What we accept from them')}
                description={t('Traffic from them that the hub lets through to this Raven, for the users routed to them.')}
                icon={<ArrowDownLeft20Regular style={{ width: 16, height: 16 }} />}
                value={receive}
                onChange={onReceive}
                error={errors.receive}
                suggestions={suggestions}
                warn={receiveFilterWarning(kind, receive)}
            />
            <Divider />
            <Switch
                label={t('Let servers under their certificate authority talk to each other')}
                description={t('Only needed when several servers connect with certificates from the same authority (for example two Ravens both using their hub\'s certificates) and those servers should see each other. Leave off otherwise.')}
                checked={interconnected}
                onChange={(e) => onInterconnected(e.currentTarget.checked)}
            />
        </Stack>
    );
}

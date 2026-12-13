import { useState } from 'react';
import { ActionIcon, Alert, Badge, Button, Group, Modal, Text, ThemeIcon, Tooltip, VisuallyHidden } from '@mantine/core';
import {
    Add20Regular,
    CheckmarkCircle16Regular,
    Clock16Regular,
    Communication20Regular,
    Delete20Regular,
    Edit20Regular,
    Filter20Filled,
    Filter20Regular,
    Info20Regular,
    Radar20Regular,
    Warning16Regular,
    Warning20Regular,
} from '@fluentui/react-icons';
import { useTranslation } from 'react-i18next';
import { Panel, Section } from '../../components/ui';
import { ReadOnlyTip } from '../../components/ReadOnlyTip';
import { EmptyState } from '../ServerRequests/shared';
import { notifyFailure, notifySuccess } from '../pageUtils';
import { deleteNetwork, radioErrorText } from './api';
import { radioTypeLabel } from './helpers';
import { NetworkForm, type NetworkFormValues } from './NetworkForm';
import type { NetworkSaveResponse, RadioNetwork } from './types';
import classes from './RadioNetwork.module.css';

const RAW = { interpolation: { escapeValue: false } } as const;

export const NETWORKS_SECTION_ID = 'radio-networks';

/** Which form is open: Add (optionally prefilled), or Edit of one row. */
export type EditorState =
    | { mode: 'add'; initial: NetworkFormValues; key: number }
    | { mode: 'edit'; id: number; key: number }
    | null;

export const EMPTY_FORM: NetworkFormValues = { name: '', cidr: '', radio_type: null };

function Counts({ network }: { network: RadioNetwork }) {
    const { t } = useTranslation();
    const { total, live, stale, lost } = network.devices;
    if (total === 0) { return <Text size="sm" c="dimmed">{t('None heard')}</Text>; }
    return (
        <Group gap={10} wrap="nowrap">
            <VisuallyHidden>{t('{{total}} devices: {{live}} live, {{stale}} stale, {{lost}} lost', { total, live, stale, lost })}</VisuallyHidden>
            <Text size="sm" fw={600} aria-hidden>{total}</Text>
            {live > 0 && (
                <Group gap={2} wrap="nowrap" className={classes.toneOk} aria-hidden>
                    <CheckmarkCircle16Regular /><Text size="sm" fw={600} c="inherit">{live}</Text>
                </Group>
            )}
            {stale > 0 && (
                <Group gap={2} wrap="nowrap" className={classes.toneStale} aria-hidden>
                    <Clock16Regular /><Text size="sm" fw={600} c="inherit">{stale}</Text>
                </Group>
            )}
            {lost > 0 && (
                <Group gap={2} wrap="nowrap" className={classes.toneBad} aria-hidden>
                    <Warning16Regular /><Text size="sm" fw={600} c="inherit">{lost}</Text>
                </Group>
            )}
        </Group>
    );
}

/**
 * "Networks": the address ranges that put devices into a network. Inline add / edit,
 * remove with a confirm. Read-only admins see names, types and counts only.
 */
export function NetworksSection({
    networks, canEdit, editor, setEditor, onChanged, filterNetwork, onFilterNetwork, onPingAll, pingAllBusy,
}: {
    networks: RadioNetwork[];
    canEdit: boolean;
    editor: EditorState;
    setEditor: (e: EditorState) => void;
    onChanged: () => void;
    /** The network the devices below are filtered to, as a cluster id, or 'all'. */
    filterNetwork: string;
    onFilterNetwork: (clusterId: string) => void;
    onPingAll: (network: RadioNetwork) => void;
    pingAllBusy: boolean;
}) {
    const { t } = useTranslation();
    const [removing, setRemoving] = useState<RadioNetwork | null>(null);
    const [removeBusy, setRemoveBusy] = useState(false);
    const readOnly = !canEdit;

    const openAdd = () => setEditor({ mode: 'add', initial: EMPTY_FORM, key: Date.now() });

    function saved(response: NetworkSaveResponse) {
        const { network, moved } = response;
        const n = moved.devices + moved.relayed;
        const label = network.cidr ? `${network.name} (${network.cidr})` : network.name;
        notifySuccess(n === 0
            ? t('{{label}} saved. No connected device is in it right now.', { label, ...RAW })
            : n === 1
                ? t('{{label}}: 1 device now shows in it.', { label, ...RAW })
                : t('{{label}}: {{n}} devices now show in it.', { label, n, ...RAW }));
        setEditor(null);
        onChanged();
    }

    async function remove() {
        if (!removing) { return; }
        setRemoveBusy(true);
        try {
            const { moved } = await deleteNetwork(removing.id);
            const n = moved.devices + moved.relayed;
            notifySuccess(n === 0
                ? t('Removed {{name}}.', { name: removing.name, ...RAW })
                : t('Removed {{name}}. Its {{n}} devices moved to the other groups.', { name: removing.name, n, ...RAW }));
            setRemoving(null);
            if (filterNetwork === String(removing.id)) { onFilterNetwork('all'); }
            onChanged();
        } catch (err) {
            notifyFailure(t('Couldn\'t remove the network'), radioErrorText(err, t));
        } finally {
            setRemoveBusy(false);
        }
    }

    const form = (editing: RadioNetwork | null, initial: NetworkFormValues, key: number) => (
        <NetworkForm
            key={key}
            networks={networks}
            editing={editing}
            initial={initial}
            onCancel={() => setEditor(null)}
            onSaved={saved}
        />
    );

    const addButton = (
        <ReadOnlyTip>
            <Button leftSection={<Add20Regular />} onClick={openAdd} disabled={readOnly || editor?.mode === 'add'}>
                {t('Add radio network')}
            </Button>
        </ReadOnlyTip>
    );

    return (
        <div id={NETWORKS_SECTION_ID}>
        <Section
            title={t('Networks')}
            description={t('Address ranges your IP radios hand out. Devices connecting from a range are grouped under that network, even phones using a certificate. Changes apply immediately.')}
            actions={networks.length > 0 || editor ? addButton : undefined}
        >
            {networks.length === 0 && !editor ? (
                <Panel p="lg">
                    <EmptyState
                        icon={<Communication20Regular />}
                        color="teal"
                        title={t('No radio networks yet')}
                        description={t('Phones tethered to an MPU5, Silvus, TrellisWare or Harris radio connect with a certificate, exactly like phones on 4G. Until you list your radios\' address range here, Raven files them under Internet & cellular and you can\'t see which network they\'re on. For example 10.20.0.0/16 for a whole mesh, or 10.20.1.5 for one gateway.')}
                        action={addButton}
                    />
                </Panel>
            ) : (
                <Panel p={0} className={classes.netList}>
                    <div className={classes.netHead} aria-hidden>
                        <span>{t('Name')}</span>
                        <span>{t('Address range')}</span>
                        <span>{t('Radio type')}</span>
                        <span>{t('Devices now')}</span>
                        <span />
                    </div>
                    {editor?.mode === 'add' && form(null, editor.initial, editor.key)}
                    <div role="list" aria-label={t('Networks')}>
                        {networks.map((n) => {
                            if (editor?.mode === 'edit' && editor.id === n.id) {
                                return (
                                    <div role="listitem" key={n.id} id={`radio-net-row-${n.id}`}>
                                        {form(n, { name: n.name, cidr: n.cidr ?? '', radio_type: n.radio_type }, editor.key)}
                                    </div>
                                );
                            }
                            const filtered = filterNetwork === String(n.id);
                            const type = radioTypeLabel(n.radio_type, t);
                            return (
                                <div
                                    role="listitem"
                                    key={n.id}
                                    id={`radio-net-row-${n.id}`}
                                    className={classes.netRow}
                                    data-highlight={filtered}
                                >
                                    <Group gap="sm" wrap="nowrap">
                                        <ThemeIcon variant="light" color="teal" size={30} aria-hidden>
                                            <Communication20Regular style={{ width: 18, height: 18 }} />
                                        </ThemeIcon>
                                        <Text fw={600} size="sm">{n.name}</Text>
                                    </Group>
                                    <div>
                                        <span className={classes.cellLabel}>{t('Address range')}</span>
                                        {n.cidr ? (
                                            <Group gap={6} wrap="nowrap">
                                                <span className={classes.mono}>{n.cidr}</span>
                                                {n.single_address && <Badge size="sm" variant="default">{t('One address')}</Badge>}
                                            </Group>
                                        ) : (
                                            <Text size="sm" c="dimmed">{t('Hidden')}</Text>
                                        )}
                                    </div>
                                    <div>
                                        <span className={classes.cellLabel}>{t('Radio type')}</span>
                                        <Text size="sm" c={type ? undefined : 'dimmed'}>{type ?? '—'}</Text>
                                    </div>
                                    <div>
                                        <span className={classes.cellLabel}>{t('Devices now')}</span>
                                        <Counts network={n} />
                                    </div>
                                    <Group gap={4} wrap="nowrap" justify="flex-end">
                                        <Tooltip label={filtered ? t('Show every network below') : t('Show only this network below')}>
                                            <ActionIcon
                                                variant={filtered ? 'light' : 'subtle'}
                                                color="gray"
                                                aria-pressed={filtered}
                                                aria-label={t('Show only {{name}} below', { name: n.name, ...RAW })}
                                                onClick={() => onFilterNetwork(filtered ? 'all' : String(n.id))}
                                            >
                                                {filtered ? <Filter20Filled /> : <Filter20Regular />}
                                            </ActionIcon>
                                        </Tooltip>
                                        <ReadOnlyTip>
                                            <Tooltip label={n.devices.total === 0 ? t('No devices to ping') : t('Ping all, one at a time')} disabled={readOnly}>
                                                <ActionIcon
                                                    variant="subtle"
                                                    color="gray"
                                                    aria-label={t('Ping all in {{name}}', { name: n.name, ...RAW })}
                                                    disabled={readOnly || n.devices.total === 0 || pingAllBusy}
                                                    onClick={() => onPingAll(n)}
                                                >
                                                    <Radar20Regular />
                                                </ActionIcon>
                                            </Tooltip>
                                        </ReadOnlyTip>
                                        <ReadOnlyTip>
                                            <Tooltip label={t('Edit')} disabled={readOnly}>
                                                <ActionIcon
                                                    variant="subtle"
                                                    color="gray"
                                                    aria-label={t('Edit {{name}}', { name: n.name, ...RAW })}
                                                    disabled={readOnly}
                                                    onClick={() => setEditor({ mode: 'edit', id: n.id, key: Date.now() })}
                                                >
                                                    <Edit20Regular />
                                                </ActionIcon>
                                            </Tooltip>
                                        </ReadOnlyTip>
                                        <ReadOnlyTip>
                                            <Tooltip label={t('Remove')} disabled={readOnly}>
                                                <ActionIcon
                                                    variant="subtle"
                                                    color="red"
                                                    aria-label={t('Remove {{name}}', { name: n.name, ...RAW })}
                                                    disabled={readOnly}
                                                    onClick={() => setRemoving(n)}
                                                >
                                                    <Delete20Regular />
                                                </ActionIcon>
                                            </Tooltip>
                                        </ReadOnlyTip>
                                    </Group>
                                </div>
                            );
                        })}
                    </div>
                </Panel>
            )}
            {networks.length > 0 && (
                <div className={classes.footnote}>
                    <Info20Regular aria-hidden />
                    <span>{t('When ranges overlap, the narrower one wins (so a single address inside a /16 gets its own name). Relayed devices follow their gateway\'s network. Plain-port (8088) devices outside every range show as "Radio port, no matching network".')}</span>
                </div>
            )}

            <Modal
                opened={removing !== null}
                onClose={() => setRemoving(null)}
                title={t('Remove {{name}}?', { name: removing?.name ?? '', ...RAW })}
            >
                <Alert variant="light" color="yellow" icon={<Warning20Regular />} mb="md">
                    {removing && removing.devices.total > 0
                        ? t('Its {{n}} devices move to Internet & cellular or Radio port, no matching network straight away. Nothing is disconnected.', { n: removing.devices.total })
                        : t('No device is in this network right now. Nothing is disconnected.')}
                </Alert>
                <Group justify="flex-end" gap="xs">
                    <Button variant="default" onClick={() => setRemoving(null)}>{t('Cancel')}</Button>
                    <Button color="red" loading={removeBusy} onClick={() => void remove()} leftSection={<Delete20Regular />}>
                        {t('Remove network')}
                    </Button>
                </Group>
            </Modal>
        </Section>
        </div>
    );
}

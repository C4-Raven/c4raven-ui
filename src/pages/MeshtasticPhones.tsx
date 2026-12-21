import { useEffect, useState } from 'react';
import { Badge, List, SimpleGrid, Skeleton, Stack, Table, Text } from '@mantine/core';
import { t } from 'i18next';
import axios from '../axios_config';
import { apiRoutes } from '../apiRoutes';
import { Panel, Section } from '../components/ui';

/** GET /api/meshtastic/phones: an ATAK phone paired with a radio through the Raven Mesh plugin. */
export interface MeshPhone {
    uid: string;
    callsign: string | null;
    username: string | null;
    /** The paired radio's node id, "!0badf00d" */
    radio: string;
    /** Connected to this server directly (internet) */
    connected: boolean;
    /** No internet: the mesh carries it, heard lately */
    on_mesh: boolean;
    /** The gateway radio that passed it on last (uid, and its name when known) */
    gateway: string | null;
    gateway_name: string | null;
    last_heard: string | null;
}

const REFRESH_MS = 30_000;

export function heardText(iso: string | null, now = Date.now()): string {
    if (!iso) {return t('Never');}
    const seconds = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
    if (seconds < 60) {return t('Just now');}
    const minutes = Math.round(seconds / 60);
    if (minutes < 60) {return t('{{count}} min ago', { count: minutes });}
    const hours = Math.round(minutes / 60);
    if (hours < 48) {return t('{{count}} h ago', { count: hours });}
    return new Date(iso).toLocaleDateString();
}

function PhoneState({ phone }: { phone: MeshPhone }) {
    if (phone.on_mesh) {
        return <Badge size="sm" variant="light" color="teal">{t('On the mesh')}</Badge>;
    }
    if (phone.connected) {
        return <Badge size="sm" variant="light" color="green">{t('Internet')}</Badge>;
    }
    return <Badge size="sm" variant="light" color="gray">{t('Offline')}</Badge>;
}

/**
 * ATAK phones linked to their own Meshtastic radio by the Raven Mesh plugin. With internet the
 * phone talks to this server as usual; without it, the plugin sends its position and chat through
 * the radio, a gateway radio passes them on, and the phone stays online here.
 */
export function PhonesSection() {
    const [phones, setPhones] = useState<MeshPhone[] | null>(null);
    const [failed, setFailed] = useState(false);

    useEffect(() => {
        let active = true;
        const load = () => {
            axios
                .get(apiRoutes.meshtasticPhones)
                .then((r) => {
                    if (active) {
                        setPhones(r.data.phones ?? []);
                        setFailed(false);
                    }
                })
                .catch(() => {
                    if (active) {setFailed(true);}
                });
        };
        load();
        const timer = window.setInterval(load, REFRESH_MS);
        return () => {
            active = false;
            window.clearInterval(timer);
        };
    }, []);

    return (
        <Section
            title={t('ATAK phones on the mesh')}
            description={t('With the Raven Mesh plugin, ATAK uses the phone\'s own Meshtastic radio. When the phone has no internet, its position and chat go over the mesh to a gateway radio, and it stays online on this server.')}
        >
            <SimpleGrid cols={{ base: 1, md: 2 }} spacing="md">
                <Panel title={t('Set up a phone')} data-testid="meshtastic-phone-setup">
                    <List size="sm" spacing={6} type="ordered">
                        <List.Item>{t('Put the radio on a channel from this page: scan the channel\'s QR code in the Meshtastic app.')}</List.Item>
                        <List.Item>{t('Install the Raven Mesh plugin in ATAK. This server offers it with its other plugins (Plugins page).')}</List.Item>
                        <List.Item>{t('Close the Meshtastic app (a radio talks to one app at a time), then in ATAK open Raven Mesh and pick the radio over Bluetooth or USB.')}</List.Item>
                        <List.Item>{t('The plugin turns on the radio\'s "OK to MQTT" and leaves its channels as they are. Nothing else to set.')}</List.Item>
                    </List>
                    <Text size="sm" c="dimmed" mt="xs">
                        {t('A gateway radio (below) must bridge the same channel. Over LoRa only positions and chat fit; files and video still need the internet.')}
                    </Text>
                </Panel>
                <Panel title={t('Phones with a radio')} data-testid="meshtastic-phones">
                    {phones === null && !failed && <Skeleton height={120} />}
                    {failed && phones === null && <Text size="sm" c="red">{t('Couldn\'t load the phones.')}</Text>}
                    {phones !== null && phones.length === 0 && (
                        <Text size="sm" c="dimmed">
                            {t('None yet. A phone shows up here once the server hears it over the mesh.')}
                        </Text>
                    )}
                    {phones !== null && phones.length > 0 && (
                        <Stack gap={0} style={{ overflowX: 'auto' }}>
                            <Table fz="sm" verticalSpacing={6} horizontalSpacing="xs">
                                <Table.Thead>
                                    <Table.Tr>
                                        <Table.Th>{t('Callsign')}</Table.Th>
                                        <Table.Th>{t('Now')}</Table.Th>
                                        <Table.Th>{t('Via gateway')}</Table.Th>
                                        <Table.Th>{t('Heard')}</Table.Th>
                                    </Table.Tr>
                                </Table.Thead>
                                <Table.Tbody>
                                    {phones.map((phone) => (
                                        <Table.Tr key={phone.uid}>
                                            <Table.Td>
                                                <Text size="sm" fw={500}>{phone.callsign ?? phone.uid}</Text>
                                                <Text size="xs" c="dimmed" ff="monospace">
                                                    {phone.username ? `${phone.username} · ` : ''}{phone.radio}
                                                </Text>
                                            </Table.Td>
                                            <Table.Td><PhoneState phone={phone} /></Table.Td>
                                            <Table.Td>{phone.gateway ? (phone.gateway_name ?? phone.gateway) : '—'}</Table.Td>
                                            <Table.Td>{heardText(phone.last_heard)}</Table.Td>
                                        </Table.Tr>
                                    ))}
                                </Table.Tbody>
                            </Table>
                        </Stack>
                    )}
                </Panel>
            </SimpleGrid>
        </Section>
    );
}

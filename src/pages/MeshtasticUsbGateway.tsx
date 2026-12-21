import { Alert, Badge, Button, Group, List, Loader, SimpleGrid, Stack, Switch, Text } from '@mantine/core';
import { CheckmarkCircle20Regular, PlugConnected20Regular, PlugDisconnected20Regular, Settings20Regular, Warning20Regular } from '@fluentui/react-icons';
import { t } from 'i18next';
import { Panel, Section } from '../components/ui';
import { ReadOnlyTip } from '../components/ReadOnlyTip';
import { serialSupported, usbRelay, useUsbRelay, type RelayProblem, type SerialPortLike, type UsbRelayStore } from '../meshtasticSerial';

function problemText(problem: RelayProblem): string {
    switch (problem) {
        case 'mqtt_off':
            return t('MQTT is off on the radio. In the Meshtastic app, open the radio\'s MQTT settings and turn MQTT on.');
        case 'proxy_off':
            return t('"Proxy to client" is off. Turn it on in the radio\'s MQTT settings.');
        case 'encryption_on':
            return t('"Encryption enabled" is on in the radio\'s MQTT settings. Turn it off, or the radio refuses messages from TAK. Radio-to-radio traffic stays encrypted.');
        case 'no_uplink':
            return t('No channel on the radio has Uplink on, so nothing from the mesh reaches TAK.');
        case 'managed':
            return t('The radio is in managed mode, so it can only be changed by its administrator. Set it up by hand in the Meshtastic app.');
        case 'no_matching_downlink':
            return t('None of the radio\'s channels with Downlink on matches a channel on this page with downlink on, so TAK messages won\'t reach the mesh.');
        default:
            return problem;
    }
}

/** One change a setup made (or would make), in words. */
export function changeText(change: string): string {
    switch (change) {
        case 'mqtt_on':
            return t('Turned MQTT on');
        case 'proxy_on':
            return t('Turned "Proxy to client" on');
        case 'encryption_off':
            return t('Turned MQTT encryption off');
        case 'json_off':
            return t('Turned JSON output off');
        case 'address_local':
            return t('Set the MQTT server address to 127.0.0.1, so the radio passes on every radio it hears (the relay carries it)');
        default:
            if (change.startsWith('channel:')) {
                return t('Turned Uplink and Downlink on for channel {{name}}', { name: change.slice(8), interpolation: { escapeValue: false } });
            }
            return change;
    }
}

function OnOffBadge({ label, on }: { label: string; on: boolean }) {
    return (
        <Badge variant="light" color={on ? 'teal' : 'gray'} tt="none">
            {label} {on ? t('on') : t('off')}
        </Badge>
    );
}

export function UsbGatewaySection({ readOnly, requestPort, store = usbRelay }: {
    readOnly: boolean;
    requestPort?: () => Promise<SerialPortLike>;
    store?: UsbRelayStore;
}) {
    // The relay belongs to the app, not this page: leaving the page keeps it running
    const { state, error, status, settingUp, changes, setupError, autoSetup } = useUsbRelay(store);
    const supported = serialSupported() || requestPort !== undefined;
    const connect = () => {
        store.start(requestPort);
    };
    const disconnect = () => {
        store.stop();
    };
    const fixable = status?.fixable ?? [];

    const running = state === 'running' || state === 'reconnecting';
    return (
        <Section
            title={t('Connect a radio by USB')}
            description={t('Plug a Meshtastic radio into this computer and relay its mesh to TAK through this page. No Wi-Fi on the radio and no direct link to the server are needed: just this browser signed in.')}
        >
            <SimpleGrid cols={{ base: 1, md: 2 }} spacing="md">
                <Panel title={t('Radio settings')} data-testid="meshtastic-usb-settings">
                    <Stack gap="xs">
                        <Text size="sm">{t('Set these once in the Meshtastic app, then restart the radio:')}</Text>
                        <List size="sm" spacing={4}>
                            <List.Item>{t('MQTT: on')}</List.Item>
                            <List.Item>{t('Proxy to client: on')}</List.Item>
                            <List.Item>{t('Encryption enabled (MQTT): off')}</List.Item>
                            <List.Item>{t('JSON output: off')}</List.Item>
                            <List.Item>{t('On each channel to bridge: Uplink and Downlink on')}</List.Item>
                        </List>
                        <Text size="sm" c="dimmed">
                            {t('The MQTT address, username and password on the radio are not used. Other radios on the mesh need nothing: they appear in TAK once this radio hears them.')}
                        </Text>
                        <Switch
                            mt={4}
                            checked={autoSetup}
                            disabled={readOnly}
                            onChange={(e) => store.setAutoSetup(e.currentTarget.checked)}
                            label={t('Set the radio up automatically')}
                            description={t('Once connected, Raven changes only the settings above, and Uplink and Downlink only on channels that are on this page. The radio restarts once.')}
                            data-testid="meshtastic-usb-autosetup"
                        />
                    </Stack>
                </Panel>
                <Panel title={t('USB relay')} data-testid="meshtastic-usb-relay">
                    <Stack gap="sm">
                        {!supported ? (
                            <Alert variant="light" color="yellow" icon={<Warning20Regular />}>
                                {t('This browser can\'t open USB serial devices. Use Chrome or Edge on a computer.')}
                            </Alert>
                        ) : running ? (
                            <>
                                {state === 'reconnecting' && (
                                    <Group gap="xs">
                                        <Loader size="xs" />
                                        <Text size="sm">{settingUp ? t('The radio is restarting with its new settings...') : t('The radio went away. Waiting for it to come back...')}</Text>
                                    </Group>
                                )}
                                {settingUp && state === 'running' && (
                                    <Group gap="xs" data-testid="meshtastic-usb-settingup">
                                        <Loader size="xs" />
                                        <Text size="sm">{t('Setting the radio up. It restarts, which takes about 20 seconds...')}</Text>
                                    </Group>
                                )}
                                {changes && changes.length > 0 && !settingUp && !setupError && (
                                    <Alert variant="light" color="teal" icon={<CheckmarkCircle20Regular />} title={t('Radio set up')} data-testid="meshtastic-usb-changes">
                                        <List size="sm" spacing={4}>
                                            {changes.map((c) => <List.Item key={c}>{changeText(c)}</List.Item>)}
                                        </List>
                                    </Alert>
                                )}
                                {setupError && (
                                    <Alert variant="light" color="red" icon={<Warning20Regular />} title={t('Couldn\'t set the radio up')}>
                                        {setupError}
                                    </Alert>
                                )}
                                {status?.ready && !settingUp && status.matching_channels === 0 && (
                                    <Alert variant="light" color="yellow" icon={<Warning20Regular />} title={t('No shared channel')}>
                                        {t('None of the radio\'s channels is on this page, so its mesh can\'t reach TAK. Add the radio\'s channel above (import its QR code or link), then set the radio up.')}
                                    </Alert>
                                )}
                                {status?.ready && !settingUp ? (
                                    <Stack gap={6}>
                                        <Group gap="xs">
                                            <Badge color="teal" variant="filled" tt="none">{t('Relaying')}</Badge>
                                            <Text fw={600} size="sm">{status.long_name || status.node_id}</Text>
                                            {status.node_id && <Text size="sm" c="dimmed" ff="monospace">{status.node_id}</Text>}
                                        </Group>
                                        {status.channels.map((c) => (
                                            <Group key={c.index} gap="xs">
                                                <Text size="sm" w={110} style={{ overflowWrap: 'anywhere' }}>{c.name}</Text>
                                                <OnOffBadge label={t('Uplink')} on={c.uplink} />
                                                <OnOffBadge label={t('Downlink')} on={c.downlink} />
                                            </Group>
                                        ))}
                                        <Text size="sm" c="dimmed" data-testid="meshtastic-usb-counts">
                                            {t('{{up}} to TAK, {{down}} to the mesh', { up: status.uplinked, down: status.downlinked })}
                                            {status.refused > 0 ? ` · ${t('{{count}} refused', { count: status.refused })}` : ''}
                                        </Text>
                                        {status.problems.length > 0 && (
                                            <Alert variant="light" color="yellow" icon={<Warning20Regular />} title={t('Check the radio')}>
                                                <List size="sm" spacing={4}>
                                                    {status.problems.map((p) => <List.Item key={p}>{problemText(p)}</List.Item>)}
                                                </List>
                                            </Alert>
                                        )}
                                        {fixable.length > 0 && (
                                            <Group>
                                                <ReadOnlyTip>
                                                    <Button
                                                        variant="light"
                                                        disabled={readOnly}
                                                        leftSection={<Settings20Regular />}
                                                        onClick={() => store.setup()}
                                                        data-testid="meshtastic-usb-setup"
                                                    >
                                                        {t('Set up radio')}
                                                    </Button>
                                                </ReadOnlyTip>
                                            </Group>
                                        )}
                                    </Stack>
                                ) : !settingUp && state === 'running' ? (
                                    <Text size="sm">{t('Connected. Reading the radio\'s settings...')}</Text>
                                ) : null}
                                <Text size="sm" c="dimmed">{t('The relay keeps running while you use other pages. Closing this browser tab stops it.')}</Text>
                                <Group>
                                    <Button variant="default" leftSection={<PlugDisconnected20Regular />} onClick={disconnect}>
                                        {t('Disconnect')}
                                    </Button>
                                </Group>
                            </>
                        ) : (
                            <>
                                <Text size="sm">{t('Plug the radio in by USB, then pick it from the list the browser shows.')}</Text>
                                {state === 'error' && error && (
                                    <Alert variant="light" color="red" icon={<Warning20Regular />} title={t('The USB relay stopped')}>
                                        {error}
                                    </Alert>
                                )}
                                <Group>
                                    <ReadOnlyTip>
                                        <Button
                                            disabled={readOnly}
                                            loading={state === 'connecting'}
                                            leftSection={<PlugConnected20Regular />}
                                            onClick={connect}
                                        >
                                            {t('Connect radio')}
                                        </Button>
                                    </ReadOnlyTip>
                                </Group>
                            </>
                        )}
                    </Stack>
                </Panel>
            </SimpleGrid>
        </Section>
    );
}

import { useEffect, useState } from 'react';
import { Anchor, Group, SimpleGrid, Text } from '@mantine/core';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { PageHeader, Section } from '@/components/ui';
import axios from '../../axios_config';
import { apiRoutes } from '../../apiRoutes';
import { useFeatures } from '../../features';
import { canSeeArea } from '../../adminAccess';
import { TakStatusPanel } from '../TakServer/TakStatusPanel';
import { parseTakStatus, type TakStatus } from '../TakServer/takStatus';
import MessageTraffic from './MessageTraffic';
import { ResourceCards } from './ResourceCards';
import { RecordingFor } from './RecordingFor';
import { ServerDetails } from './ServerDetails';
import { HISTORY_WINDOW_MS, useServerStatus } from './statusStore';

const TAK_POLL_INTERVAL_MS = 15000;

// The last TAK Server reply, kept across visits so the card doesn't blank out on return.
let lastTakStatus: TakStatus | null = null;

/** The compact TAK Server card (TAK Server mode only), polled less often than the resources. */
function TakServerCard() {
    const { t } = useTranslation();
    const [status, setStatus] = useState<TakStatus | null>(lastTakStatus);

    useEffect(() => {
        let active = true;
        const show = (next: TakStatus) => {
            lastTakStatus = next;
            if (active) { setStatus(next); }
        };
        const poll = () => {
            axios.get(apiRoutes.takStatus)
                .then((r) => show(parseTakStatus(r.data)))
                .catch((err) => show(parseTakStatus({ connected: false, error: err?.response?.data?.error ?? err?.message })));
        };
        poll();
        const timer = setInterval(() => {
            if (!document.hidden) { poll(); }
        }, TAK_POLL_INTERVAL_MS);
        return () => {
            active = false;
            clearInterval(timer);
        };
    }, []);

    return (
        <TakStatusPanel
            compact
            status={status}
            actions={<Anchor component={Link} to="/tak_server" size="xs">{t('Details')}</Anchor>}
        />
    );
}

/** Live / not responding, as a still dot plus the word (nothing on this page moves on its own). */
function LiveState({ live }: { live: boolean | null }) {
    const { t } = useTranslation();
    if (live === null) {
        return <Text size="xs" c="dimmed">{t('Connecting…')}</Text>;
    }
    return (
        <Group gap={6} wrap="nowrap" role="status">
            <span
                aria-hidden
                style={{
                    width: 8,
                    height: 8,
                    flexShrink: 0,
                    borderRadius: '50%',
                    background: live ? 'var(--rm-live)' : 'transparent',
                    border: live ? 'none' : '1.5px dashed var(--rm-lost)',
                }}
            />
            <Text size="xs" c="dimmed">{live ? t('Live') : t('Server not responding')}</Text>
        </Group>
    );
}

/** Online EUDs: a number, not a trend, so it sits in the header and opens the EUDs page. */
function OnlineEuds({ count }: { count: number | null }) {
    const { t } = useTranslation();
    if (count === null) {
        return null;
    }
    return (
        <Anchor component={Link} to="/euds" size="xs" fw={600}>
            {t('{{count}} EUDs online', { count })}
        </Anchor>
    );
}

export default function Dashboard() {
    const { t } = useTranslation();
    const state = useServerStatus();
    const features = useFeatures();
    const takServer = features?.takServer === true;
    // The TAK status API is for admins who may see the TAK Server page
    const showTakCard = takServer && canSeeArea('tak_server');

    return (
        <>
            <PageHeader
                title={t('Server Status')}
                description={[
                    state.status?.host.hostname,
                    takServer && (features?.tak?.version
                        ? t('on TAK Server {{version}}', { version: features.tak.version })
                        : t('on TAK Server')),
                ].filter(Boolean).join(' · ')}
                actions={(
                    <Group gap="md" wrap="nowrap">
                        <OnlineEuds count={state.status ? state.status.onlineEuds ?? 0 : null} />
                        <LiveState live={state.live} />
                    </Group>
                )}
            />

            <Section
                title={t('Resource usage')}
                description={(
                    <>
                        {state.startedAt !== null && <><RecordingFor since={state.startedAt} />{' · '}</>}
                        {t('Live · last {{minutes}} min', { minutes: HISTORY_WINDOW_MS / 60000 })}
                    </>
                )}
            >
                <ResourceCards state={state} />
            </Section>

            {showTakCard && (
                <SimpleGrid cols={{ base: 1, md: 2 }} spacing="md" mb="xl">
                    <TakServerCard />
                </SimpleGrid>
            )}

            <MessageTraffic />

            <Section title={t('Server details')}>
                <ServerDetails status={state.status} />
            </Section>
        </>
    );
}

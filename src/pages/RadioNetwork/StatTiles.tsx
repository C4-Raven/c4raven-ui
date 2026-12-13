import type { ReactNode } from 'react';
import { SimpleGrid, UnstyledButton } from '@mantine/core';
import { Clock20Regular, Communication20Regular, PlugDisconnected20Regular, Pulse20Regular } from '@fluentui/react-icons';
import { useTranslation } from 'react-i18next';
import { StatTile } from '../../components/ui';
import { kindCount, type HealthFilter } from './helpers';
import { DEVICE_KINDS, type TopologySummary } from './types';
import classes from './RadioNetwork.module.css';

function TileButton({ pressed, onClick, label, children }: {
    pressed?: boolean;
    onClick: () => void;
    label: string;
    children: ReactNode;
}) {
    return (
        <UnstyledButton
            className={classes.tileButton}
            onClick={onClick}
            aria-pressed={pressed === undefined ? undefined : pressed}
            aria-label={label}
        >
            {children}
        </UnstyledButton>
    );
}

/** Online / Stale / Lost / Radio networks. The first three filter the devices; the last jumps to the editor. */
export function StatTiles({ summary, networkCount, health, onHealth, onNetworks }: {
    summary: TopologySummary;
    networkCount: number;
    health: HealthFilter;
    onHealth: (h: HealthFilter) => void;
    onNetworks: () => void;
}) {
    const { t } = useTranslation();
    const online = DEVICE_KINDS.reduce((sum, k) => sum + (summary.online_by_kind[k] ?? 0), 0);
    const breakdown = DEVICE_KINDS
        .filter((k) => (summary.online_by_kind[k] ?? 0) > 0)
        .map((k) => kindCount(k, summary.online_by_kind[k], t))
        .join(' · ');
    const label = (main: string, detail: string) => (
        <>
            <div>{main}</div>
            {detail && <div className={classes.tileDetail}>{detail}</div>}
        </>
    );
    return (
        <SimpleGrid cols={{ base: 2, md: 4 }} spacing="md" mb="xl">
            <TileButton
                pressed={health === 'all'}
                onClick={() => onHealth('all')}
                label={t('{{n}} devices online. Show every device.', { n: online })}
            >
                <StatTile icon={<Pulse20Regular />} color="blue" value={online} label={label(t('Devices online'), breakdown)} />
            </TileButton>
            <TileButton
                pressed={health === 'stale'}
                onClick={() => onHealth(health === 'stale' ? 'all' : 'stale')}
                label={t('{{n}} stale. Show only stale devices.', { n: summary.stale })}
            >
                <StatTile icon={<Clock20Regular />} color="yellow" value={summary.stale} label={label(t('Stale'), t('Last heard 1–10 min ago'))} />
            </TileButton>
            <TileButton
                pressed={health === 'lost'}
                onClick={() => onHealth(health === 'lost' ? 'all' : 'lost')}
                label={t('{{n}} lost. Show only lost devices.', { n: summary.lost })}
            >
                <StatTile icon={<PlugDisconnected20Regular />} color="red" value={summary.lost} label={label(t('Lost'), t('Not heard for over 10 min'))} />
            </TileButton>
            <TileButton onClick={onNetworks} label={t('{{n}} radio networks. Go to the list.', { n: networkCount })}>
                <StatTile icon={<Communication20Regular />} color="teal" value={networkCount} label={label(t('Networks'), t('Address ranges, edited below'))} />
            </TileButton>
        </SimpleGrid>
    );
}

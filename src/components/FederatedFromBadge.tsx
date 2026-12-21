import { Badge, Tooltip } from '@mantine/core';
import { Organization12Regular } from '@fluentui/react-icons';
import { t } from 'i18next';
import { federatedFromLabel } from '@/pages/eudFederation';
import { NO_ESCAPE } from '@/pages/pageUtils';

/**
 * "Federated from <partner>": marks a device or account that came in over the Federation Hub.
 * Shared by the Devices and Users pages so both read the same. The tooltip carries the full
 * Federation Hub server ID behind the name.
 */
export function FederatedFromBadge({ id, name }: { id: string; name?: string | null }) {
    return (
        <Tooltip withArrow label={t('Federation Hub server ID: {{id}}', { id, ...NO_ESCAPE })}>
            <Badge size="sm" color="indigo" variant="light" leftSection={<Organization12Regular />}>
                {t('Federated from {{server}}', { server: federatedFromLabel(id, name), ...NO_ESCAPE })}
            </Badge>
        </Tooltip>
    );
}

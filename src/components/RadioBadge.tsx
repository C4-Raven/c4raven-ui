import { Badge, Tooltip } from '@mantine/core';
import { Router20Regular } from '@fluentui/react-icons';
import { t } from 'i18next';

/**
 * "Radio": a device or account reaching this server over its Meshtastic radio right now (no
 * internet; the Raven Mesh plugin sends through the radio and a gateway radio passes it on).
 * Shared by the Devices and Users pages, styled like FederatedFromBadge.
 */
export function RadioBadge() {
    return (
        <Tooltip withArrow label={t('Connected over a Meshtastic radio (no internet): heard by a gateway radio in the last 15 minutes')}>
            <Badge size="sm" color="green" variant="light" leftSection={<Router20Regular style={{ width: 12, height: 12 }} />}>
                {t('Radio')}
            </Badge>
        </Tooltip>
    );
}

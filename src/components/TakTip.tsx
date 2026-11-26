import React from 'react';
import { Alert, Badge, Tooltip } from '@mantine/core';
import { Server20Regular } from '@fluentui/react-icons';
import { t } from 'i18next';

export const TAK_MANAGED_LABEL = t('Managed by TAK Server');

/**
 * Wraps a control TAK Server does not let Raven use (render it with `disabled`): explains
 * why it is greyed out. Renders the child untouched when `managed` is false.
 */
export function TakTip({ managed, children }: { managed: boolean; children: React.ReactNode }) {
    if (!managed) { return <>{children}</>; }
    return (
        <Tooltip label={TAK_MANAGED_LABEL} withinPortal>
            <span style={{ display: 'inline-flex' }}>{children}</span>
        </Tooltip>
    );
}

/** Where a record comes from in TAK Server mode. */
export function SourceBadge({ source }: { source: 'tak' | 'raven' | string | undefined }) {
    const tak = source !== 'raven';
    return (
        <Badge size="sm" variant="light" color={tak ? 'blue' : 'gray'}>
            {tak ? t('TAK') : t('Raven')}
        </Badge>
    );
}

/** Shown at the top of a page whose data TAK Server owns and won't let Raven change. */
export function TakManagedNotice({ children }: { children: React.ReactNode }) {
    return (
        <Alert variant="light" color="gray" icon={<Server20Regular />} mb="md">
            {children}
        </Alert>
    );
}

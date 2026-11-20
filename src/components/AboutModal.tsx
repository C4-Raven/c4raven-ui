import { Anchor, Modal, Stack, Text } from '@mantine/core';
import { t } from 'i18next';
import versions from '../_versions';

// GPLv3 section 5(d) "Appropriate Legal Notices": copyright, no-warranty
// statement, the licence and how to get the source. Keep this wording in
// step with the NOTICE files in c4raven-server and c4raven-ui.
export default function AboutModal({ opened, onClose }: { opened: boolean; onClose: () => void }) {
  return (
    <Modal opened={opened} onClose={onClose} title={t('About Raven')} size="md">
      <Stack gap="sm">
        <Text size="sm" fw={600}>
          Raven TAK Server{versions.gitCommitHash ? ` (${versions.gitCommitHash})` : ''}
        </Text>
        <Text size="sm">Copyright © 2026 C4 Raven.</Text>
        <Text size="sm">
          {t(
            'Raven is free software: you can redistribute it and/or modify it under the terms of the'
          )}{' '}
          <Anchor
            href="https://www.gnu.org/licenses/gpl-3.0.html"
            target="_blank"
            rel="noopener noreferrer"
          >
            GNU General Public License v3.0
          </Anchor>{' '}
          {t('or any later version. It comes with ABSOLUTELY NO WARRANTY.')}
        </Text>
        <Text size="sm">
          {t('Raven is derived from')}{' '}
          <Anchor
            href="https://github.com/brian7704/OpenTAKServer"
            target="_blank"
            rel="noopener noreferrer"
          >
            OpenTAKServer
          </Anchor>{' '}
          {t('and')}{' '}
          <Anchor
            href="https://github.com/brian7704/OpenTAKServer-UI"
            target="_blank"
            rel="noopener noreferrer"
          >
            OpenTAKServer-UI
          </Anchor>{' '}
          (© Brian Wallen and contributors, GPL-3.0), {t('substantially modified by C4 Raven.')}
        </Text>
        <Text size="sm" c="dimmed">
          {t(
            'The source code for this installation is available from your server administrator, and is included in every Raven install bundle.'
          )}
        </Text>
      </Stack>
    </Modal>
  );
}

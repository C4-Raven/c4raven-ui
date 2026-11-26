import { isReadOnlyAdmin } from '../../adminAccess';
import { useTakCapability } from '../../features';

/** Read-only admins, and TAK Server mode without profiles.edit, see profiles but can't change them. */
export function useProfilesReadOnly(): boolean {
    const canEdit = useTakCapability('profiles.edit');
    return isReadOnlyAdmin() || !canEdit;
}

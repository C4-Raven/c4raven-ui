import { useEffect, useMemo, useRef, useState } from 'react';
import { Anchor, Button, Group, Select, SimpleGrid, Stack, Text, TextInput } from '@mantine/core';
import { Warning16Regular } from '@fluentui/react-icons';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { apiErrorOf, createNetwork, previewNetwork, radioErrorText, updateNetwork } from './api';
import { checkName, checkRange, type CidrError, type ClientWarning, type NameError } from './cidr';
import { radioTypeLabel } from './helpers';
import {
    type NetworkPreview,
    type NetworkSaveResponse,
    RADIO_TYPES,
    type RadioNetwork,
    type RadioType,
} from './types';
import classes from './RadioNetwork.module.css';

const RAW = { interpolation: { escapeValue: false } } as const;
/** Wait this long after the last keystroke before asking the server for a preview. */
export const PREVIEW_DEBOUNCE_MS = 350;

export interface NetworkFormValues {
    name: string;
    cidr: string;
    radio_type: RadioType | null;
}

function nameErrorText(e: NameError, t: TFunction): string {
    switch (e.code) {
        case 'empty': return t('Give the network a name.');
        case 'too_long': return t('Keep the name to 64 characters or fewer.');
        case 'duplicate':
        default: return t('Another network is already called {{name}}.', { name: e.other, ...RAW });
    }
}

/** A field error: text, plus the host-bits "Use X" fix when there is one. */
interface FieldError { text: string; fix?: string }

function cidrErrorView(e: CidrError, isV6: boolean, t: TFunction): FieldError {
    switch (e.code) {
        case 'bad_prefix': return { text: t('The part after / must be 0 to {{max}}.', { max: e.max }) };
        case 'host_bits': return { text: t('{{typed}} has host bits set.', { typed: e.typed, ...RAW }), fix: e.suggestion };
        case 'too_large':
            return {
                text: isV6
                    ? t('That range is too large. Use the range your radios hand out.')
                    : t('That covers over 16 million addresses, including people on the internet. Use the range your radios hand out.'),
            };
        case 'duplicate':
            return {
                text: t('{{cidr}} is already listed as {{name}}.', { cidr: e.other?.cidr ?? '', name: e.other?.name ?? '', ...RAW }),
            };
        case 'empty':
        case 'invalid':
        default:
            return { text: t('Enter an address range like 10.20.0.0/16, or one address like 10.20.1.5.') };
    }
}

function warningText(w: ClientWarning, t: TFunction): string {
    switch (w.code) {
        case 'overlap':
            return t('Overlaps {{name}} ({{cidr}}). Devices in both go to the narrower range ({{winner}}).', {
                name: w.other.name,
                cidr: w.other.cidr ?? '',
                winner: w.winner === 'this' ? t('this one') : w.other.name,
                ...RAW,
            });
        case 'very_large': return t('That’s a very large range. Check it doesn’t also cover your office or VPN users.');
        case 'public_range':
        default:
            return t('This isn’t a private address range. Phones on the internet from these addresses will be counted as radio users.');
    }
}

/** The server's warnings in our words (known codes), else its own message. */
function previewWarnings(p: NetworkPreview, t: TFunction): string[] {
    const out = p.overlaps.map((o) => warningText({ code: 'overlap', other: o, winner: o.winner }, t));
    p.warnings.forEach((w) => {
        if (w.code === 'overlap') { return; }
        if (w.code === 'very_large' || w.code === 'public_range') { out.push(warningText({ code: w.code }, t)); return; }
        if (w.message) { out.push(w.message); }
    });
    return out;
}

function impactText(p: NetworkPreview, t: TFunction): string {
    if (p.moves_in === 0) { return t('No connected device is in this range right now.'); }
    if (p.moves_in_relayed > 0) {
        return t('{{n}} connected devices (plus {{relayed}} relayed) will show in this network as soon as you save.', {
            n: p.moves_in,
            relayed: p.moves_in_relayed,
        });
    }
    return p.moves_in === 1
        ? t('1 connected device will show in this network as soon as you save.')
        : t('{{n}} connected devices will show in this network as soon as you save.', { n: p.moves_in });
}

/**
 * Add or edit one radio network, inline (above the rows for Add, in place of the row for Edit).
 * Checks as you type once a field has been left (or Save pressed); errors block saving,
 * warnings don't. The server's preview adds the overlap and impact lines.
 */
export function NetworkForm({ networks, editing, initial, onCancel, onSaved }: {
    networks: RadioNetwork[];
    /** The network being edited, or null to add one. */
    editing: RadioNetwork | null;
    initial: NetworkFormValues;
    onCancel: () => void;
    onSaved: (response: NetworkSaveResponse) => void;
}) {
    const { t } = useTranslation();
    const editingId = editing?.id ?? null;
    const [values, setValues] = useState<NetworkFormValues>(initial);
    const [touched, setTouched] = useState({ name: false, cidr: false });
    const [saving, setSaving] = useState(false);
    const [serverError, setServerError] = useState<{ field: 'name' | 'cidr' | 'form'; text: string; fix?: string } | null>(null);
    const [preview, setPreview] = useState<NetworkPreview | null>(null);
    const [previewFor, setPreviewFor] = useState<string | null>(null);
    const seq = useRef(0);
    const formRef = useRef<HTMLFormElement>(null);
    const cancelRef = useRef(onCancel);
    // Esc first closes an open radio type list; only the next one cancels
    const typeListOpen = useRef(false);
    cancelRef.current = onCancel;

    // Esc anywhere in the form cancels (a native listener: the form itself takes no clicks)
    useEffect(() => {
        const el = formRef.current;
        if (!el) { return undefined; }
        const onKey = (e: KeyboardEvent) => {
            // An open radio type list closes first
            if (e.key !== 'Escape' || e.defaultPrevented) { return; }
            if (typeListOpen.current || (e.target as HTMLElement | null)?.getAttribute('aria-expanded') === 'true') { return; }
            e.stopPropagation();
            cancelRef.current();
        };
        el.addEventListener('keydown', onKey);
        return () => el.removeEventListener('keydown', onKey);
    }, []);

    const nameError = checkName(values.name, networks, editingId);
    const range = useMemo(() => checkRange(values.cidr, networks, editingId), [values.cidr, networks, editingId]);
    const rangeKey = range.range && !range.error ? range.range.cidr : null;

    // Ask the server once typing pauses, only for a range that already passes our own checks
    useEffect(() => {
        const mine = ++seq.current;
        if (!rangeKey) { return undefined; }
        const timer = setTimeout(() => {
            previewNetwork(rangeKey, editingId)
                .then((p) => {
                    if (mine !== seq.current) { return; }
                    setPreview(p);
                    setPreviewFor(rangeKey);
                })
                .catch(() => { /* No preview: our own checks stand */ });
        }, PREVIEW_DEBOUNCE_MS);
        return () => clearTimeout(timer);
    }, [rangeKey, editingId]);

    const currentPreview = preview && previewFor === rangeKey ? preview : null;
    const isV6 = values.cidr.includes(':');

    let cidrError: FieldError | null = range.error ? cidrErrorView(range.error, isV6, t) : null;
    if (!cidrError && currentPreview?.error) {
        const e = currentPreview.error;
        cidrError = {
            text: e.message || radioErrorText({ response: { data: e } }, t),
            fix: e.suggestion,
        };
    }
    if (!cidrError && serverError?.field === 'cidr') { cidrError = { text: serverError.text, fix: serverError.fix }; }
    const nameText = nameError ? nameErrorText(nameError, t) : serverError?.field === 'name' ? serverError.text : null;

    const warnings = cidrError ? [] : currentPreview ? previewWarnings(currentPreview, t) : range.warnings.map((w) => warningText(w, t));
    const hint = !cidrError && range.range?.bare
        ? t('One address: saved as {{cidr}}. Use this for a single gateway or a fixed laptop.', { cidr: range.range.cidr, ...RAW })
        : null;

    const set = (patch: Partial<NetworkFormValues>) => {
        setValues((v) => ({ ...v, ...patch }));
        setServerError(null);
    };

    async function save() {
        setTouched({ name: true, cidr: true });
        if (nameError || range.error || !range.range || currentPreview?.error) { return; }
        setSaving(true);
        const input = { name: values.name.trim(), cidr: range.range.cidr, radio_type: values.radio_type };
        try {
            const response = editingId === null ? await createNetwork(input) : await updateNetwork(editingId, input);
            onSaved(response);
        } catch (err) {
            const { body } = apiErrorOf(err);
            const text = radioErrorText(err, t);
            const code = body?.error ?? '';
            const field = code === 'invalid_name' || code === 'duplicate_name'
                ? 'name'
                : ['invalid_cidr', 'range_too_large', 'duplicate_range'].includes(code) ? 'cidr' : 'form';
            setServerError({ field, text, fix: body?.suggestion });
        } finally {
            setSaving(false);
        }
    }

    const showName = touched.name || serverError?.field === 'name';
    const showCidr = touched.cidr || serverError?.field === 'cidr';
    const formId = editingId === null ? 'new' : String(editingId);

    return (
        <form
            className={classes.netForm}
            aria-label={editing ? t('Edit {{name}}', { name: editing.name, ...RAW }) : t('Add radio network')}
            onSubmit={(e) => { e.preventDefault(); void save(); }}
            ref={formRef}
            noValidate
        >
            <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="md">
                <TextInput
                    id={`radio-net-name-${formId}`}
                    label={t('Name')}
                    value={values.name}
                    maxLength={80}
                    data-autofocus
                    autoFocus
                    onChange={(e) => set({ name: e.currentTarget.value })}
                    onBlur={() => setTouched((v) => ({ ...v, name: true }))}
                    error={showName && nameText ? nameText : undefined}
                />
                <Stack gap={4}>
                    <TextInput
                        id={`radio-net-cidr-${formId}`}
                        label={t('Address range or single address')}
                        placeholder="10.20.0.0/16"
                        value={values.cidr}
                        classNames={{ input: classes.mono }}
                        spellCheck={false}
                        autoComplete="off"
                        onChange={(e) => set({ cidr: e.currentTarget.value })}
                        onBlur={() => setTouched((v) => ({ ...v, cidr: true }))}
                        error={showCidr && cidrError ? (
                            <>
                                {cidrError.text}
                                {cidrError.fix && (
                                    <>
                                        {' '}
                                        <Anchor
                                            component="button"
                                            type="button"
                                            size="xs"
                                            className={classes.fixLink}
                                            onClick={() => set({ cidr: cidrError?.fix ?? values.cidr })}
                                        >
                                            {t('Use {{cidr}}', { cidr: cidrError.fix, ...RAW })}
                                        </Anchor>
                                    </>
                                )}
                            </>
                        ) : undefined}
                        description={hint ?? undefined}
                        inputWrapperOrder={['label', 'input', 'description', 'error']}
                    />
                    {warnings.map((w) => (
                        <Group key={w} gap={4} wrap="nowrap" align="flex-start" className={classes.toneWarn} data-testid="range-warning">
                            <Warning16Regular style={{ flexShrink: 0, marginTop: 2 }} aria-hidden />
                            <Text size="xs" c="inherit">{w}</Text>
                        </Group>
                    ))}
                </Stack>
                <Select
                    label={(
                        <>
                            {t('Radio type')}{' '}
                            <Text span size="sm" c="dimmed" fw={400}>{t('(optional)')}</Text>
                        </>
                    )}
                    placeholder={t('Not set')}
                    clearable
                    data={RADIO_TYPES.map((r) => ({ value: r, label: radioTypeLabel(r, t) ?? r }))}
                    value={values.radio_type}
                    onChange={(v) => set({ radio_type: (v as RadioType | null) ?? null })}
                    comboboxProps={{ withinPortal: true }}
                    onDropdownOpen={() => { typeListOpen.current = true; }}
                    onDropdownClose={() => { typeListOpen.current = false; }}
                />
            </SimpleGrid>
            <Group justify="space-between" mt="md" gap="sm">
                <Text size="sm" c={serverError?.field === 'form' ? undefined : 'dimmed'} className={serverError?.field === 'form' ? classes.toneBad : undefined} aria-live="polite">
                    {serverError?.field === 'form'
                        ? serverError.text
                        : !cidrError && currentPreview ? impactText(currentPreview, t) : ''}
                </Text>
                <Group gap="xs">
                    <Button variant="default" onClick={onCancel}>{t('Cancel')}</Button>
                    <Button type="submit" loading={saving}>{editing ? t('Save') : t('Add network')}</Button>
                </Group>
            </Group>
        </form>
    );
}

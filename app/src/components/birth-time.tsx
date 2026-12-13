import { View } from 'react-native';

import { Text } from '@/components/text';
import { Checkbox, Field, Row, Segmented } from '@/components/ui';
import { C } from '@/constants/theme';
import { useT } from '@/lib/i18n';

/** Birth time as the person enters it: 12-hour clock with AM/PM, or "I don't know". Stored as 24-hour "HH:MM", or null when unknown. */
export type BirthTime = { text: string; ampm: 'AM' | 'PM'; unknown: boolean };

/**
 * Only real 12-hour times can be typed: hours 01–12, minutes 00–59.
 * "4" -> "04", "13" -> "01:3", "1245" -> "12:45", "0475" -> "04:07" (a 7 can only start "07").
 */
export function maskTime12(v: string) {
  let d = v.replace(/\D/g, '');
  if (!d) return '';
  let h: string;
  if (+d[0] > 1) { h = `0${d[0]}`; d = d.slice(1); }
  else if (d.length === 1) return d;
  else {
    const two = d.slice(0, 2);
    if (two === '00') return '0';
    if (+two >= 1 && +two <= 12) { h = two; d = d.slice(2); }
    else { h = `0${d[0]}`; d = d.slice(1); } // "13" means 1 o'clock, then minutes
  }
  if (!d) return h;
  const m = +d[0] > 5 ? `0${d[0]}` : d.slice(0, 2);
  return `${h}:${m}`;
}

/** From the stored 24-hour value. A saved date with no time means the person said they don't know it. */
export function birthTimeFrom(stored?: string | null, hasDate?: boolean): BirthTime {
  if (!stored) return { text: '', ampm: 'AM', unknown: !!hasDate };
  const [h, m] = stored.split(':').map(Number);
  return { text: `${String(h % 12 || 12).padStart(2, '0')}:${String(m).padStart(2, '0')}`, ampm: h >= 12 ? 'PM' : 'AM', unknown: false };
}

/** To the stored 24-hour value: null when unknown, undefined when what was typed isn't a valid 12-hour time. */
export function birthTimeTo(b: BirthTime): string | null | undefined {
  if (b.unknown) return null;
  const m = b.text.match(/^(\d{1,2}):([0-5]\d)$/);
  if (!m || +m[1] < 1 || +m[1] > 12) return undefined;
  const h = (+m[1] % 12) + (b.ampm === 'PM' ? 12 : 0);
  return `${String(h).padStart(2, '0')}:${m[2]}`;
}

/** "18:30" -> "6:30 PM"; nothing saved -> "Not known". */
export function formatBirthTime(stored?: string | null, notKnown = 'Not known') {
  if (!stored) return notKnown;
  const [h, m] = stored.split(':').map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
}

/** forOther: the form is about someone else (a family member), so the wording says "their". */
export function BirthTimeField({ value, onChange, error, forOther }: { value: BirthTime; onChange: (v: BirthTime) => void; error?: string; forOther?: boolean }) {
  const { t } = useT();
  const off = value.unknown;
  return (
    <View style={{ gap: 10 }}>
      <Row style={{ alignItems: 'flex-start' }}>
        <View style={{ flex: 1 }}>
          <Field label={t('Time of birth')} required={!off} value={off ? '' : value.text} editable={!off} error={off ? undefined : error}
            onChangeText={(v) => onChange({ ...value, text: maskTime12(v) })} placeholder={off ? t('Not known') : 'HH:MM'} keyboardType="number-pad" maxLength={5}
            hint={off ? undefined : t('12-hour time, e.g. 06:45, then pick AM or PM')} />
        </View>
        <View style={{ width: 128, paddingTop: 26, opacity: off ? 0.45 : 1 }} pointerEvents={off ? 'none' : 'auto'}>
          <Segmented<'AM' | 'PM'> value={value.ampm} onChange={(ampm) => onChange({ ...value, ampm })} options={[['AM', 'AM'], ['PM', 'PM']]} />
        </View>
      </Row>
      <Checkbox checked={off} onChange={(unknown) => onChange({ ...value, unknown })}>
        <Text style={{ color: C.ink, fontSize: 14 }}>{forOther ? t('I don’t know their exact birth time') : t('I don’t know my exact birth time')}</Text>
      </Checkbox>
      {off ? (
        <Text style={{ color: C.muted, fontSize: 13, marginLeft: 4 }}>
          {forOther
            ? t('The chart will be drawn for 12:00 noon. The ascendant (Lagna) and houses need the exact time. You can add it later.')
            : t('Your chart will be drawn for 12:00 noon. The astrologer can still guide you, but the ascendant (Lagna) and houses need the exact time. You can add it later.')}
        </Text>
      ) : null}
    </View>
  );
}

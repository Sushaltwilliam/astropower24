import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';

import { Button, Card, Field, Grid, Label, notify, P, Screen, Segmented } from '@/components/ui';
import { api } from '@/lib/api';
import { Horoscope } from '@/lib/types';

type Which = 'today' | 'tomorrow';

/** YYYY-MM-DD in India time, `offset` days from today. */
function istDay(offset: number) {
  const ist = new Date(Date.now() + (5.5 * 60 + offset * 24 * 60) * 60 * 1000);
  return ist.toISOString().slice(0, 10);
}

/** Write each sign's daily horoscope; an empty box falls back to the built-in daily guidance. */
export default function AdminHoroscopes() {
  const [which, setWhich] = useState<Which>('today');
  const [signs, setSigns] = useState<Horoscope[]>([]);
  const [texts, setTexts] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const day = istDay(which === 'today' ? 0 : 1);

  const load = useCallback(async () => {
    try {
      const r = await api<{ day: string; signs: Horoscope[] }>(`/admin/horoscopes?day=${day}`);
      setSigns(r.signs);
      setTexts(Object.fromEntries(r.signs.map((s) => [s.sign, s.written_by_team ? s.text : ''])));
    } catch (e: any) {
      notify('Could not load', e.message);
    }
  }, [day]);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const save = async () => {
    setSaving(true);
    try {
      const r = await api<{ signs: Horoscope[] }>('/admin/horoscopes', { method: 'PUT', body: { day, texts } });
      setSigns(r.signs);
      notify('Horoscopes saved', `Customers see them on ${day}. Empty boxes use the built-in guidance.`);
    } catch (e: any) {
      notify('Not saved', e.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Screen tabs={false} edges={[]} onRefresh={load}>
      <Segmented<Which> value={which} onChange={setWhich} options={[['today', 'Today'], ['tomorrow', 'Tomorrow']]} />
      <P muted>{day} · India time. Leave a box empty to show the built-in daily guidance for that sign.</P>
      <Grid cols={2}>
        {signs.map((s) => (
          <Card key={s.sign}>
            <Label>{s.sign} · {s.english}{s.written_by_team ? ' · written by the team' : ''}</Label>
            <Field value={texts[s.sign] ?? ''} onChangeText={(v) => setTexts((t) => ({ ...t, [s.sign]: v }))} multiline
              placeholder={s.written_by_team ? '' : `Built-in: ${s.text}`} maxLength={1200} />
          </Card>
        ))}
      </Grid>
      <Button title="Save horoscopes" icon="checkmark" onPress={save} loading={saving} disabled={!signs.length} />
    </Screen>
  );
}

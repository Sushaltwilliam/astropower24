import { useFocusEffect } from 'expo-router';
import { BirthTime, BirthTimeField, birthTimeFrom, birthTimeTo, formatBirthTime } from '@/components/birth-time';
import { useCallback, useState } from 'react';
import { View } from 'react-native';

import { Text } from '@/components/text';
import { Avatar, Button, Card, Chip, confirm, Empty, Field, H2, Ionicons, notify, P, Row, Screen, Segmented } from '@/components/ui';
import { C } from '@/constants/theme';
import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { FamilyProfile } from '@/lib/types';

const RELATIONS = ['Spouse', 'Partner', 'Son', 'Daughter', 'Father', 'Mother', 'Brother', 'Sister', 'Friend', 'Other'];
type Gender = 'female' | 'male' | 'other';
const EMPTY = { name: '', relation: 'Spouse', gender: 'female' as Gender, date: '', time: birthTimeFrom() as BirthTime, place: '' };

const maskDate = (v: string) => v.replace(/\D/g, '').slice(0, 8).replace(/^(\d{2})(\d)/, '$1/$2').replace(/^(\d{2}\/\d{2})(\d)/, '$1/$2');
const toIso = (d: string) => { const m = d.match(/^(\d{2})\/(\d{2})\/(\d{4})$/); return m ? `${m[3]}-${m[2]}-${m[1]}` : ''; };
const fromIso = (d: string) => { const m = d.match(/^(\d{4})-(\d{2})-(\d{2})$/); return m ? `${m[3]}/${m[2]}/${m[1]}` : ''; };

/** Saved birth details for the people a customer asks about: spouse, children, parents… */
export default function Family() {
  const { t } = useT();
  const [list, setList] = useState<FamilyProfile[]>([]);
  const [form, setForm] = useState<typeof EMPTY | null>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => { api<FamilyProfile[]>('/me/family').then(setList).catch(() => {}); }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const set = (k: 'name' | 'relation' | 'date' | 'place') => (v: string) => setForm((f) => (f ? { ...f, [k]: v } : f));
  const open = (f?: FamilyProfile) => {
    setEditing(f?.id ?? null);
    setForm(f ? { name: f.name, relation: f.relation, gender: (f.gender as Gender) || 'other', date: fromIso(f.birth_date), time: birthTimeFrom(f.birth_time, true), place: f.birth_place || '' } : EMPTY);
  };

  const save = async () => {
    if (!form) return;
    const iso = toIso(form.date);
    if (form.name.trim().length < 2) return notify(t('Enter their name'));
    if (!iso) return notify(t('Enter the date of birth as DD/MM/YYYY'));
    const time24 = birthTimeTo(form.time);
    if (time24 === undefined) return notify(t('Enter time as HH:MM, e.g. 06:45, then pick AM or PM'));
    setBusy(true);
    try {
      const body = { name: form.name.trim(), relation: form.relation, gender: form.gender, birth_date: iso, birth_time: time24, birth_place: form.place.trim() || null };
      await api(editing ? `/me/family/${editing}` : '/me/family', { method: editing ? 'PUT' : 'POST', body });
      setForm(null);
      load();
    } catch (e: any) {
      notify(t('Not saved'), e.message);
    } finally {
      setBusy(false);
    }
  };

  const remove = (f: FamilyProfile) => confirm(t('Delete {name}?', { name: f.name }), t('Their birth details will be removed from your account.'), async () => {
    await api(`/me/family/${f.id}`, { method: 'DELETE' }).catch((e) => notify(e.message));
    load();
  }, t('Delete'));

  if (form) {
    return (
      <Screen tabs={false} edges={[]}>
        <Card>
          <H2>{editing ? t('Edit profile') : t('Add a family member')}</H2>
          <Field label={t('Name')} required value={form.name} onChangeText={set('name')} autoCapitalize="words" />
          <Text style={{ color: C.muted, fontSize: 13, fontWeight: '600', marginLeft: 4 }}>{t('Relation')}</Text>
          <Row gap={8} style={{ flexWrap: 'wrap' }}>
            {RELATIONS.map((r) => <Chip key={r} label={t(r)} active={form.relation === r} onPress={() => set('relation')(r)} />)}
          </Row>
          <Segmented<Gender> value={form.gender} onChange={(g) => setForm({ ...form, gender: g })}
            options={[['female', t('Female')], ['male', t('Male')], ['other', t('Other')]]} />
          <Field label={t('Date of birth')} required value={form.date} onChangeText={(v) => set('date')(maskDate(v))} placeholder="DD/MM/YYYY" keyboardType="number-pad" />
          <BirthTimeField forOther value={form.time} onChange={(time) => setForm({ ...form, time })} />
          <Field label={t('Place of birth')} value={form.place} onChangeText={set('place')} placeholder={t('City, State')} />
          <Button title={t('Save')} icon="checkmark" onPress={save} loading={busy} />
          <Button kind="ghost" small title={t('Cancel')} onPress={() => setForm(null)} />
        </Card>
      </Screen>
    );
  }

  return (
    <Screen tabs={false} edges={[]} onRefresh={load}>
      <P muted>{t('Save birth details for the people you ask about. Choose them when you start a consultation.')}</P>
      {list.length ? (
        <Card style={{ paddingVertical: 4, gap: 0 }}>
          {list.map((f, i) => (
            <Row key={f.id} gap={12} style={{ paddingVertical: 12, borderTopWidth: i ? 1 : 0, borderTopColor: C.line }}>
              <Avatar name={f.name} size={42} />
              <View style={{ flex: 1 }}>
                <Text style={{ color: C.ink, fontSize: 16, fontWeight: '600' }}>{f.name} · {t(f.relation)}</Text>
                <Text style={{ color: C.muted, fontSize: 13 }}>{fromIso(f.birth_date)} · {formatBirthTime(f.birth_time, t('Time not known'))}{f.birth_place ? ` · ${f.birth_place}` : ''}</Text>
              </View>
              <Button small kind="ghost" title={t('Edit')} onPress={() => open(f)} />
              <Ionicons name="trash-outline" size={20} color={C.red} onPress={() => remove(f)} accessibilityLabel={t('Delete')} />
            </Row>
          ))}
        </Card>
      ) : (
        <Empty icon="people-outline" title={t('No family profiles yet')} text={t('Add your spouse, children or parents to ask about them.')} />
      )}
      {list.length < 10 && <Button title={t('Add a family member')} icon="person-add" onPress={() => open()} />}
    </Screen>
  );
}

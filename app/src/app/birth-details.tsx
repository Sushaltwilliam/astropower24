import { router, Stack } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { Text } from '@/components/text';

import { BirthTime, BirthTimeField, birthTimeFrom, birthTimeTo } from '@/components/birth-time';
import { Button, Card, Field, H1, Ionicons, P, Row, Screen, Segmented } from '@/components/ui';
import { C } from '@/constants/theme';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useT } from '@/lib/i18n';

/** Auto-insert separators while typing: "14081996" -> "14/08/1996". */
const maskDate = (t: string) => t.replace(/\D/g, '').slice(0, 8).replace(/^(\d{2})(\d)/, '$1/$2').replace(/^(\d{2}\/\d{2})(\d)/, '$1/$2');
const toDisplay = (iso?: string | null) => (iso ? iso.split('-').reverse().join('/') : '');

type Gender = 'female' | 'male' | 'other';
type Problem = 'name' | 'date' | 'time' | 'place';

/**
 * Name, gender, date, time and place of birth. A new customer lands here right after signing up and can't skip it
 * (the app sends them back here until it is saved); later it is opened from the profile to edit.
 */
export default function BirthDetails() {
  const { user, refresh, signOut } = useAuth();
  const { t } = useT();
  const firstTime = !user?.birth_date;
  const [name, setName] = useState(user?.name || '');
  const [gender, setGender] = useState<Gender>((user?.gender as Gender) || 'female');
  const [date, setDate] = useState(toDisplay(user?.birth_date));
  const [time, setTime] = useState<BirthTime>(birthTimeFrom(user?.birth_time, !!user?.birth_date));
  const [place, setPlace] = useState(user?.birth_place || '');
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  const [error, setError] = useState('');

  const m = date.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  const time24 = birthTimeTo(time);
  const problems: Partial<Record<Problem, string>> = {};
  if (name.trim().length < 2) problems.name = t('Enter your full name');
  if (!m || +m[1] < 1 || +m[1] > 31 || +m[2] < 1 || +m[2] > 12) problems.date = t('Enter date of birth as DD/MM/YYYY');
  if (time24 === undefined) problems.time = time.text ? t('Enter time as HH:MM, e.g. 06:45, then pick AM or PM') : t('Enter your birth time, or tick “I don’t know”');
  if (place.trim().length < 2) problems.place = t('Enter the town or city you were born in');
  const show = (k: Problem) => (tried ? problems[k] : undefined);

  const save = async () => {
    setTried(true);
    if (Object.keys(problems).length || !m) return;
    setBusy(true);
    setError('');
    try {
      await api('/me', { method: 'PATCH', body: { name: name.trim(), gender, birth_date: `${m[3]}-${m[2]}-${m[1]}`, birth_time: time24 ?? null, birth_place: place.trim() } });
      await refresh();
      if (!firstTime && router.canGoBack()) router.back();
      else router.replace('/');
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen edges={[]} tabs={false}>
      {/* On first sign-up there is nowhere to go back to: these details are needed before anything else. */}
      {firstTime ? <Stack.Screen options={{ title: t('Your birth details'), headerLeft: () => null, headerBackVisible: false, gestureEnabled: false }} /> : null}
      <View style={{ gap: 6 }}>
        <H1>{firstTime ? t('One last step') : t('About you')}</H1>
        <P muted>{t('Astrologers use these to read your chart. Only the expert you consult can see them.')}</P>
      </View>
      <Card>
        <Field label={t('Full name')} required error={show('name')} value={name} onChangeText={setName} placeholder={t('Your name')} autoCapitalize="words" />
        <Segmented<Gender> value={gender} onChange={setGender} options={[['female', t('Female')], ['male', t('Male')], ['other', t('Other')]]} />
      </Card>
      <Card>
        <Field label={t('Date of birth')} required error={show('date')} value={date} onChangeText={(v) => setDate(maskDate(v))} placeholder="DD/MM/YYYY" keyboardType="number-pad" />
        <BirthTimeField value={time} onChange={setTime} error={show('time')} />
        <Field label={t('Place of birth')} required error={show('place')} value={place} onChangeText={setPlace} placeholder={t('Town or city, State')} autoCapitalize="words" />
      </Card>
      {error ? (
        <Row gap={6}><Ionicons name="alert-circle" size={16} color={C.red} /><Text style={{ color: C.red, flex: 1 }}>{error}</Text></Row>
      ) : null}
      <Button title={firstTime ? t('Continue') : t('Save')} onPress={save} loading={busy} />
      {firstTime ? <Button kind="ghost" small title={t('Sign out')} onPress={signOut} /> : null}
    </Screen>
  );
}

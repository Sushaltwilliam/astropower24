import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from '@/components/text';

import { Button, Card, Columns, Field, H2, Ionicons, Label, notify, P, Row, Screen } from '@/components/ui';
import { C, radius } from '@/constants/theme';
import { api } from '@/lib/api';
import { formatDateInput, formatTimeInput, fromIsoDate, toIsoDate, validTime } from '@/lib/astro';
import { useAuth } from '@/lib/auth';
import { useT } from '@/lib/i18n';

interface Chart { moon_rashi: string; nakshatra: string; pada: number; gana: string; nadi: string; time_known: boolean }
interface Result {
  total: number; max: number; verdict: string; doshas: string[];
  kootas: { name: string; max: number; score: number; about: string }[];
  boy: Chart; girl: Chart;
}

/** Kundli matching: the eight kootas (Gun Milan) out of 36 from both birth dates and times. */
export default function Matching() {
  const { t } = useT();
  const { user } = useAuth();
  const mineIsGirl = user?.gender === 'female';
  const own = { date: fromIsoDate(user?.birth_date), time: user?.birth_time || '' };
  const [boy, setBoy] = useState(mineIsGirl ? { date: '', time: '' } : own);
  const [girl, setGirl] = useState(mineIsGirl ? own : { date: '', time: '' });
  const [r, setR] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async () => {
    const b = toIsoDate(boy.date), g = toIsoDate(girl.date);
    if (!b || !g) return notify(t('Enter both dates of birth as DD/MM/YYYY'));
    if (!validTime(boy.time) || !validTime(girl.time)) return notify(t('Enter times as HH:MM (24-hour), or leave them empty'));
    setBusy(true);
    try {
      setR(await api<Result>('/matching', { body: { boy: { date: b, time: boy.time }, girl: { date: g, time: girl.time } } }));
    } catch (e: any) {
      notify(e.message);
    } finally {
      setBusy(false);
    }
  };

  const person = (label: string, icon: 'male' | 'female', v: { date: string; time: string }, set: (v: { date: string; time: string }) => void) => (
    <Card>
      <Row gap={8}><Ionicons name={icon} size={18} color={icon === 'male' ? '#3D7FC4' : '#C2477A'} /><H2>{label}</H2></Row>
      <Row style={{ alignItems: 'flex-start' }}>
        <View style={{ flex: 3 }}><Field label={t('Date of birth')} value={v.date} placeholder="DD/MM/YYYY" keyboardType="number-pad"
          onChangeText={(x) => set({ ...v, date: formatDateInput(x) })} /></View>
        <View style={{ flex: 2 }}><Field label={t('Time')} value={v.time} placeholder="HH:MM" keyboardType="number-pad"
          onChangeText={(x) => set({ ...v, time: formatTimeInput(x) })} /></View>
      </Row>
    </Card>
  );

  const pct = r ? r.total / r.max : 0;
  const tone = pct >= 0.66 ? C.green : pct >= 0.5 ? C.gold : C.orange;
  return (
    <Screen tabs={false} edges={[]}>
      <Columns>
        <View style={{ gap: 16 }}>
          {person(t('Boy'), 'male', boy, setBoy)}
          {person(t('Girl'), 'female', girl, setGirl)}
          <Button icon="heart" title={t('Match kundlis')} onPress={run} loading={busy} />
          <Label>{t('Times are read as India time. Without a time, noon is used and the Moon’s nakshatra may differ.')}</Label>
        </View>
        {r ? (
          <View style={{ gap: 16 }}>
            <View style={styles.hero}>
              <Text style={styles.eyebrow}>{t('Gun Milan')}</Text>
              <Text display style={styles.score}>{r.total}<Text style={styles.outOf}> / {r.max}</Text></Text>
              <Text style={styles.verdict}>{t(r.verdict)}</Text>
              <View style={styles.track}><View style={[styles.fill, { width: `${pct * 100}%` }]} /></View>
            </View>
            {r.doshas.length > 0 && (
              <Card style={{ borderColor: C.orange }}>
                <Row gap={8}><Ionicons name="alert-circle" size={18} color={C.orange} /><Text style={{ color: C.ink, fontWeight: '600' }}>{r.doshas.map((d) => t(d)).join(' · ')}</Text></Row>
                <P muted>{t('Doshas often have remedies or cancellations in the full charts. Discuss them with an astrologer before deciding.')}</P>
              </Card>
            )}
            <Card style={{ gap: 12 }}>
              {r.kootas.map((k) => (
                <View key={k.name} style={{ gap: 4 }}>
                  <Row style={{ justifyContent: 'space-between' }}>
                    <Text style={{ color: C.ink, fontWeight: '600' }}>{t(k.name)}</Text>
                    <Text style={{ color: C.ink, fontWeight: '700' }}>{k.score} / {k.max}</Text>
                  </Row>
                  <View style={styles.kTrack}><View style={[styles.kFill, { width: `${(k.score / k.max) * 100}%`, backgroundColor: k.score === 0 ? C.red : tone }]} /></View>
                  <Label>{t(k.about)}</Label>
                </View>
              ))}
            </Card>
            <Card>
              <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
                {[[t('Boy'), r.boy], [t('Girl'), r.girl]].map(([label, c]: any) => (
                  <View key={label} style={{ flex: 1, gap: 2 }}>
                    <Label>{label}</Label>
                    <Text style={{ color: C.ink, fontWeight: '600' }}>{t(c.moon_rashi)} · {t(c.nakshatra)}</Text>
                    <Label>{t(c.gana)} · {t('{nadi} nadi', { nadi: t(c.nadi) })}</Label>
                  </View>
                ))}
              </Row>
              <Button kind="outline" icon="chatbubbles" title={t('Ask a marriage astrologer')}
                onPress={() => router.push({ pathname: '/astrologers', params: { topic: 'Marriage' } })} />
            </Card>
          </View>
        ) : (
          <Card style={{ alignItems: 'center', gap: 10, paddingVertical: 28 }}>
            <Ionicons name="heart-circle-outline" size={44} color="#C2477A" />
            <H2 style={{ textAlign: 'center' }}>{t('Check compatibility before marriage')}</H2>
            <P muted style={{ textAlign: 'center' }}>{t('The traditional eight-koota match scores Varna, Vashya, Tara, Yoni, Graha Maitri, Gana, Bhakoot and Nadi out of 36.')}</P>
          </Card>
        )}
      </Columns>
    </Screen>
  );
}

const styles = StyleSheet.create({
  hero: { padding: 20, borderRadius: radius.lg, alignItems: 'center', gap: 6, backgroundColor: C.royal },
  eyebrow: { color: 'rgba(255,255,255,0.72)', fontSize: 13, fontWeight: '500' },
  score: { color: '#FFFFFF', fontSize: 52, fontWeight: '700' },
  outOf: { fontSize: 24, color: 'rgba(255,255,255,0.8)' },
  verdict: { color: '#FFFFFF', fontSize: 16, fontWeight: '600' },
  track: { alignSelf: 'stretch', height: 8, borderRadius: 4, backgroundColor: 'rgba(255,255,255,0.25)', marginTop: 6 },
  fill: { height: 8, borderRadius: 4, backgroundColor: C.goldLight },
  kTrack: { height: 6, borderRadius: 3, backgroundColor: C.line },
  kFill: { height: 6, borderRadius: 3 },
});

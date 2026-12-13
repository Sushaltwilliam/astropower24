import { router, useFocusEffect } from 'expo-router';
import { formatBirthTime } from '@/components/birth-time';
import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from '@/components/text';

import { AstroCard } from '@/components/astro-card';
import { Button, Card, Columns, Empty, Grid, H2, Ionicons, Label, P, Row, Screen } from '@/components/ui';
import { C, radius } from '@/constants/theme';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { Astrologer } from '@/lib/types';

// Sidereal (Vedic) sun signs by birth date, using the usual Lahiri-based date ranges.
const RASHIS = [
  { name: 'Mesha', en: 'Aries', from: [4, 14], element: 'Fire', ruler: 'Mars' },
  { name: 'Vrishabha', en: 'Taurus', from: [5, 15], element: 'Earth', ruler: 'Venus' },
  { name: 'Mithuna', en: 'Gemini', from: [6, 15], element: 'Air', ruler: 'Mercury' },
  { name: 'Karka', en: 'Cancer', from: [7, 16], element: 'Water', ruler: 'Moon' },
  { name: 'Simha', en: 'Leo', from: [8, 17], element: 'Fire', ruler: 'Sun' },
  { name: 'Kanya', en: 'Virgo', from: [9, 17], element: 'Earth', ruler: 'Mercury' },
  { name: 'Tula', en: 'Libra', from: [10, 17], element: 'Air', ruler: 'Venus' },
  { name: 'Vrishchika', en: 'Scorpio', from: [11, 16], element: 'Water', ruler: 'Mars' },
  { name: 'Dhanu', en: 'Sagittarius', from: [12, 16], element: 'Fire', ruler: 'Jupiter' },
  { name: 'Makara', en: 'Capricorn', from: [1, 14], element: 'Earth', ruler: 'Saturn' },
  { name: 'Kumbha', en: 'Aquarius', from: [2, 13], element: 'Air', ruler: 'Saturn' },
  { name: 'Meena', en: 'Pisces', from: [3, 14], element: 'Water', ruler: 'Jupiter' },
];

// Tropical (Western) sun-sign start dates, in the same order as RASHIS.
const TROPICAL_FROM: [number, number][] = [[3, 21], [4, 20], [5, 21], [6, 21], [7, 23], [8, 23], [9, 23], [10, 23], [11, 22], [12, 22], [1, 20], [2, 19]];

function pick<T extends { from: number[] }>(signs: T[], isoDate: string): T {
  const [, m, d] = isoDate.split('-').map(Number);
  const key = m * 100 + d;
  // Walk the signs in calendar order and keep the last one whose start date has passed.
  const ordered = [...signs].sort((a, b) => a.from[0] * 100 + a.from[1] - (b.from[0] * 100 + b.from[1]));
  let sign = ordered[ordered.length - 1];
  for (const s of ordered) if (key >= s.from[0] * 100 + s.from[1]) sign = s;
  return sign;
}

/** The sidereal (Vedic) sun sign, the one the page is about. */
const sunSign = (isoDate: string) => pick(RASHIS, isoDate);
/** The tropical sun sign most people know from Western horoscopes; often one sign ahead of the Vedic one. */
const westernSign = (isoDate: string) => pick(RASHIS.map((r, i) => ({ en: r.en, from: TROPICAL_FROM[i] })), isoDate).en;

interface BirthChart {
  moon_rashi: string; sun_rashi: string; nakshatra: string; pada: number; nakshatra_lord: string; rashi_lord: string;
  gana: string; nadi: string; yoni: string; tithi: string; paksha: string; vara: string; time_known: boolean;
}

const fmtDate = (iso: string) => new Date(iso + 'T00:00:00').toLocaleDateString([], { day: 'numeric', month: 'long', year: 'numeric' });

export default function Kundli() {
  const { user } = useAuth();
  const [experts, setExperts] = useState<Astrologer[]>([]);
  useFocusEffect(useCallback(() => {
    api<Astrologer[]>('/astrologers?skill=Vedic&sort=rating').then((l) => setExperts(l.slice(0, 4))).catch(() => {});
  }, []));
  // Moon sign, nakshatra and the rest, calculated on the server from the date and time of birth.
  const [chart, setChart] = useState<BirthChart | null>(null);
  useEffect(() => {
    if (!user?.birth_date) return;
    api<BirthChart>('/birth-chart', { body: { date: user.birth_date, time: user.birth_time || '' } }).then(setChart).catch(() => {});
  }, [user?.birth_date, user?.birth_time]);

  if (!user?.birth_date) {
    return (
      <Screen tabs={false} edges={[]}>
        <Empty icon="planet-outline" title="Add your birth details" text="Your Kundli is drawn from your date, time and place of birth." />
        <Button title="Add birth details" icon="create" onPress={() => router.push('/birth-details')} />
      </Screen>
    );
  }

  const sign = sunSign(user.birth_date);
  const facts: [string, string][] = [['Element', sign.element], ['Ruling planet', sign.ruler], ['Western sun sign (approx.)', westernSign(user.birth_date)]];

  return (
    <Screen tabs={false} edges={[]}>
      <Columns weights={[3, 2]}>
        <View style={styles.hero}>
          <View style={styles.ring}><Ionicons name="planet" size={40} color={C.goldLight} /></View>
          <Text style={styles.eyebrow}>Sun sign · Vedic</Text>
          <Text style={styles.sign}>{sign.name}</Text>
          <Text style={styles.signEn}>{sign.en}</Text>
          <Row gap={8} style={{ flexWrap: 'wrap', justifyContent: 'center' }}>
            {facts.map(([k, v]) => (
              <View key={k} style={styles.pill}><Text style={styles.pillK}>{k}</Text><Text style={styles.pillV}>{v}</Text></View>
            ))}
          </Row>
        </View>

        <Card>
          <H2>Your birth details</H2>
          {[['Name', user.name], ['Date of birth', fmtDate(user.birth_date)], ['Time of birth', formatBirthTime(user.birth_time)],
            ['Place of birth', user.birth_place || 'Not added']].map(([k, v]) => (
            <Row key={k} style={{ justifyContent: 'space-between', paddingVertical: 4 }}><Label>{k}</Label><Text style={styles.val}>{v}</Text></Row>
          ))}
          <Button small kind="ghost" title="Edit birth details" icon="create-outline" onPress={() => router.push('/birth-details')} />
        </Card>
      </Columns>

      {chart && (
        <Card>
          <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap', rowGap: 4 }}>
            <H2>Your Moon chart</H2>
            {!chart.time_known && <Label>Calculated for noon: add your birth time</Label>}
          </Row>
          <View style={styles.chartGrid}>
            {([['Moon sign (Rashi)', chart.moon_rashi, `Lord: ${chart.rashi_lord}`], ['Nakshatra', chart.nakshatra, `Pada ${chart.pada} · Lord: ${chart.nakshatra_lord}`],
              ['Gana', chart.gana, 'Temperament'], ['Nadi', chart.nadi, 'Constitution'], ['Yoni', chart.yoni, 'Nature'],
              ['Birth tithi', `${chart.paksha} ${chart.tithi}`, chart.vara]] as [string, string, string][]).map(([k, v, sub]) => (
              <View key={k} style={styles.chartCell}>
                <Label>{k}</Label>
                <Text style={styles.chartValue}>{v}</Text>
                <Text style={styles.chartSub}>{sub}</Text>
              </View>
            ))}
          </View>
          <Label>Moon positions use the Lahiri ayanamsa and India time. These also power Kundli matching.</Label>
        </Card>
      )}

      <Card>
        <H2>Get your full Kundli read</H2>
        <P muted>
          Your sun and Moon signs are the starting point. Your ascendant, houses and dasha periods need your exact birth time and place,
          and a Vedic astrologer reads them with you live.
        </P>
        {!user.birth_time && (
          <Row gap={8} style={styles.note}>
            <Ionicons name="time-outline" size={16} color={C.gold} />
            <Text style={{ color: C.gold, flex: 1, fontSize: 13 }}>Add your time of birth for an accurate ascendant and houses.</Text>
          </Row>
        )}
      </Card>

      <H2>Vedic astrologers</H2>
      <Grid cols={2}>{experts.map((a) => <AstroCard key={a.id} a={a} />)}</Grid>
      <Label>Sun sign uses standard sidereal date ranges and can differ by a day near a sign change.</Label>
    </Screen>
  );
}

const styles = StyleSheet.create({
  hero: { borderRadius: radius.lg, padding: 26, alignItems: 'center', gap: 6, backgroundColor: C.royal },
  ring: { width: 84, height: 84, borderRadius: 42, borderWidth: 1.5, borderColor: 'rgba(240,205,126,0.6)', alignItems: 'center', justifyContent: 'center', marginBottom: 6 },
  eyebrow: { color: C.goldLight, fontSize: 13, fontWeight: '500' },
  sign: { color: C.white, fontSize: 40, fontWeight: '700', letterSpacing: -1 },
  signEn: { color: 'rgba(255,255,255,0.75)', fontSize: 16, marginBottom: 10 },
  pill: { backgroundColor: 'rgba(255,255,255,0.12)', borderRadius: 14, paddingVertical: 8, paddingHorizontal: 14, alignItems: 'center' },
  pillK: { color: 'rgba(255,255,255,0.65)', fontSize: 11 },
  pillV: { color: C.white, fontSize: 15, fontWeight: '700' },
  val: { color: C.ink, fontSize: 15, fontWeight: '600', flexShrink: 1, textAlign: 'right' },
  note: { backgroundColor: C.goldSoft, padding: 12, borderRadius: 12 },
  chartGrid: { flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -6 },
  chartCell: { width: '50%', padding: 6, gap: 2 },
  chartValue: { color: C.ink, fontSize: 16, fontWeight: '700' },
  chartSub: { color: C.muted, fontSize: 13 },
});

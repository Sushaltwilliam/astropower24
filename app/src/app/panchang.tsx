import { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '@/components/text';

import { Card, Chip, Columns, H2, IconName, Ionicons, Label, Row, Screen } from '@/components/ui';
import { C, radius } from '@/constants/theme';
import { api, cached } from '@/lib/api';
import { clock } from '@/lib/astro';
import { useT } from '@/lib/i18n';

export interface Panchang {
  date: string; vara: string; weekday: string; sunrise: string; sunset: string; moon_rashi: string; sun_rashi: string; moon_phase_percent: number;
  tithi: { name: string; number: number; paksha: string; ends: string };
  nakshatra: { name: string; pada: number; ends: string };
  yoga: { name: string; ends: string }; karana: { name: string; ends: string };
  rahu_kaal: { start: string; end: string }; yamaganda: { start: string; end: string }; gulika: { start: string; end: string };
  abhijit: { start: string; end: string };
}

const CITIES: [string, number, number][] = [
  ['New Delhi', 28.6139, 77.209], ['Mumbai', 19.076, 72.8777], ['Kolkata', 22.5726, 88.3639], ['Chennai', 13.0827, 80.2707],
  ['Bengaluru', 12.9716, 77.5946], ['Hyderabad', 17.385, 78.4867], ['Varanasi', 25.3176, 82.9739],
];
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const span = (s: { start: string; end: string }) => `${clock(s.start)} – ${clock(s.end)}`;

/** Today's Panchang: the five limbs with their end times, sun times and the day's good and bad windows. */
export default function PanchangScreen() {
  const { t } = useT();
  const [day, setDay] = useState(() => new Date());
  const [city, setCity] = useState(0);
  const path = `/panchang?day=${iso(day)}&lat=${CITIES[city][1]}&lon=${CITIES[city][2]}`;
  const [got, setGot] = useState<{ path: string; data: Panchang } | null>(null);
  const load = useCallback(() => { api<Panchang>(path).then((data) => setGot({ path, data })).catch(() => {}); }, [path]);
  useEffect(() => { load(); }, [load]);
  const p: Panchang | null = got?.path === path ? got.data : cached<Panchang>(path) || null;

  const shift = (n: number) => setDay((d) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n));
  const isToday = iso(day) === iso(new Date());
  const limbs: [string, string, string, IconName][] = p ? [
    [t('Tithi'), `${t(p.tithi.paksha)} ${t(p.tithi.name)}`, p.tithi.ends, 'moon'],
    [t('Nakshatra'), `${t(p.nakshatra.name)} · ${t('pada')} ${p.nakshatra.pada}`, p.nakshatra.ends, 'star'],
    [t('Yoga'), t(p.yoga.name), p.yoga.ends, 'infinite'],
    [t('Karana'), t(p.karana.name), p.karana.ends, 'contrast'],
  ] : [];

  return (
    <Screen tabs={false} edges={[]} onRefresh={load}>
      <View style={styles.hero}>
        <Row style={{ justifyContent: 'space-between' }}>
          <Pressable onPress={() => shift(-1)} hitSlop={10} style={styles.arrow}><Ionicons name="chevron-back" size={20} color={C.goldLight} /></Pressable>
          <View style={{ alignItems: 'center' }}>
            <Text style={styles.eyebrow}>{isToday ? t('Today') : day.toLocaleDateString([], { weekday: 'long' })}</Text>
            <Text style={styles.date}>{day.toLocaleDateString([], { day: 'numeric', month: 'long', year: 'numeric' })}</Text>
          </View>
          <Pressable onPress={() => shift(1)} hitSlop={10} style={styles.arrow}><Ionicons name="chevron-forward" size={20} color={C.goldLight} /></Pressable>
        </Row>
        {p && (
          <>
            <View style={{ alignItems: 'center', gap: 4 }}>
              <MoonPhase percent={p.moon_phase_percent} waxing={p.tithi.paksha === 'Shukla'} />
              <Text display style={styles.tithi}>{t(p.tithi.paksha)} {t(p.tithi.name)}</Text>
              <Text style={styles.sub}>{t(p.vara)} · {t('Moon in {sign}', { sign: t(p.moon_rashi) })}</Text>
            </View>
            <Row style={{ justifyContent: 'space-around' }}>
              <View style={styles.sunBox}><Ionicons name="sunny-outline" size={16} color={C.goldLight} /><Text style={styles.sunText}>{clock(p.sunrise)}</Text></View>
              <View style={styles.sunBox}><Ionicons name="moon-outline" size={16} color={C.goldLight} /><Text style={styles.sunText}>{clock(p.sunset)}</Text></View>
            </Row>
          </>
        )}
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 8 }}>
        {CITIES.map(([name], i) => <Chip key={name} label={name} icon={i === city ? 'location' : undefined} active={i === city} onPress={() => setCity(i)} />)}
      </ScrollView>

      {p && (
        <Columns>
          <Card style={{ paddingVertical: 4, gap: 0 }}>
            {limbs.map(([label, value, ends, icon], i) => (
              <Row key={label} gap={12} style={[styles.line, i > 0 && styles.border]}>
                <View style={styles.icon}><Ionicons name={icon} size={17} color={C.royal} /></View>
                <View style={{ flex: 1 }}>
                  <Label>{label}</Label>
                  <Text style={styles.value}>{value}</Text>
                </View>
                <Text style={styles.until}>{t('until {time}', { time: clock(ends) })}</Text>
              </Row>
            ))}
          </Card>
          <View style={{ gap: 16 }}>
            <Card>
              <H2>{t('Avoid for new work')}</H2>
              <Window label={t('Rahu kaal')} value={span(p.rahu_kaal)} color={C.red} />
              <Window label={t('Yamaganda')} value={span(p.yamaganda)} color={C.orange} />
              <Window label={t('Gulika kaal')} value={span(p.gulika)} color={C.orange} />
            </Card>
            <Card>
              <H2>{t('Auspicious')}</H2>
              <Window label={t('Abhijit muhurat')} value={span(p.abhijit)} color={C.green} />
              <Label>{t('Sun in {sign} · times for {city}', { sign: t(p.sun_rashi), city: CITIES[city][0] })}</Label>
            </Card>
          </View>
        </Columns>
      )}
      <Label>{t('Calculated for the selected city with the Lahiri ayanamsa. For muhurat of a wedding or griha pravesh, ask an astrologer.')}</Label>
    </Screen>
  );
}

function Window({ label, value, color }: { label: string; value: string; color: string }) {
  return (
    <Row style={{ justifyContent: 'space-between' }}>
      <Row gap={8}><View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: color }} /><Text style={{ color: C.ink, fontSize: 15 }}>{label}</Text></Row>
      <Text style={{ color: C.ink, fontWeight: '600', fontSize: 15 }}>{value}</Text>
    </Row>
  );
}

/** The Moon's lit fraction, drawn with two overlapping discs. */
export function MoonPhase({ percent, waxing, size = 56 }: { percent: number; waxing: boolean; size?: number }) {
  const shadowOffset = (percent / 100) * size * (waxing ? -1 : 1);
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, overflow: 'hidden', backgroundColor: '#F4E3B5' }}>
      <View style={{ position: 'absolute', width: size, height: size, borderRadius: size / 2, backgroundColor: '#2A1450', left: shadowOffset }} />
    </View>
  );
}

const styles = StyleSheet.create({
  hero: { padding: 18, borderRadius: radius.lg, gap: 16, backgroundColor: C.royal },
  arrow: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.12)' },
  eyebrow: { color: C.goldLight, fontSize: 13, fontWeight: '500' },
  date: { color: '#FFFFFF', fontSize: 17, fontWeight: '600' },
  tithi: { color: '#FFFFFF', fontSize: 28, fontWeight: '700', textAlign: 'center' },
  sub: { color: 'rgba(255,255,255,0.8)', fontSize: 15 },
  sunBox: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.1)' },
  sunText: { color: '#FFFFFF', fontWeight: '600' },
  line: { paddingVertical: 12 },
  border: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line },
  icon: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', backgroundColor: C.royalSoft },
  value: { color: C.ink, fontSize: 15, fontWeight: '600' },
  until: { color: C.muted, fontSize: 13 },
});

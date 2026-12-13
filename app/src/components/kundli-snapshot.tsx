import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '@/components/text';

import { Insights } from '@/components/chart-insights';
import { DivisionalChart, KundliChart } from '@/components/kundli-chart';
import { KundliDetails } from '@/components/kundli-numerology';
import { Ionicons, Row } from '@/components/ui';
import { C } from '@/constants/theme';
import { api } from '@/lib/api';

interface Snapshot {
  time_known: boolean; notes: string[];
  lagna: { sign_name: string; degree: string; lord: string };
  moon: { sign_name: string; nakshatra: string; pada: number };
  d1: DivisionalChart; d9: DivisionalChart; insights: Insights; kundli: KundliDetails;
  vargas?: Record<string, DivisionalChart & { name: string; use: string }>;
  dasha: {
    current: { lord: string; end: string; antardashas: { lord: string; current?: boolean; end: string }[] } | null;
    running?: { level: string; lord: string; end: string }[];
  };
}

const SIGNS = ['Mesha', 'Vrishabha', 'Mithuna', 'Karka', 'Simha', 'Kanya', 'Tula', 'Vrishchika', 'Dhanu', 'Makara', 'Kumbha', 'Meena'];
// Divisional charts the astrologer can switch to next to D-1; D-9 first, as it is read most.
const VARGAS = ['D9', 'D2', 'D3', 'D4', 'D7', 'D10', 'D12', 'D16', 'D20', 'D24', 'D27', 'D30', 'D40', 'D45', 'D60'];

// One fetch per consultation, shared by the request card, the request screen and the chat or call.
const cache = new Map<number, Snapshot>();

/**
 * The customer's Kundli at a glance, for the astrologer while a request waits and during the session:
 * key facts always, the D-1 and D-9 charts side by side (foldable), and a link to the full birth chart.
 */
export function KundliSnapshot({ consultationId, chartsOpen = true, dark }: { consultationId: number; chartsOpen?: boolean; dark?: boolean }) {
  const [data, setData] = useState<Snapshot | null>(() => cache.get(consultationId) || null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(chartsOpen);
  const [varga, setVarga] = useState('D9');

  useEffect(() => {
    if (cache.has(consultationId)) return;
    api<Snapshot>(`/consultations/${consultationId}/chart`)
      .then((d) => { cache.set(consultationId, d); setData(d); })
      .catch((e) => setError(e.message));
  }, [consultationId]);

  if (error) return null; // birth details above are still shown; the full chart button explains any problem
  if (!data) return <View style={styles.loading}><ActivityIndicator color={C.gold} /><Text style={styles.loadingText}>Loading Kundli…</Text></View>;

  const k = data.kundli;
  const antar = data.dasha.current?.antardashas.find((a) => a.current);
  const running = data.dasha.running || [];
  const shortEnd = (iso: string) => new Date(iso + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  const yogas = data.insights.findings.filter((f) => f.group === 'Yogas').length;
  const doshas = data.insights.findings.filter((f) => f.group === 'Doshas');
  const manglik = doshas.find((f) => f.title.startsWith('Manglik'));

  const facts: [string, string, string?][] = [
    ['Lagna', data.lagna.sign_name, `lord ${data.lagna.lord}`],
    ['Moon', data.moon.sign_name, `${data.moon.nakshatra} ${data.moon.pada}`],
    ['Dasha', data.dasha.current ? `${data.dasha.current.lord}${antar ? ' – ' + antar.lord : ''}` : '—', antar ? 'running now' : undefined],
    ['Gana · Nadi', `${k.gana} · ${k.nadi}`, `Yoni ${k.yoni}`],
    ['Pratyantar · Sookshma', running[2] ? `${running[2].lord}${running[3] ? ' · ' + running[3].lord : ''}` : '—', running[3] ? `until ${shortEnd(running[3].end)}` : undefined],
    ['Tithi', k.tithi, `${k.paksha} · ${k.vara.split(' ')[0]}`],
  ];

  // Older servers send only D-1 and D-9: the picker then shows just D-9.
  const codes = VARGAS.filter((c) => c === 'D9' || data.vargas?.[c]);
  const code = codes.includes(varga) ? varga : 'D9';
  const picked = code === 'D9' ? undefined : data.vargas?.[code];
  const chart: DivisionalChart = picked || data.d9;
  const name = picked ? picked.name : 'Navamsha';
  const use = picked ? picked.use : 'marriage, dharma and inner strength';

  return (
    <View style={styles.wrap}>
      <Row gap={6} style={{ flexWrap: 'wrap', rowGap: 6 }}>
        <View style={styles.kicker}><Ionicons name="planet" size={12} color={C.gold} /><Text style={styles.kickerText}>KUNDLI</Text></View>
        {yogas > 0 && <View style={[styles.badge, styles.good]}><Text style={[styles.badgeText, { color: '#1F8A4C' }]}>{yogas} {yogas === 1 ? 'yoga' : 'yogas'}</Text></View>}
        {manglik
          ? <View style={[styles.badge, styles.bad]}><Text style={[styles.badgeText, { color: '#C2362B' }]}>Manglik{manglik.tag ? ' (softened)' : ''}</Text></View>
          : doshas.length > 0 && <View style={[styles.badge, styles.bad]}><Text style={[styles.badgeText, { color: '#C2362B' }]}>{doshas.length} {doshas.length === 1 ? 'dosha' : 'doshas'}</Text></View>}
        {!data.time_known && <View style={[styles.badge, styles.warn]}><Text style={[styles.badgeText, { color: C.orange }]}>No birth time</Text></View>}
      </Row>

      <View style={styles.grid}>
        {facts.map(([label, value, sub]) => (
          <View key={label} style={styles.cell}>
            <Text style={styles.label}>{label.toUpperCase()}</Text>
            <Text style={styles.value} numberOfLines={2}>{value}</Text>
            {sub ? <Text style={styles.sub} numberOfLines={1}>{sub}</Text> : null}
          </View>
        ))}
      </View>

      <Pressable onPress={() => setOpen((o) => !o)} accessibilityRole="button" accessibilityState={{ expanded: open }} style={styles.toggle}>
        <Ionicons name="grid-outline" size={15} color={C.gold} />
        <Text style={styles.toggleText} numberOfLines={1}>D-1 Rasi · {code.replace('D', 'D-')} {name}</Text>
        <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={15} color={C.muted} />
      </Pressable>
      {open && (
        <>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={styles.chips}>
            {codes.map((c) => (
              <Pressable key={c} onPress={() => setVarga(c)} accessibilityRole="button" accessibilityState={{ selected: c === code }}
                accessibilityLabel={`${c.replace('D', 'D-')} ${c === 'D9' ? 'Navamsha' : data.vargas?.[c]?.name || ''}`}
                style={({ pressed }) => [styles.chip, c === code && styles.chipOn, pressed && { opacity: 0.7 }]}>
                <Text style={[styles.chipText, c === code && { color: C.white }]}>{c.replace('D', 'D-')}</Text>
              </Pressable>
            ))}
          </ScrollView>
          <View style={styles.charts}>
            <View style={styles.chartCol}>
              <Text style={styles.chartTitle}>D-1 · {data.lagna.sign_name}</Text>
              <KundliChart chart={data.d1} style="north" title="Rasi" />
            </View>
            <View style={styles.chartCol}>
              <Text style={styles.chartTitle} numberOfLines={1}>{code.replace('D', 'D-')} · {SIGNS[chart.ascendant]}</Text>
              <KundliChart chart={chart} style="north" title={name} />
            </View>
          </View>
          <Text style={styles.use} numberOfLines={2}>{code.replace('D', 'D-')} {name}: {use}</Text>
        </>
      )}

      <Pressable onPress={() => router.push(`/chart/${consultationId}`)} accessibilityRole="button"
        style={({ pressed }) => [styles.full, dark && { backgroundColor: C.gold }, pressed && { opacity: 0.8 }]}>
        <Text style={[styles.fullText, dark && { color: C.white }]}>Full birth chart, all charts & dasha</Text>
        <Ionicons name="arrow-forward" size={15} color={dark ? C.white : C.gold} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 10 },
  loading: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6 },
  loadingText: { fontSize: 13, color: C.muted },
  kicker: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: C.goldSoft, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 3 },
  kickerText: { fontSize: 10, fontWeight: '700', color: C.gold, letterSpacing: 0.8 },
  badge: { borderRadius: 999, paddingHorizontal: 8, paddingVertical: 3, borderWidth: 1 },
  good: { backgroundColor: '#E7F5EC', borderColor: 'rgba(31,138,76,0.25)' },
  bad: { backgroundColor: '#FCEBEA', borderColor: 'rgba(194,54,43,0.25)' },
  warn: { backgroundColor: 'rgba(194,106,0,0.08)', borderColor: 'rgba(194,106,0,0.25)' },
  badgeText: { fontSize: 11, fontWeight: '700' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', backgroundColor: '#FBF8F3', borderRadius: 12, borderWidth: 1, borderColor: C.edge, paddingVertical: 4 },
  cell: { width: '33.33%', paddingHorizontal: 10, paddingVertical: 6 },
  label: { fontSize: 9, fontWeight: '700', color: C.muted, letterSpacing: 0.6 },
  value: { fontSize: 13, fontWeight: '700', color: C.ink, marginTop: 1 },
  sub: { fontSize: 11, color: C.muted },
  toggle: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 2 },
  toggleText: { flex: 1, fontSize: 13, fontWeight: '600', color: C.ink },
  charts: { flexDirection: 'row', gap: 8 },
  chartCol: { flex: 1, minWidth: 0, gap: 4, alignItems: 'center' },
  chartTitle: { fontSize: 11, fontWeight: '700', color: C.muted },
  chips: { gap: 6, paddingVertical: 2 },
  chip: { borderWidth: 1, borderColor: C.edge, backgroundColor: C.white, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6 },
  chipOn: { backgroundColor: C.maroon, borderColor: C.maroon },
  chipText: { fontSize: 12, fontWeight: '700', color: C.ink },
  use: { fontSize: 12, color: C.muted, textAlign: 'center' },
  full: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderRadius: 12, borderWidth: 1, borderColor: C.goldLine, backgroundColor: C.goldSoft, paddingVertical: 10 },
  fullText: { fontSize: 13, fontWeight: '700', color: C.gold },
});

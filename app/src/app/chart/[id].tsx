import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Share, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from '@/components/text';

import { ChartInsights, Insights, MONO, VargaGrid } from '@/components/chart-insights';
import { ChartKey } from '@/components/chart-key';
import { KundliCard, KundliDetails, Numerology, NumerologyCard } from '@/components/kundli-numerology';
import { ChartStyle, DivisionalChart, KundliChart } from '@/components/kundli-chart';
import { Columns, Empty, Ionicons, notify, Row, Screen, Segmented } from '@/components/ui';
import { C, MaxWidth, radius } from '@/constants/theme';
import { api } from '@/lib/api';
import { readPref, writePref } from '@/lib/prefs';

interface Point {
  name: string; abbr: string; sign_name: string; degree: string; house: number; retro: boolean; tropical: number;
  nakshatra: string; pada: number; nakshatra_lord: string; navamsa: number; dignity: string | null;
}
interface Period { lord: string; start: string; end: string; current?: boolean; years?: number }
interface ChartData {
  name: string; gender: string | null; time_known: boolean; place_found: boolean; notes: string[];
  input: { date: string; time: string | null; place: string | null; matched_place: string | null; latitude: number; longitude: number; timezone: string; utc_offset: string };
  settings: { ayanamsa: string; ayanamsa_value: string; nodes: string; houses: string };
  lagna: { sign_name: string; degree: string; lord: string };
  moon: { sign_name: string; nakshatra: string; pada: number };
  points: Point[]; d1: DivisionalChart; d9: DivisionalChart; insights: Insights; kundli: KundliDetails; numerology: Numerology;
  vargas?: Record<string, DivisionalChart & { name: string; use: string }>;
  dasha: {
    balance_lord: string; balance_years: number; mahadashas: Period[];
    current: (Period & { antardashas: Period[]; pratyantardashas?: Period[]; sookshmadashas?: Period[] }) | null;
    running?: { level: string; lord: string; start: string; end: string }[];
  };
}

const SIGNS = ['Mesha', 'Vrishabha', 'Mithuna', 'Karka', 'Simha', 'Kanya', 'Tula', 'Vrishchika', 'Dhanu', 'Makara', 'Kumbha', 'Meena'];
const EN: Record<string, string> = { Mesha: 'Aries', Vrishabha: 'Taurus', Mithuna: 'Gemini', Karka: 'Cancer', Simha: 'Leo', Kanya: 'Virgo', Tula: 'Libra',
  Vrishchika: 'Scorpio', Dhanu: 'Sagittarius', Makara: 'Capricorn', Kumbha: 'Aquarius', Meena: 'Pisces' };
const ABBR: Record<string, string> = { Sun: 'Su', Moon: 'Mo', Mars: 'Ma', Mercury: 'Me', Jupiter: 'Ju', Venus: 'Ve', Saturn: 'Sa', Rahu: 'Ra', Ketu: 'Ke' };
const STYLE_PREF = 'ap24_chart_style';
// D-1 has its own card; the picker offers every other Shodashvarga chart.
const VARGA_ORDER = ['D9', 'D2', 'D3', 'D4', 'D7', 'D10', 'D12', 'D16', 'D20', 'D24', 'D27', 'D30', 'D40', 'D45', 'D60'];
const RED = C.maroon;
const fmt = (iso: string) => new Date(iso + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const pad = (deg: string) => deg.replace(/^(\d)°/, '0$1°');
const hhmm = (t: string) => new Date('2000-01-01T' + t + ':00').toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
const coord = (v: number, pos: string, neg: string) => `${Math.abs(v).toFixed(2)}° ${v >= 0 ? pos : neg}`;

export default function CustomerChart() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const insets = useSafeAreaInsets();
  const [data, setData] = useState<ChartData | null>(null);
  const [error, setError] = useState('');
  const [style, setStyle] = useState<ChartStyle>('north');
  const [varga, setVarga] = useState('D9');
  const [showSub, setShowSub] = useState(false);
  const [showNum, setShowNum] = useState(false);

  useEffect(() => { readPref(STYLE_PREF).then((v) => { if (v === 'south' || v === 'north' || v === 'wheel') setStyle(v); }); }, []);
  useEffect(() => { api<ChartData>(`/consultations/${id}/chart`).then(setData).catch((e) => setError(e.message)); }, [id]);
  const pick = (v: ChartStyle) => { setStyle(v); void writePref(STYLE_PREF, v); };

  const share = async () => {
    if (!data) return;
    const ant = data.dasha.current?.antardashas.find((a) => a.current);
    const text = [
      `${data.name} — birth chart`,
      `${fmt(data.input.date)}${data.input.time ? ', ' + hhmm(data.input.time) : ''}${data.input.place ? ', ' + data.input.place : ''}`,
      `Lagna ${data.lagna.sign_name} ${data.lagna.degree} · Moon ${data.moon.sign_name}, ${data.moon.nakshatra} ${data.moon.pada}`,
      data.dasha.current ? `Dasha ${data.dasha.current.lord}${ant ? ' – ' + ant.lord : ''}` : '',
      ...data.points.slice(1).map((p) => `${p.name}: ${p.sign_name} ${p.degree}${p.retro && !['Rahu', 'Ketu'].includes(p.name) ? ' (R)' : ''} · ${p.nakshatra} ${p.pada}`),
      `${data.settings.ayanamsa} ayanamsa ${data.settings.ayanamsa_value}`,
    ].filter(Boolean).join('\n');
    try { await Share.share({ message: text, title: `${data.name} — birth chart` }); }
    catch { notify('Could not share', 'Sharing is not available on this device.'); }
  };
  const settings = () => data && notify('Chart settings',
    `${data.settings.ayanamsa} ayanamsa (${data.settings.ayanamsa_value}), ${data.settings.nodes.toLowerCase()} Rahu and Ketu, ${data.settings.houses.toLowerCase()} houses. These match Jagannatha Hora's defaults.`);

  const header = (
    <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
      <View style={styles.headerInner}>
        <Pressable onPress={() => (router.canGoBack() ? router.back() : router.replace('/astro'))} hitSlop={8} style={styles.back} accessibilityLabel="Back">
          <Ionicons name="chevron-back" size={20} color={C.ink} />
          <Text style={styles.backText}>Back</Text>
        </Pressable>
        <Text style={styles.headerTitle}>Birth Chart</Text>
        <Row gap={6} style={{ flex: 1, justifyContent: 'flex-end' }}>
          <Pressable onPress={share} disabled={!data} hitSlop={6} style={styles.iconBtn} accessibilityLabel="Share chart summary">
            <Ionicons name="share-outline" size={19} color={C.ink} />
          </Pressable>
          <Pressable onPress={settings} disabled={!data} hitSlop={6} style={styles.iconBtn} accessibilityLabel="Chart settings">
            <Ionicons name="settings-outline" size={19} color={C.ink} />
          </Pressable>
        </Row>
      </View>
    </View>
  );

  if (error || !data) {
    return (
      <View style={{ flex: 1, backgroundColor: C.bg }}>
        {header}
        <Screen tabs={false} edges={[]}>
          {error ? <Empty icon="planet-outline" title="Chart not available" text={error} /> : <ActivityIndicator color={C.gold} style={{ marginTop: 40 }} />}
        </Screen>
      </View>
    );
  }

  const { input, dasha } = data;
  const antar = dasha.current?.antardashas.find((a) => a.current);
  const lagnaPt = data.points[0];
  const picked = varga === 'D9' ? undefined : data.vargas?.[varga];
  const vargaChart: DivisionalChart = picked || data.d9;
  const vargaName = picked ? picked.name : 'Navamsha';
  const vargaUse = picked ? picked.use : 'Marriage, dharma';
  const vargaTitle = `${(picked ? varga : 'D9').replace('D', 'D-')} ${vargaName}`;
  const wheel = { points: data.points.slice(1).map((p) => ({ abbr: ABBR[p.name] || p.abbr, tropical: p.tropical, retro: p.retro })), asc: lagnaPt.tropical };

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      {header}
      <Screen tabs={false} edges={[]}>
        {/* Who and when */}
        <View style={styles.card}>
          <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <View style={{ flex: 1, gap: 8 }}>
              <View style={styles.kicker}><View style={styles.kickerDot} /><Text style={styles.kickerText}>VEDIC HOROSCOPE</Text></View>
              <Text display style={styles.name}>{data.name}</Text>
            </View>
            <View style={styles.sun}><Ionicons name="sunny" size={22} color={C.gold} /></View>
          </Row>
          <View style={{ gap: 6 }}>
            <Row gap={8}>
              <Ionicons name="calendar-outline" size={15} color={C.gold} />
              <Text style={styles.metaLine}>{fmt(input.date)} · {input.time ? hhmm(input.time) : 'Time not given'}</Text>
            </Row>
            <Row gap={8} style={{ alignItems: 'flex-start' }}>
              <Ionicons name="location-outline" size={15} color={C.gold} style={{ marginTop: 1 }} />
              <Text style={[styles.metaLine, { flex: 1 }]}>
                {input.place || 'Place not given'}{' '}
                <Text style={styles.metaFaint}>({coord(input.latitude, 'N', 'S')}, {coord(input.longitude, 'E', 'W')} · UTC{input.utc_offset})</Text>
              </Text>
            </Row>
          </View>
          <View style={styles.rule} />
          <View style={styles.facts}>
            <Fact label="LAGNA" value={`${data.lagna.sign_name} (${EN[data.lagna.sign_name] || ''})`} sub={`${pad(data.lagna.degree)} · ${data.lagna.lord}`} />
            <Fact label="MOON RASI" value={`${data.moon.sign_name} (${EN[data.moon.sign_name] || ''})`} sub={`${data.moon.nakshatra} ${data.moon.pada}`} />
            <Fact label="CURRENT DASHA" value={dasha.current ? `${dasha.current.lord} (${ABBR[dasha.current.lord] || ''})` : '—'} sub={antar ? `${antar.lord} bhukti` : ''} hot />
          </View>
          {dasha.running && dasha.running.length > 1 && (
            <Row gap={6} style={styles.chainRow}>
              <Ionicons name="time-outline" size={14} color={C.orange} />
              <Text style={styles.chainText} numberOfLines={2}>
                {dasha.running.map((r) => `${r.lord} ${r.level === 'Mahadasha' ? 'MD' : r.level === 'Antardasha' ? 'AD' : r.level === 'Pratyantar' ? 'PD' : 'SD'}`).join('  ›  ')}
              </Text>
            </Row>
          )}
          {data.notes.map((n) => (
            <Row key={n} gap={8} style={styles.note}>
              <Ionicons name="alert-circle-outline" size={16} color={C.orange} />
              <Text style={styles.noteText}>{n}</Text>
            </Row>
          ))}
        </View>

        <Segmented value={style} onChange={pick} options={[['north', 'North Indian'], ['south', 'South Indian'], ['wheel', 'Western Wheel']]} />

        <Columns>
          <View style={styles.card}>
            <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap', rowGap: 6 }}>
              <Row gap={8}>
                <Text display style={styles.cardTitle}>{style === 'wheel' ? 'Western Wheel' : 'D-1 Rasi Chart'}</Text>
                <View style={styles.chip}><Text style={styles.chipText}>{style === 'wheel' ? 'Tropical' : 'Lagna Chart'}</Text></View>
              </Row>
              <Text style={styles.lagnaRed}>{data.lagna.sign_name} Lagna</Text>
            </Row>
            <View style={styles.chartWell}><KundliChart chart={data.d1} style={style} title="Rasi" wheel={wheel} /></View>
            <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap', rowGap: 4 }}>
              <Text style={styles.caption}>Ascendant: {pad(data.lagna.degree)} {lagnaPt.nakshatra} ({lagnaPt.nakshatra_lord})</Text>
              <Text style={styles.captionMono}>{style === 'wheel' ? 'Tropical zodiac' : 'D-1 Main Rasi'}</Text>
            </Row>
            <ChartKey chart={data.d1} kind="d1" style={style} />
          </View>
          <View style={styles.card}>
            <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap', rowGap: 6 }}>
              <Row gap={8}>
                <Text display style={styles.cardTitle}>{vargaTitle}</Text>
                <View style={[styles.chip, styles.chipGold]}><Text style={[styles.chipText, { color: C.gold }]}>{vargaChart === data.d9 ? 'Dharma Chart' : vargaUse}</Text></View>
              </Row>
              <Text style={styles.lagnaMuted}>{SIGNS[vargaChart.ascendant]} Lagna</Text>
            </Row>
            {/* Every divisional chart is one tap away; D-9 is shown first. */}
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 6 }}>
              {VARGA_ORDER.filter((c) => c === 'D9' || data.vargas?.[c]).map((code) => (
                <Pressable key={code} onPress={() => setVarga(code)} style={[styles.vchip, varga === code && styles.vchipOn]} accessibilityRole="button" accessibilityState={{ selected: varga === code }}>
                  <Text style={[styles.vchipText, varga === code && { color: C.white }]}>{code.replace('D', 'D-')}</Text>
                </Pressable>
              ))}
            </ScrollView>
            <View style={styles.chartWell}><KundliChart chart={vargaChart} style={style === 'wheel' ? 'north' : style} title={vargaName} /></View>
            <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap', rowGap: 4 }}>
              <Text style={styles.caption}>{vargaName} Lagna: {SIGNS[vargaChart.ascendant]} ({EN[SIGNS[vargaChart.ascendant]]})</Text>
              <Text style={styles.captionFaint}>{vargaChart === data.d9 ? 'Marriage & Inner Self' : vargaUse}</Text>
            </Row>
            {varga === 'D9' && <ChartKey chart={data.d9} kind="d9" style={style === 'wheel' ? 'north' : style} />}
          </View>
        </Columns>

        {/* Planet table */}
        <View style={styles.card}>
          <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <View style={{ gap: 4, flex: 1 }}>
              <Text display style={styles.cardTitle}>Planetary Positions</Text>
              <Text style={styles.sub}>Grahas, Rasi, degrees, Nakshatra & D-9</Text>
            </View>
            <View style={styles.monoBadge}><Text style={styles.monoBadgeText}>{data.points.length} Grahas</Text></View>
          </Row>
          <View>
            <View style={[styles.tr, { borderTopWidth: 0 }]}>
              {['GRAHA', 'RASI', 'NAKSHATRA', 'H', 'D-9'].map((h, i) => (
                <Text key={h} style={[styles.th, [styles.c1, styles.c2, styles.c3, styles.c4, styles.c5][i]]}>{h}</Text>
              ))}
            </View>
            {data.points.map((p) => {
              const good = p.dignity === 'Exalted' || p.dignity === 'Own sign';
              const bad = p.dignity === 'Debilitated';
              const retro = p.retro && p.name !== 'Rahu' && p.name !== 'Ketu';
              return (
                <View key={p.name} style={[styles.tr, good && { backgroundColor: 'rgba(31,138,76,0.05)' }, bad && { backgroundColor: 'rgba(194,54,43,0.05)' }]}>
                  <View style={[styles.c1, { gap: 3 }]}>
                    <Text style={[styles.graha, p.name === 'Lagna' && { color: RED }]}>{p.name}</Text>
                    <Row gap={4}>
                      {retro ? <View style={styles.rBadge}><Text style={styles.rText}>R</Text></View> : null}
                      {p.dignity ? (
                        <View style={[styles.dig, good ? styles.digGood : styles.digBad]}>
                          <Text style={[styles.digText, { color: good ? '#1F8A4C' : '#C2362B' }]}>{p.dignity === 'Own sign' ? 'Own' : p.dignity === 'Debilitated' ? 'Debil.' : 'Exalted'}</Text>
                        </View>
                      ) : null}
                    </Row>
                  </View>
                  <View style={styles.c2}>
                    <Text style={styles.cell}>{p.sign_name}</Text>
                    <Text style={styles.deg}>{pad(p.degree)}</Text>
                  </View>
                  <View style={styles.c3}>
                    <Text style={styles.cell} numberOfLines={1}>{p.nakshatra} {p.pada}</Text>
                    <Text style={styles.lord}>{p.nakshatra_lord}</Text>
                  </View>
                  <Text style={[styles.c4, styles.house]}>{p.house}</Text>
                  <Text style={[styles.c5, styles.cell]}>{SIGNS[p.navamsa]}</Text>
                </View>
              );
            })}
          </View>
        </View>

        {/* The running dasha, four levels deep: what the astrologer reads first for timing. */}
        {dasha.running && dasha.running.length > 0 && (
          <View style={styles.card}>
            <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={styles.periodKicker}>RUNNING NOW</Text>
                <Text display style={styles.cardTitle}>Dasha Periods</Text>
              </View>
              <View style={styles.monoBadge}><Text style={styles.monoBadgeText}>{dasha.running.map((r) => ABBR[r.lord]).join(' › ')}</Text></View>
            </Row>
            <View style={{ gap: 8 }}>
              {dasha.running.map((r, i) => (
                <View key={r.level} style={[styles.levelRow, { marginLeft: i * 10 }]}>
                  <View style={[styles.levelDot, { opacity: 1 - i * 0.18 }]} />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={styles.levelName}>{r.level}</Text>
                    <Text style={styles.levelLord}>{r.lord}</Text>
                  </View>
                  <Text style={styles.ddate}>{fmt(r.start)} – {fmt(r.end)}</Text>
                </View>
              ))}
            </View>
            {dasha.current?.pratyantardashas && (
              <Pressable onPress={() => setShowSub((v) => !v)} style={styles.subToggle} accessibilityRole="button" accessibilityState={{ expanded: showSub }}>
                <Text style={styles.subToggleText}>{showSub ? 'Hide' : 'Show'} all Pratyantar and Sookshma periods</Text>
                <Ionicons name={showSub ? 'chevron-up' : 'chevron-down'} size={15} color={C.gold} />
              </Pressable>
            )}
            {showSub && (
              <>
                <SubList title={`Pratyantar in ${dasha.running[1]?.lord} antardasha`} parent={dasha.running[1]?.lord} rows={dasha.current?.pratyantardashas || []} />
                {dasha.current?.sookshmadashas && <SubList title={`Sookshma in ${dasha.running[2]?.lord} pratyantar`} parent={dasha.running[2]?.lord} rows={dasha.current.sookshmadashas} />}
              </>
            )}
          </View>
        )}

        <Columns>
          {dasha.current && (
            <View style={styles.card}>
              <View style={{ gap: 6 }}>
                <Text style={styles.periodKicker}>{dasha.current.years} YEAR PERIOD</Text>
                <Text display style={styles.cardTitle}>{dasha.current.lord} Mahadasha</Text>
                <View style={[styles.monoBadge, { alignSelf: 'flex-start' }]}><Text style={styles.monoBadgeText}>{fmt(dasha.current.start)} – {fmt(dasha.current.end)}</Text></View>
              </View>
              <View>
                {dasha.current.antardashas.map((a, i) => (
                  <View key={a.lord + a.start} style={[styles.drow, i > 0 && !a.current && !dasha.current!.antardashas[i - 1].current && styles.dborder, a.current && styles.dnow]}>
                    <Row gap={8} style={{ flex: 1 }}>
                      {a.current && <View style={[styles.kickerDot, { backgroundColor: C.orange }]} />}
                      <Text style={[styles.dname, a.current && { color: C.ink, fontWeight: '700' }]}>{dasha.current!.lord} – {a.lord}</Text>
                      {a.current && <View style={styles.nowPill}><Text style={styles.nowText}>NOW</Text></View>}
                    </Row>
                    <Text style={[styles.ddate, a.current && { color: C.orange }]}>{fmt(a.start)} – {fmt(a.end)}</Text>
                  </View>
                ))}
              </View>
            </View>
          )}
          <View style={styles.card}>
            <View style={{ gap: 4 }}>
              <Text display style={styles.cardTitle}>Vimshottari Mahadashas</Text>
              <Text style={styles.sub}>Balance at birth: {dasha.balance_lord} {dasha.balance_years} yrs</Text>
            </View>
            <View style={{ gap: 8 }}>
              {dasha.mahadashas.map((m) => {
                const now = dasha.current?.start === m.start;
                return (
                  <View key={m.start} style={[styles.mrow, now && styles.mnow, now && { flexDirection: 'column', alignItems: 'flex-start', gap: 4 }]}>
                    <Row gap={6} style={now ? undefined : { flex: 1, minWidth: 0, marginRight: 8 }}>
                      {now && <View style={[styles.kickerDot, { backgroundColor: C.orange }]} />}
                      <Text numberOfLines={1} style={[styles.dname, { flexShrink: 1 }, now && { color: C.ink, fontWeight: '700' }]}>{m.lord} ({m.years}y)</Text>
                      {now && <View style={styles.currentPill}><Text style={styles.currentText}>NOW</Text></View>}
                    </Row>
                    <Text style={[styles.ddate, now && { color: C.orange }]}>{fmt(m.start)} – {fmt(m.end)}</Text>
                  </View>
                );
              })}
            </View>
          </View>
        </Columns>

        <KundliCard k={data.kundli} />

        <ChartInsights data={data.insights} />

        <VargaGrid table={data.insights.vargas} />

        {/* Numerology is optional: kept out of the default Kundli view, opened on request. */}
        <Pressable onPress={() => setShowNum((v) => !v)} style={styles.optional} accessibilityRole="button" accessibilityState={{ expanded: showNum }}>
          <Ionicons name="keypad-outline" size={18} color={C.gold} />
          <View style={{ flex: 1 }}>
            <Text style={styles.optionalTitle}>Numerology</Text>
            <Text style={styles.sub}>Optional · Moolank, Bhagyank, name number, Lo Shu grid</Text>
          </View>
          <Ionicons name={showNum ? 'chevron-up' : 'chevron-down'} size={18} color={C.muted} />
        </Pressable>
        {showNum && <NumerologyCard n={data.numerology} />}

        <View style={{ alignItems: 'center', gap: 8, paddingBottom: 8 }}>
          <View style={styles.footPill}>
            <Ionicons name="information-circle-outline" size={14} color={C.muted} />
            <Text style={styles.footMono}>{data.settings.ayanamsa} ayanamsa {data.settings.ayanamsa_value}</Text>
          </View>
          <Text style={styles.footText}>{data.settings.nodes} nodes · {data.settings.houses} houses · Defaults aligned with classical Jagannatha Hora calculations.</Text>
        </View>
      </Screen>
    </View>
  );
}

/** All nine sub-periods of the running period, with the live one marked. */
function SubList({ title, parent, rows }: { title: string; parent?: string; rows: Period[] }) {
  return (
    <View style={{ gap: 4 }}>
      <Text style={styles.subTitle}>{title}</Text>
      {rows.map((r, i) => (
        <View key={r.lord + r.start} style={[styles.drow, i > 0 && styles.dborder, r.current && styles.dnow]}>
          <Row gap={8} style={{ flex: 1 }}>
            {r.current && <View style={[styles.kickerDot, { backgroundColor: C.orange }]} />}
            <Text style={[styles.dname, r.current && { color: C.ink, fontWeight: '700' }]}>{parent} – {r.lord}</Text>
            {r.current && <View style={styles.nowPill}><Text style={styles.nowText}>NOW</Text></View>}
          </Row>
          <Text style={[styles.ddate, r.current && { color: C.orange }]}>{fmt(r.start)} – {fmt(r.end)}</Text>
        </View>
      ))}
    </View>
  );
}

function Fact({ label, value, sub, hot }: { label: string; value: string; sub: string; hot?: boolean }) {
  return (
    <View style={[styles.fact, hot && styles.factHot]}>
      <Text style={[styles.factLabel, hot && { color: RED }]}>{label}</Text>
      <Text style={[styles.factValue, hot && { color: RED }]} numberOfLines={2}>{value}</Text>
      {sub ? <Text style={styles.factSub} numberOfLines={1}>{sub}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  header: { backgroundColor: C.bgTop, borderBottomWidth: 1, borderBottomColor: C.edge, paddingBottom: 10 },
  headerInner: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, width: '100%', maxWidth: MaxWidth + 40, alignSelf: 'center' },
  back: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 2 },
  backText: { fontSize: 15, fontWeight: '500', color: C.ink },
  headerTitle: { fontSize: 17, fontWeight: '700', color: C.ink },
  iconBtn: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  card: { backgroundColor: C.white, borderRadius: radius.lg, borderWidth: 1, borderColor: C.edge, padding: 18, gap: 14 },
  kicker: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', backgroundColor: C.goldSoft, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  kickerDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: C.gold },
  kickerText: { fontSize: 10, fontWeight: '700', color: C.gold, letterSpacing: 1 },
  name: { fontSize: 32, fontWeight: '700', color: C.ink, letterSpacing: -0.5 },
  sun: { width: 46, height: 46, borderRadius: 23, backgroundColor: C.goldSoft, alignItems: 'center', justifyContent: 'center' },
  metaLine: { fontSize: 13, color: C.ink },
  metaFaint: { color: C.faint },
  rule: { height: 1, backgroundColor: C.line },
  facts: { flexDirection: 'row', gap: 8 },
  fact: { flex: 1, minWidth: 0, backgroundColor: '#FBF8F3', borderRadius: 12, borderWidth: 1, borderColor: C.edge, padding: 10, gap: 3 },
  factHot: { backgroundColor: 'rgba(146,10,17,0.04)', borderColor: 'rgba(146,10,17,0.25)' },
  factLabel: { fontSize: 9, fontWeight: '700', color: C.muted, letterSpacing: 0.8 },
  factValue: { fontSize: 14, fontWeight: '700', color: C.ink },
  factSub: { fontFamily: MONO, fontSize: 10, color: C.muted },
  note: { backgroundColor: 'rgba(194,106,0,0.08)', padding: 10, borderRadius: 10, alignItems: 'flex-start' },
  noteText: { flex: 1, fontSize: 12, color: C.orange, lineHeight: 17 },
  cardTitle: { fontSize: 20, fontWeight: '700', color: C.ink, letterSpacing: -0.3 },
  sub: { fontSize: 13, color: C.muted },
  chip: { borderWidth: 1, borderColor: C.edge, backgroundColor: C.bg, borderRadius: 999, paddingHorizontal: 9, paddingVertical: 3 },
  chipGold: { backgroundColor: C.goldSoft, borderColor: C.goldLine },
  chipText: { fontSize: 11, fontWeight: '600', color: C.muted },
  lagnaRed: { fontSize: 13, fontWeight: '600', color: RED },
  lagnaMuted: { fontSize: 13, fontWeight: '600', color: C.muted },
  chartWell: { backgroundColor: '#F6F0E6', borderRadius: 14, padding: 10, borderWidth: 1, borderColor: C.edge },
  caption: { fontSize: 12, color: C.muted, fontStyle: 'italic' },
  captionMono: { fontFamily: MONO, fontSize: 11, color: C.gold, fontWeight: '700' },
  captionFaint: { fontSize: 12, color: C.faint },
  monoBadge: { backgroundColor: C.fill, borderRadius: 8, paddingHorizontal: 9, paddingVertical: 5, flexShrink: 1 },
  monoBadgeText: { fontFamily: MONO, fontSize: 11, color: C.muted },
  tr: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, paddingHorizontal: 4, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line, gap: 6 },
  th: { fontSize: 10, fontWeight: '700', color: C.faint, letterSpacing: 0.6 },
  c1: { flex: 1.25 }, c2: { flex: 1.15 }, c3: { flex: 1.5 }, c4: { width: 22, textAlign: 'center' }, c5: { flex: 1.15 },
  graha: { fontSize: 13, fontWeight: '700', color: C.ink },
  rBadge: { width: 15, height: 15, borderRadius: 4, backgroundColor: '#FFE7A3', alignItems: 'center', justifyContent: 'center' },
  rText: { fontSize: 9, fontWeight: '800', color: '#8A5A00' },
  dig: { borderRadius: 5, paddingHorizontal: 5, paddingVertical: 1 },
  digGood: { backgroundColor: '#E7F5EC' },
  digBad: { backgroundColor: '#FCEBEA' },
  digText: { fontSize: 10, fontWeight: '700' },
  cell: { fontSize: 12, color: C.ink, fontWeight: '500' },
  deg: { fontFamily: MONO, fontSize: 10, color: C.muted },
  lord: { fontSize: 11, color: C.faint },
  house: { fontSize: 14, fontWeight: '700', color: C.ink, fontVariant: ['tabular-nums'] },
  periodKicker: { fontSize: 10, fontWeight: '700', color: RED, letterSpacing: 1.2 },
  drow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 11, paddingHorizontal: 4 },
  dborder: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line },
  dnow: { backgroundColor: '#FFF6E2', borderRadius: 12, paddingHorizontal: 12, marginVertical: 4 },
  dname: { fontSize: 13, color: C.muted, flexShrink: 1 },
  ddate: { fontFamily: MONO, fontSize: 11, color: C.muted },
  nowPill: { backgroundColor: C.gold, borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2 },
  nowText: { fontSize: 9, fontWeight: '800', color: C.white, letterSpacing: 0.6 },
  mrow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 11, paddingHorizontal: 12, borderRadius: 10, backgroundColor: '#FBF8F3' },
  mnow: { backgroundColor: '#FFF6E2', borderWidth: 1, borderColor: 'rgba(194,106,0,0.35)' },
  currentPill: { borderWidth: 1, borderColor: 'rgba(194,106,0,0.5)', borderRadius: 5, paddingHorizontal: 5, paddingVertical: 1 },
  currentText: { fontSize: 9, fontWeight: '700', color: C.orange, letterSpacing: 0.6 },
  chainRow: { backgroundColor: 'rgba(194,106,0,0.07)', borderRadius: 10, paddingVertical: 8, paddingHorizontal: 10 },
  chainText: { flex: 1, fontSize: 12, fontWeight: '700', color: C.ink },
  levelRow: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: '#FBF8F3', borderRadius: 10, borderWidth: 1, borderColor: C.edge, paddingVertical: 9, paddingHorizontal: 12 },
  levelDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: C.orange },
  levelName: { fontSize: 11, fontWeight: '700', color: C.muted, letterSpacing: 0.5 },
  levelLord: { fontSize: 15, fontWeight: '700', color: C.ink },
  subToggle: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 6 },
  subToggleText: { fontSize: 13, fontWeight: '600', color: C.gold },
  subTitle: { fontSize: 12, fontWeight: '700', color: C.muted, marginTop: 6 },
  vchip: { paddingHorizontal: 11, paddingVertical: 6, borderRadius: 999, borderWidth: 1, borderColor: C.edge, backgroundColor: C.white },
  vchipOn: { backgroundColor: C.royal, borderColor: C.royal },
  vchipText: { fontSize: 12, fontWeight: '700', color: C.ink },
  optional: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: C.white, borderRadius: radius.lg, borderWidth: 1, borderColor: C.edge, padding: 16 },
  optionalTitle: { fontSize: 16, fontWeight: '700', color: C.ink },
  footPill: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: C.fill, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6 },
  footMono: { fontFamily: MONO, fontSize: 11, color: C.muted },
  footText: { fontSize: 12, color: C.muted, textAlign: 'center', paddingHorizontal: 12 },
});

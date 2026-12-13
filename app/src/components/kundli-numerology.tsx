import { StyleSheet, View } from 'react-native';
import { Text } from '@/components/text';

import { MONO } from '@/components/chart-insights';
import { Ionicons, Row } from '@/components/ui';
import { C, radius } from '@/constants/theme';

export interface KundliDetails {
  varna: string; vashya: string; yoni: string; gana: string; nadi: string; rashi: string; rashi_en: string; rashi_lord: string;
  nakshatra: string; pada: number; nakshatra_lord: string; lagna: string; lagna_lord: string; element: string; sun_sign: string;
  western_sign: string; tithi: string; paksha: string; yoga: string; karana: string; vara: string; namakshar: string[]; namakshar_pada: string;
}
export interface Numerology {
  moolank: number; moolank_planet: string; moolank_title: string; bhagyank: number; bhagyank_planet: string; bhagyank_title: string;
  life_path: number; life_path_title: string; personal_year: number; year: number;
  lucky: { day: string; colour: string; gem: string; numbers: number[] };
  lo_shu: { counts: Record<string, number>; missing: number[]; repeated: number[] };
  name: { text: string; total: number; number: number; planet: string; with_moolank: string; advice: string } | null;
}

const GREEN = '#1F8A4C';

/** The Avakahada chakra and birth panchang, as astrologers read it before matching or naming. */
export function KundliCard({ k }: { k: KundliDetails }) {
  const cells: [string, string, string?][] = [
    ['Lagna', k.lagna, `lord ${k.lagna_lord}`], ['Rashi (Moon)', `${k.rashi} (${k.rashi_en})`, `lord ${k.rashi_lord}`],
    ['Nakshatra', `${k.nakshatra} ${k.pada}`, `lord ${k.nakshatra_lord}`], ['Sun sign', k.sun_sign, `Western ${k.western_sign}`],
    ['Varna', k.varna], ['Vashya', k.vashya], ['Yoni', k.yoni], ['Gana', k.gana], ['Nadi', k.nadi], ['Tatva', k.element],
    ['Tithi', k.tithi, `${k.paksha} paksha`], ['Yoga', k.yoga], ['Karana', k.karana], ['Vara', k.vara.split(' ')[0], k.vara.match(/\((.*)\)/)?.[1]],
  ];
  return (
    <View style={styles.card}>
      <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap', rowGap: 6 }}>
        <Row gap={8}>
          <Text display style={styles.title}>Kundli Details</Text>
          <View style={styles.chip}><Text style={styles.chipText}>Avakahada Chakra</Text></View>
        </Row>
      </Row>
      <View style={styles.grid}>
        {cells.map(([label, value, sub]) => (
          <View key={label} style={styles.cell}>
            <Text style={styles.label}>{label.toUpperCase()}</Text>
            <Text style={styles.value}>{value}</Text>
            {sub ? <Text style={styles.sub}>{sub}</Text> : null}
          </View>
        ))}
      </View>
      <View style={styles.nameBox}>
        <Row gap={8}>
          <Ionicons name="text-outline" size={16} color={C.gold} />
          <Text style={styles.nameTitle}>Name letters (Namakshar) · {k.nakshatra}</Text>
        </Row>
        <Row gap={8} style={{ flexWrap: 'wrap', rowGap: 8 }}>
          {k.namakshar.map((s, i) => {
            const on = i + 1 === k.pada;
            return (
              <View key={i} style={[styles.syl, on && styles.sylOn]}>
                <Text style={[styles.sylText, on && { color: C.white }]}>{s}</Text>
                <Text style={[styles.sylPada, on && { color: 'rgba(255,255,255,0.8)' }]}>pada {i + 1}</Text>
              </View>
            );
          })}
        </Row>
        <Text style={styles.sub}>Pada {k.pada} is the birth pada, so names starting with “{k.namakshar_pada}” suit best.</Text>
      </View>
    </View>
  );
}

// Lo Shu square in its traditional layout.
const LO_SHU = [[4, 9, 2], [3, 5, 7], [8, 1, 6]];

/** Moolank, Bhagyank, name number, lucky factors and the Lo Shu grid from the birth date and name. */
export function NumerologyCard({ n }: { n: Numerology }) {
  const rel = n.name?.with_moolank;
  return (
    <View style={styles.card}>
      <Row gap={8}>
        <Text display style={styles.title}>Numerology</Text>
        <View style={[styles.chip, styles.chipGold]}><Text style={[styles.chipText, { color: C.gold }]}>Vedic numbers</Text></View>
      </Row>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Big label="MOOLANK" value={n.moolank} sub={n.moolank_planet} note={n.moolank_title} hot />
        <Big label="BHAGYANK" value={n.bhagyank} sub={n.bhagyank_planet} note={n.bhagyank_title} />
        {n.name ? <Big label="NAME NO." value={n.name.number} sub={n.name.planet} note={`${n.name.text} = ${n.name.total}`} /> : null}
      </View>
      {n.name && (
        <Row gap={8} style={[styles.relBox, rel === 'unfriendly' && { backgroundColor: 'rgba(194,54,43,0.06)' }]}>
          <Ionicons name={rel === 'unfriendly' ? 'alert-circle-outline' : 'checkmark-circle-outline'} size={16} color={rel === 'unfriendly' ? '#C2362B' : GREEN} />
          <Text style={[styles.relText, { color: rel === 'unfriendly' ? '#C2362B' : GREEN }]}>{n.name.advice}</Text>
        </Row>
      )}
      <View style={styles.rows}>
        <Line label="Life path" value={`${n.life_path} · ${n.life_path_title}`} />
        <Line label={`Personal year ${n.year}`} value={String(n.personal_year)} />
        <Line label="Lucky day" value={n.lucky.day} />
        <Line label="Lucky colour" value={n.lucky.colour} />
        <Line label="Gemstone" value={n.lucky.gem} />
        <Line label="Lucky numbers" value={n.lucky.numbers.join(', ')} />
      </View>
      <View style={{ gap: 8 }}>
        <Text style={styles.label}>LO SHU GRID</Text>
        <Row gap={14} style={{ alignItems: 'flex-start' }}>
          <View style={styles.lo}>
            {LO_SHU.map((row, r) => (
              <View key={r} style={{ flexDirection: 'row' }}>
                {row.map((d) => {
                  const count = n.lo_shu.counts[String(d)] || 0;
                  return (
                    <View key={d} style={[styles.loCell, count > 0 && styles.loOn]}>
                      <Text style={[styles.loText, count === 0 && { color: C.faint, fontWeight: '400' }]}>
                        {count > 0 ? String(d).repeat(count) : d}
                      </Text>
                    </View>
                  );
                })}
              </View>
            ))}
          </View>
          <View style={{ flex: 1, gap: 6 }}>
            <Text style={styles.small}><Text style={styles.strong}>Missing: </Text>{n.lo_shu.missing.join(', ') || 'none'}</Text>
            <Text style={styles.small}><Text style={styles.strong}>Repeated: </Text>{n.lo_shu.repeated.join(', ') || 'none'}</Text>
            <Text style={styles.sub}>Filled boxes are digits present in the date of birth; faded ones are missing and are usually balanced with remedies.</Text>
          </View>
        </Row>
      </View>
    </View>
  );
}

function Big({ label, value, sub, note, hot }: { label: string; value: number; sub: string; note: string; hot?: boolean }) {
  return (
    <View style={[styles.big, hot && styles.bigHot]}>
      <Text style={[styles.label, hot && { color: C.maroon }]}>{label}</Text>
      <Text display style={[styles.bigNum, hot && { color: C.maroon }]}>{value}</Text>
      <Text style={styles.bigSub} numberOfLines={1}>{sub}</Text>
      <Text style={styles.sub} numberOfLines={1}>{note}</Text>
    </View>
  );
}

function Line({ label, value }: { label: string; value: string }) {
  return (
    <Row style={styles.line}>
      <Text style={styles.lineLabel}>{label}</Text>
      <Text style={styles.lineValue}>{value}</Text>
    </Row>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: C.white, borderRadius: radius.lg, borderWidth: 1, borderColor: C.edge, padding: 18, gap: 14 },
  title: { fontSize: 22, fontWeight: '700', color: C.ink, letterSpacing: -0.3 },
  chip: { borderWidth: 1, borderColor: C.edge, backgroundColor: C.bg, borderRadius: 999, paddingHorizontal: 9, paddingVertical: 3 },
  chipGold: { backgroundColor: C.goldSoft, borderColor: C.goldLine },
  chipText: { fontSize: 11, fontWeight: '600', color: C.muted },
  grid: { flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -4 },
  cell: { width: '50%', padding: 4 },
  label: { fontSize: 9, fontWeight: '700', color: C.muted, letterSpacing: 0.8 },
  value: { fontSize: 14, fontWeight: '700', color: C.ink, marginTop: 2 },
  sub: { fontSize: 11, color: C.muted, lineHeight: 15 },
  nameBox: { backgroundColor: '#FBF8F3', borderRadius: 12, borderWidth: 1, borderColor: C.edge, padding: 12, gap: 10 },
  nameTitle: { fontSize: 13, fontWeight: '700', color: C.ink, flexShrink: 1 },
  syl: { minWidth: 58, alignItems: 'center', borderRadius: 10, borderWidth: 1, borderColor: C.edge, backgroundColor: C.white, paddingVertical: 6, paddingHorizontal: 10 },
  sylOn: { backgroundColor: C.royal, borderColor: C.royal },
  sylText: { fontSize: 16, fontWeight: '700', color: C.ink },
  sylPada: { fontFamily: MONO, fontSize: 9, color: C.muted },
  big: { flex: 1, minWidth: 0, backgroundColor: '#FBF8F3', borderRadius: 12, borderWidth: 1, borderColor: C.edge, padding: 10, gap: 1, alignItems: 'flex-start' },
  bigHot: { backgroundColor: 'rgba(146,10,17,0.04)', borderColor: 'rgba(146,10,17,0.25)' },
  bigNum: { fontSize: 34, fontWeight: '700', color: C.ink, lineHeight: 40 },
  bigSub: { fontSize: 13, fontWeight: '600', color: C.ink },
  relBox: { backgroundColor: 'rgba(31,138,76,0.06)', borderRadius: 10, padding: 10, alignItems: 'flex-start' },
  relText: { flex: 1, fontSize: 13, fontWeight: '500', lineHeight: 18 },
  rows: { gap: 0 },
  line: { justifyContent: 'space-between', paddingVertical: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line, gap: 12 },
  lineLabel: { fontSize: 13, color: C.muted },
  lineValue: { fontSize: 13, fontWeight: '600', color: C.ink, flexShrink: 1, textAlign: 'right' },
  lo: { borderWidth: 1.5, borderColor: 'rgba(164,112,31,0.75)', borderRadius: 8, overflow: 'hidden' },
  loCell: { width: 46, height: 46, alignItems: 'center', justifyContent: 'center', borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(164,112,31,0.4)', backgroundColor: '#FBF8F3' },
  loOn: { backgroundColor: C.goldSoft },
  loText: { fontFamily: MONO, fontSize: 14, fontWeight: '700', color: C.ink },
  small: { fontSize: 13, color: C.ink },
  strong: { fontWeight: '700' },
});

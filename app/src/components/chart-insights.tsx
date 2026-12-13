import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '@/components/text';

import { Ionicons, Row } from '@/components/ui';
import { C, radius, SYSTEM_FONT } from '@/constants/theme';

export interface Finding { group: string; tone: 'good' | 'caution' | 'info'; title: string; detail: string; meta?: string | null; tag?: string | null }
export interface VargaTable {
  charts: { code: string; name: string; use: string }[];
  rows: { name: string; cells: { sign: number; dignity: 'own' | 'exalted' | 'debilitated' | null }[] }[];
}
export interface Insights { findings: Finding[]; varga_strength: Record<string, number>; vargas: VargaTable; caveat: string | null }

/** Monospace for dates, degrees and counts, so columns of figures line up. */
// Chart figures use the same system font as the rest of the app (it has even-width digits), so numbers stay consistent.
export const MONO = SYSTEM_FONT;

const GREEN = '#1F8A4C';
const GREEN_BG = '#E7F5EC';
const RED = '#C2362B';
const RED_BG = '#FCEBEA';
const BLUE = '#3B5BDB';
const TEAL = '#0F8C7E';

/** How each group of findings is titled and coloured, in reading order. */
const GROUPS: { key: string; title: string; dot: string; badge: (n: number) => string; tone: 'plain' | 'good' | 'bad'; bullet?: string; open: boolean }[] = [
  { key: 'Running dasha', title: 'Running Dasha', dot: C.gold, badge: (n) => `${n} Active`, tone: 'plain', open: true },
  { key: 'Yogas', title: 'Yogas Formed', dot: GREEN, badge: (n) => `${n} ${n === 1 ? 'Yoga' : 'Yogas'}`, tone: 'good', bullet: GREEN, open: true },
  { key: 'Doshas', title: 'Doshas & Mitigations', dot: RED, badge: (n) => `${n} Detected`, tone: 'bad', bullet: RED, open: true },
  { key: 'Planets', title: 'Planetary Strengths & Special States', dot: BLUE, badge: (n) => `${n} ${n === 1 ? 'Note' : 'Notes'}`, tone: 'plain', bullet: BLUE, open: false },
  { key: 'Transits', title: 'Active Gochar (Transits)', dot: TEAL, badge: (n) => `${n} Key`, tone: 'plain', bullet: TEAL, open: false },
  { key: 'Topics', title: 'Life Areas', dot: C.royal, badge: (n) => `${n} Areas`, tone: 'plain', bullet: C.royal, open: false },
];

/** Rule-based findings from all sixteen charts, grouped so the astrologer can scan them in seconds. */
export function ChartInsights({ data }: { data: Insights }) {
  const [open, setOpen] = useState<Record<string, boolean>>(() => Object.fromEntries(GROUPS.map((g) => [g.key, g.open])));
  return (
    <View style={styles.card}>
      <View style={{ gap: 4 }}>
        <Text display style={styles.title}>Chart Check & Dignities</Text>
        <Text style={styles.sub}>Yogas, doshas, and dignities checked across 16 divisional charts</Text>
      </View>
      {data.caveat ? (
        <Row gap={8} style={styles.note}>
          <Ionicons name="alert-circle-outline" size={16} color={C.orange} />
          <Text style={styles.noteText}>{data.caveat}</Text>
        </Row>
      ) : null}
      {GROUPS.map((g) => {
        const items = data.findings.filter((f) => f.group === g.key);
        if (!items.length) return null;
        const isOpen = open[g.key];
        return (
          <View key={g.key} style={styles.panel}>
            <Pressable onPress={() => setOpen((o) => ({ ...o, [g.key]: !isOpen }))} accessibilityRole="button"
              accessibilityState={{ expanded: isOpen }} style={styles.panelHead}>
              <View style={[styles.dot, { backgroundColor: g.dot }]} />
              <Text style={styles.panelTitle}>{g.title}</Text>
              <View style={[styles.badge, g.tone === 'good' && styles.badgeGood, g.tone === 'bad' && styles.badgeBad]}>
                <Text style={[styles.badgeText, g.tone === 'good' && { color: GREEN }, g.tone === 'bad' && { color: RED }]}>{g.badge(items.length)}</Text>
              </View>
              <Ionicons name={isOpen ? 'chevron-up' : 'chevron-down'} size={16} color={C.muted} />
            </Pressable>
            {isOpen && (
              <View style={styles.panelBody}>
                {items.map((f, i) => (
                  <View key={g.key + i} style={{ flexDirection: 'row', gap: 9 }}>
                    {g.bullet ? <View style={[styles.bullet, { backgroundColor: f.tone === 'caution' && g.key !== 'Doshas' ? C.orange : g.bullet }]} /> : null}
                    <View style={{ flex: 1, gap: 3 }}>
                      <Row gap={8} style={{ flexWrap: 'wrap', rowGap: 2, justifyContent: 'space-between' }}>
                        <Row gap={8} style={{ flexShrink: 1 }}>
                          <Text style={styles.itemTitle}>{f.title}</Text>
                          {f.tag ? <View style={styles.tag}><Text style={styles.tagText}>{f.tag}</Text></View> : null}
                        </Row>
                        {f.meta ? <Text style={[styles.meta, /active/i.test(f.meta) && { color: C.orange }]}>{f.meta}</Text> : null}
                      </Row>
                      <Text style={styles.detail} selectable>{f.detail}</Text>
                    </View>
                  </View>
                ))}
              </View>
            )}
          </View>
        );
      })}
      <Text style={styles.foot}>Worked out from fixed classical rules. Confirm against the chart before advising.</Text>
    </View>
  );
}

const SHORT = ['Mes', 'Vrs', 'Mit', 'Kar', 'Sim', 'Kan', 'Tul', 'Vrc', 'Dha', 'Mak', 'Kum', 'Mee'];

/** Every planet's sign in each of the sixteen charts, the way JHora's varga table shows it. */
export function VargaGrid({ table }: { table: VargaTable }) {
  return (
    <View style={styles.card}>
      <Text display style={styles.title}>All 16 Divisional Charts (Shodashvarga)</Text>
      <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap', rowGap: 4 }}>
        <Row gap={14}>
          <Row gap={6}><View style={[styles.dot, { backgroundColor: GREEN }]} /><Text style={styles.legend}>Own / Exalted</Text></Row>
          <Row gap={6}><View style={[styles.dot, { backgroundColor: RED }]} /><Text style={styles.legend}>Debilitated</Text></Row>
        </Row>
        <Text style={styles.scrollHint}>Scroll horizontally →</Text>
      </Row>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -4 }}>
        <View style={{ paddingHorizontal: 4 }}>
          <View style={styles.vRow}>
            <Text style={[styles.vName, styles.vHead]}>GRAHA</Text>
            {table.charts.map((c) => <Text key={c.code} style={[styles.vCell, styles.vHead]}>{c.code}</Text>)}
          </View>
          {table.rows.map((r) => (
            <View key={r.name} style={[styles.vRow, styles.vBorder]}>
              <Text style={styles.vName}>{r.name === 'Lagna' ? 'Asc' : r.name.slice(0, 3)}</Text>
              {r.cells.map((c, i) => {
                const good = c.dignity === 'own' || c.dignity === 'exalted';
                const bad = c.dignity === 'debilitated';
                return (
                  <View key={i} style={[styles.vBox, good && { backgroundColor: GREEN_BG }, bad && { backgroundColor: RED_BG }]}>
                    <Text style={[styles.vText, good && { color: GREEN, fontWeight: '700' }, bad && { color: RED, fontWeight: '700' }]}>{SHORT[c.sign]}</Text>
                  </View>
                );
              })}
            </View>
          ))}
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: C.white, borderRadius: radius.lg, borderWidth: 1, borderColor: C.edge, padding: 18, gap: 14 },
  title: { fontSize: 22, fontWeight: '700', color: C.ink, letterSpacing: -0.3 },
  sub: { fontSize: 13, color: C.muted, lineHeight: 18 },
  note: { backgroundColor: 'rgba(194,106,0,0.08)', padding: 10, borderRadius: 10, alignItems: 'flex-start' },
  noteText: { flex: 1, fontSize: 12, color: C.orange, lineHeight: 17 },
  panel: { backgroundColor: '#FBF8F3', borderRadius: 14, borderWidth: 1, borderColor: C.edge, overflow: 'hidden' },
  panelHead: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 13 },
  panelTitle: { flex: 1, fontSize: 14, fontWeight: '700', color: C.ink },
  panelBody: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line, paddingHorizontal: 14, paddingVertical: 12, gap: 14 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  bullet: { width: 6, height: 6, borderRadius: 3, marginTop: 7 },
  badge: { backgroundColor: C.fill, borderRadius: 6, paddingHorizontal: 8, paddingVertical: 3 },
  badgeGood: { backgroundColor: GREEN_BG, borderWidth: 1, borderColor: 'rgba(31,138,76,0.25)' },
  badgeBad: { backgroundColor: RED_BG, borderWidth: 1, borderColor: 'rgba(194,54,43,0.25)' },
  badgeText: { fontFamily: MONO, fontSize: 11, color: C.muted },
  itemTitle: { fontSize: 14, fontWeight: '700', color: C.ink, flexShrink: 1 },
  tag: { backgroundColor: '#FFF3D6', borderRadius: 6, paddingHorizontal: 7, paddingVertical: 2 },
  tagText: { fontSize: 11, fontWeight: '600', color: '#9A6A00' },
  meta: { fontFamily: MONO, fontSize: 11, color: C.muted },
  detail: { fontSize: 13, color: C.muted, lineHeight: 19 },
  foot: { fontSize: 12, color: C.faint },
  legend: { fontSize: 12, color: C.muted },
  scrollHint: { fontSize: 11, color: C.faint },
  vRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 4 },
  vBorder: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line },
  vHead: { fontFamily: MONO, fontSize: 10, color: C.faint, fontWeight: '400', textAlign: 'center' },
  vName: { width: 46, fontSize: 13, fontWeight: '700', color: C.ink },
  vCell: { width: 40 },
  vBox: { width: 38, marginHorizontal: 1, paddingVertical: 5, borderRadius: 6, alignItems: 'center' },
  vText: { fontFamily: MONO, fontSize: 11, color: C.muted },
});

import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from '@/components/text';

import type { ChartStyle, DivisionalChart } from '@/components/kundli-chart';
import { Ionicons, Row } from '@/components/ui';
import { C } from '@/constants/theme';

const SIGNS = ['Mesha', 'Vrishabha', 'Mithuna', 'Karka', 'Simha', 'Kanya', 'Tula', 'Vrishchika', 'Dhanu', 'Makara', 'Kumbha', 'Meena'];
const LORD = ['Mars', 'Venus', 'Mercury', 'Moon', 'Sun', 'Mercury', 'Venus', 'Mars', 'Jupiter', 'Saturn', 'Saturn', 'Jupiter'];
const FULL: Record<string, string> = { Su: 'Sun', Mo: 'Moon', Ma: 'Mars', Me: 'Mercury', Ju: 'Jupiter', Ve: 'Venus', Sa: 'Saturn', Ra: 'Rahu', Ke: 'Ketu' };
const ORD = ['1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th', '10th', '11th', '12th'];

/** What each house stands for in a D-1 (Rasi) reading, and in a D-9 (Navamsha) reading. */
const D1_TOPIC = ['Self, body, personality', 'Wealth, family, speech', 'Courage, siblings, effort', 'Home, mother, comforts', 'Children, intellect, past merit',
  'Health, debts, rivals', 'Marriage, partners, business', 'Longevity, sudden events, secrets', 'Fortune, father, dharma', 'Career, status, actions',
  'Gains, income, friends', 'Losses, expenses, foreign lands'];
const D9_TOPIC = ['Inner nature, strength of the chart', 'Family life after marriage', 'Effort within marriage', 'Domestic happiness', 'Children, devotion',
  'Conflicts in partnership', 'Spouse and the marriage itself', 'In-laws, hidden matters', 'Dharma, blessings, guru', 'Duty, purpose in life',
  'Fulfilment of desires', 'Spiritual release, bed comforts'];

/** Planet labels as drawn in the chart ("Sa(R)") turned into words ("Saturn (retrograde)"). */
const spell = (label: string) => {
  const retro = label.endsWith('(R)');
  const name = FULL[retro ? label.slice(0, -3) : label] || label;
  return retro ? `${name} (retrograde)` : name;
};

/**
 * The written key under a chart: how to read the diagram, then house by house which sign it holds, where that sign's
 * lord sits, which planets are inside, and what the house is about.
 */
export function ChartKey({ chart, kind, style }: { chart: DivisionalChart; kind: 'd1' | 'd9'; style: ChartStyle }) {
  const [open, setOpen] = useState(false);
  const signOf = (planet: string) => chart.cells.findIndex((c) => c.planets.some((p) => (FULL[p.replace('(R)', '')] || p) === planet));
  const houseOfSign = (sign: number) => ((sign - chart.ascendant + 12) % 12) + 1;
  const topics = kind === 'd1' ? D1_TOPIC : D9_TOPIC;

  const legend = style === 'south'
    ? 'Signs are fixed in this South Indian chart: Meena is the top-left box and the signs run clockwise. The box with the slanted line and "Asc" is the rising sign, the 1st house; count the houses clockwise from there.'
    : style === 'wheel'
      ? 'The list below follows the Vedic chart. The wheel above shows the same planets on the tropical (Western) zodiac.'
      : 'Houses are fixed in this North Indian chart. The top diamond marked "Asc" is the 1st house, and the houses run anticlockwise from there. The small number in each house is its sign: 1 is Mesha, 2 Vrishabha, through to 12 Meena.';

  return (
    <View style={styles.wrap}>
      <Pressable onPress={() => setOpen((o) => !o)} accessibilityRole="button" accessibilityState={{ expanded: open }} style={styles.head}>
        <Ionicons name="book-outline" size={16} color={C.gold} />
        <Text style={styles.headText}>{open ? 'Hide detailed explanation' : 'Detailed explanation'}</Text>
        <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={16} color={C.muted} />
      </Pressable>
      {open && (
        <View style={{ gap: 12 }}>
          <Text style={styles.legend}>{legend} Planets are shortened (Su Sun, Mo Moon, Ma Mars, Me Mercury, Ju Jupiter, Ve Venus, Sa Saturn, Ra Rahu, Ke Ketu); “(R)” in red means retrograde.</Text>
          {Array.from({ length: 12 }, (_, i) => {
            const sign = (chart.ascendant + i) % 12;
            const planets = chart.cells[sign].planets;
            const lord = LORD[sign];
            const lordSign = signOf(lord);
            const lordAt = lordSign >= 0 ? (lordSign === sign ? 'in its own house' : `in the ${ORD[houseOfSign(lordSign) - 1]}`) : '';
            return (
              <View key={i} style={[styles.row, i > 0 && styles.rowBorder]}>
                <View style={[styles.num, i === 0 && { backgroundColor: C.maroon }]}><Text style={styles.numText}>{i + 1}</Text></View>
                <View style={{ flex: 1, gap: 2 }}>
                  <Row gap={6} style={{ flexWrap: 'wrap', rowGap: 2 }}>
                    <Text style={styles.house}>{ORD[i]} house · {SIGNS[sign]}</Text>
                    {i === 0 && <Text style={styles.asc}>Lagna</Text>}
                  </Row>
                  <Text style={styles.topic}>{topics[i]}</Text>
                  <Text style={styles.line}>
                    <Text style={styles.label}>Lord </Text>{lord}{lordAt ? ` ${lordAt}` : ''}
                    <Text style={styles.label}>   ·   Planets </Text>
                    {planets.length ? planets.map(spell).join(', ') : <Text style={{ color: C.faint }}>empty</Text>}
                  </Text>
                </View>
              </View>
            );
          })}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { backgroundColor: '#FBF8F3', borderRadius: 12, borderWidth: 1, borderColor: C.edge, paddingHorizontal: 14, paddingVertical: 4 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 10 },
  headText: { flex: 1, fontSize: 14, fontWeight: '600', color: C.ink },
  legend: { fontSize: 13, color: C.muted, lineHeight: 19 },
  row: { flexDirection: 'row', gap: 12, paddingTop: 10, paddingBottom: 2 },
  rowBorder: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line },
  num: { width: 26, height: 26, borderRadius: 13, backgroundColor: C.gold, alignItems: 'center', justifyContent: 'center', marginTop: 1 },
  numText: { fontSize: 12, fontWeight: '700', color: C.white },
  house: { fontSize: 14, fontWeight: '700', color: C.ink },
  asc: { fontSize: 11, fontWeight: '700', color: C.maroon, backgroundColor: 'rgba(146,10,17,0.08)', borderRadius: 5, paddingHorizontal: 6, paddingVertical: 1, overflow: 'hidden' },
  topic: { fontSize: 13, color: C.gold, fontWeight: '500' },
  line: { fontSize: 13, color: C.ink, lineHeight: 19 },
  label: { color: C.muted },
});

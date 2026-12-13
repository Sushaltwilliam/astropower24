import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from '@/components/text';

import { C } from '@/constants/theme';

export interface Day { date: string; paise: number; minutes: number; sessions: number }

const dayNum = (iso: string) => new Date(iso + 'T00:00:00').getDate();
export const dayLong = (iso: string) => new Date(iso + 'T00:00:00').toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });

/**
 * Daily earnings as tappable bars. The best day is picked and marked "Peak" to begin with;
 * tapping any bar shows that day's figures in the row above the chart.
 */
export function WeekBars({ days, format, height = 150 }: { days: Day[]; format: (paise: number) => string; height?: number }) {
  const peak = useMemo(() => days.reduce((best, d, i) => (d.paise > (days[best]?.paise ?? -1) ? i : best), 0), [days]);
  // The tapped bar, remembered with the peak it was chosen against: new data resets to the new peak.
  const [choice, setChoice] = useState<{ peak: number; i: number } | null>(null);
  const picked = choice && choice.peak === peak ? choice.i : peak;
  const setPicked = (i: number) => setChoice({ peak, i });
  const max = Math.max(1, ...days.map((d) => d.paise));
  const sel = days[picked];
  const every = days.length > 10 ? 2 : 1;

  return (
    <View style={{ gap: 14 }}>
      {sel && (
        <View style={styles.selRow}>
          <View style={styles.selDot} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.selDay} numberOfLines={1}>{dayLong(sel.date)}</Text>
            <Text style={styles.selMeta} numberOfLines={1}>{sel.sessions} {sel.sessions === 1 ? 'session' : 'sessions'} · {sel.minutes} min</Text>
          </View>
          <Text style={styles.selValue}>{format(sel.paise)}</Text>
        </View>
      )}

      <View style={{ height: height + 22 }}>
        {/* Guide lines at one third and two thirds of the tallest day. */}
        {[1 / 3, 2 / 3].map((f) => <View key={f} style={[styles.guide, { bottom: 22 + height * f }]} />)}
        <View style={[styles.bars, { height: height + 22 }]}>
          {days.map((d, i) => {
            const on = i === picked;
            const h = d.paise > 0 ? Math.max(8, (d.paise / max) * (height - 22)) : 6;
            return (
              <Pressable key={d.date} onPress={() => setPicked(i)} accessibilityRole="button"
                accessibilityLabel={`${dayLong(d.date)}: ${format(d.paise)}, ${d.sessions} sessions`}
                style={styles.col}>
                {i === peak && d.paise > 0 && (
                  // A fixed width wider than the column, so Android does not wrap "Peak" one letter per line.
                  <View style={styles.peakWrap}><View style={styles.peak}><Text style={styles.peakText} numberOfLines={1}>Peak</Text></View></View>
                )}
                <View style={[styles.bar, { height: h, backgroundColor: d.paise <= 0 ? C.line : on ? C.royal : C.gold }]} />
                <Text style={[styles.dayLabel, on && styles.dayLabelOn]}>{on || i % every === 0 ? dayNum(d.date) : ''}</Text>
              </Pressable>
            );
          })}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  selRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  selDot: { width: 9, height: 9, borderRadius: 5, backgroundColor: C.royal },
  selDay: { fontSize: 14, fontWeight: '600', color: C.ink },
  selMeta: { fontSize: 12, color: C.muted },
  selValue: { fontSize: 20, fontWeight: '700', color: C.ink, letterSpacing: -0.4 },
  guide: { position: 'absolute', left: 0, right: 0, borderTopWidth: 1, borderStyle: 'dashed', borderColor: C.line },
  bars: { flexDirection: 'row', alignItems: 'flex-end', gap: 4 },
  col: { flex: 1, alignItems: 'center', justifyContent: 'flex-end', gap: 6 },
  bar: { width: '70%', maxWidth: 30, borderRadius: 6 },
  dayLabel: { height: 16, fontSize: 12, color: C.muted, fontVariant: ['tabular-nums'] },
  dayLabelOn: { color: C.royal, fontWeight: '700' },
  peakWrap: { width: 44, alignItems: 'center', marginHorizontal: -12 },
  peak: { backgroundColor: C.royal, borderRadius: 6, paddingHorizontal: 5, paddingVertical: 2, marginBottom: -2 },
  peakText: { color: C.white, fontSize: 10, fontWeight: '700' },
});

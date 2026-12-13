import { ReactNode, useState } from 'react';
import { Pressable, StyleProp, StyleSheet, View, ViewStyle } from 'react-native';

import { C, radius } from '@/constants/theme';

import { Text } from './text';
import { Glass, Ionicons } from './ui';

/**
 * Charts drawn with plain views, so they cost nothing extra in the bundle and look the same on
 * the web, Android and iOS. Enough for an operations dashboard: bars, ranked bars, a share bar
 * and KPI tiles with a comparison to the previous period.
 */

export type Fmt = (n: number) => string;
export const asNumber: Fmt = (n) => n.toLocaleString('en-IN');

export interface Point { label: string; value: number; hint?: string }

/** Vertical bars. Tap a bar to see its value; the biggest bar and the ends are labelled. */
export function BarChart({ data, color = C.gold, format = asNumber, height = 150, labelEvery, style }: {
  data: Point[]; color?: string; format?: Fmt; height?: number; labelEvery?: number; style?: StyleProp<ViewStyle>;
}) {
  const [picked, setPicked] = useState<number | null>(null);
  const max = Math.max(1, ...data.map((d) => d.value));
  const every = labelEvery ?? (data.length > 20 ? Math.ceil(data.length / 6) : data.length > 10 ? 2 : 1);
  const peak = data.reduce((best, d, i) => (d.value > data[best].value ? i : best), 0);
  const shown = picked ?? (data[peak]?.value ? peak : null);
  const total = data.reduce((s, d) => s + d.value, 0);
  return (
    <View style={style}>
      <View style={[styles.tooltip, { opacity: shown === null ? 0 : 1 }]}>
        <Text style={styles.tooltipLabel}>{shown === null ? ' ' : data[shown].hint ?? data[shown].label}</Text>
        <Text style={styles.tooltipValue}>{shown === null ? ' ' : format(data[shown].value)}</Text>
      </View>
      <View style={[styles.bars, { height }]}>
        {data.map((d, i) => {
          const h = total ? Math.max(d.value > 0 ? 3 : 1, (d.value / max) * (height - 4)) : 1;
          const on = shown === i;
          return (
            <Pressable key={i} onPress={() => setPicked(picked === i ? null : i)} accessibilityLabel={`${d.hint ?? d.label}: ${format(d.value)}`}
              style={styles.barSlot} hitSlop={2}>
              <View style={[styles.bar, { height: h, backgroundColor: on ? C.royal : color, opacity: d.value ? 1 : 0.35 }]} />
            </Pressable>
          );
        })}
      </View>
      <View style={styles.axis}>
        {data.map((d, i) => (
          <View key={i} style={styles.barSlot}>
            {(i % every === 0 || i === data.length - 1) && data.length <= 60 ? (
              // Sparse labels may be wider than their bar: let them spill over the neighbouring slots.
              <Text style={[styles.axisLabel, every > 1 && (i === data.length - 1 ? styles.axisLabelLast : styles.axisLabelFloat)]}>{d.label}</Text>
            ) : null}
          </View>
        ))}
      </View>
    </View>
  );
}

export interface RankRow { key: string | number; label: string; value: number; sub?: string; onPress?: () => void }

/** Horizontal bars ranked by value, each with a label on the left and the value on the right. */
export function RankBars({ rows, format = asNumber, color = C.gold, empty = 'Nothing in this period' }: {
  rows: RankRow[]; format?: Fmt; color?: string; empty?: string;
}) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  if (!rows.length) return <Text style={styles.empty}>{empty}</Text>;
  return (
    <View style={{ gap: 10 }}>
      {rows.map((r) => (
        <Pressable key={r.key} onPress={r.onPress} disabled={!r.onPress} style={({ pressed }) => [{ gap: 4 }, pressed && { opacity: 0.6 }]}>
          <View style={styles.rankHead}>
            <Text numberOfLines={1} style={styles.rankLabel}>{r.label}</Text>
            {r.onPress && <Ionicons name="chevron-forward" size={13} color={C.faint} />}
            <Text style={styles.rankValue}>{format(r.value)}</Text>
          </View>
          <View style={styles.track}>
            <View style={[styles.fill, { width: `${Math.max(1.5, (r.value / max) * 100)}%`, backgroundColor: color }]} />
          </View>
          {r.sub ? <Text style={styles.rankSub}>{r.sub}</Text> : null}
        </Pressable>
      ))}
    </View>
  );
}

export interface SharePart { label: string; value: number; color: string }

/** One bar split by share, with a legend underneath. */
export function ShareBar({ parts, format = asNumber }: { parts: SharePart[]; format?: Fmt }) {
  const total = parts.reduce((s, p) => s + p.value, 0);
  return (
    <View style={{ gap: 10 }}>
      <View style={[styles.track, { height: 14, flexDirection: 'row', overflow: 'hidden' }]}>
        {total ? parts.filter((p) => p.value > 0).map((p, i) => (
          <View key={i} style={{ flex: p.value, backgroundColor: p.color, borderRadius: 0 }} />
        )) : null}
      </View>
      <View style={styles.legend}>
        {parts.map((p, i) => (
          <View key={i} style={styles.legendItem}>
            <View style={[styles.dot, { backgroundColor: p.color }]} />
            <Text style={styles.legendText}>{p.label} · {format(p.value)}{total ? ` (${Math.round((p.value / total) * 100)}%)` : ''}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

/** "+12% vs previous 30 days" in green or red; `goodWhenDown` for refunds, costs, missed calls. */
export function Delta({ now, prev, goodWhenDown, suffix = '' }: { now: number; prev: number; goodWhenDown?: boolean; suffix?: string }) {
  if (!prev && !now) return <Text style={[styles.delta, { color: C.faint }]}>no change</Text>;
  if (!prev) return <Text style={[styles.delta, { color: C.muted }]}>new{suffix}</Text>;
  const pct = Math.round(((now - prev) / Math.abs(prev)) * 100);
  const up = pct > 0;
  const good = pct === 0 ? null : goodWhenDown ? !up : up;
  const color = good === null ? C.muted : good ? C.green : C.red;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
      {pct !== 0 && <Ionicons name={up ? 'arrow-up' : 'arrow-down'} size={11} color={color} />}
      <Text style={[styles.delta, { color }]}>{pct === 0 ? 'same' : `${Math.abs(pct)}%`}{suffix}</Text>
    </View>
  );
}

/** A KPI tile: value, label and the change against the previous period. */
export function Kpi({ label, value, now, prev, goodWhenDown, dark, onPress, children }: {
  label: string; value: string; now?: number; prev?: number; goodWhenDown?: boolean; dark?: boolean; onPress?: () => void; children?: ReactNode;
}) {
  const size = value.length <= 6 ? 24 : value.length <= 9 ? 21 : value.length <= 12 ? 18 : 15;
  return (
    <Glass tint={dark ? 'dark' : 'light'} style={[styles.kpi, dark && { backgroundColor: C.royal, borderColor: C.royal }]}>
      <Text numberOfLines={1} style={[styles.kpiValue, { fontSize: size }, dark && { color: C.white }]}>{value}</Text>
      <Text numberOfLines={2} style={[styles.kpiLabel, dark && { color: 'rgba(255,255,255,0.65)' }]}>{label}</Text>
      {now !== undefined && prev !== undefined ? <Delta now={now} prev={prev} goodWhenDown={goodWhenDown} /> : children}
      {onPress && (
        <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`${label}: ${value}`}
          style={({ pressed }) => [StyleSheet.absoluteFill, { borderRadius: radius.md }, pressed && { backgroundColor: 'rgba(0,0,0,0.06)' }]} />
      )}
    </Glass>
  );
}

const styles = StyleSheet.create({
  tooltip: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 6 },
  tooltipLabel: { fontSize: 13, color: C.muted, fontWeight: '500' },
  tooltipValue: { fontSize: 15, color: C.ink, fontWeight: '700' },
  bars: { flexDirection: 'row', alignItems: 'flex-end', gap: 2, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line, paddingBottom: 2 },
  barSlot: { flex: 1, minWidth: 0, justifyContent: 'flex-end', overflow: 'visible' },
  bar: { borderTopLeftRadius: 3, borderTopRightRadius: 3, width: '100%' },
  axis: { flexDirection: 'row', gap: 2, marginTop: 4, height: 14, overflow: 'visible' },
  axisLabel: { fontSize: 11, color: C.faint, fontWeight: '500', lineHeight: 14 },
  // Out of the slot's flow, so a label wider than its bar is not clipped or ellipsised.
  axisLabelFloat: { position: 'absolute', left: 0, top: 0, width: 64 },
  axisLabelLast: { position: 'absolute', right: 0, top: 0, width: 64, textAlign: 'right' },
  empty: { color: C.muted, fontSize: 13 },
  rankHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  rankLabel: { flex: 1, fontSize: 15, color: C.ink, fontWeight: '600' },
  rankValue: { fontSize: 15, color: C.ink, fontWeight: '700' },
  rankSub: { fontSize: 12, color: C.muted },
  track: { height: 8, borderRadius: 999, backgroundColor: C.fill, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: 999 },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dot: { width: 9, height: 9, borderRadius: 5 },
  legendText: { fontSize: 13, color: C.muted, fontWeight: '500' },
  delta: { fontSize: 12, fontWeight: '600' },
  kpi: { padding: 14, gap: 3, minHeight: 92, justifyContent: 'center' },
  kpiValue: { color: C.ink, fontWeight: '700', letterSpacing: -0.4 },
  kpiLabel: { fontSize: 13, color: C.muted, fontWeight: '500', lineHeight: 16 },
});

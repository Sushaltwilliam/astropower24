import { router, useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '@/components/text';

import { Card, Empty, Ionicons, Loading, Row, Screen } from '@/components/ui';
import { C, radius } from '@/constants/theme';
import { api, cached } from '@/lib/api';

interface Review {
  id: number; rating: number; comment: string; created_at: string; customer_name: string;
  consultation_id: number; via: 'chat' | 'call'; minutes: number; topic: string | null;
}
interface Reviews {
  summary: { average: number | null; count: number; this_week: number; by_stars: Record<string, number> };
  reviews: Review[];
}
type Filter = 'all' | '5' | '4' | 'low' | 'week';

const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() || '').join('') || '?';
const when = (iso: string) => {
  const d = new Date(iso);
  const days = Math.floor((Date.now() - d.getTime()) / 86400000);
  if (days < 1) return 'Today';
  if (days < 2) return 'Yesterday';
  if (days < 7) return `${days} days ago`;
  return d.toLocaleDateString([], { day: 'numeric', month: 'short', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
};

function Stars({ value, size = 14 }: { value: number; size?: number }) {
  return (
    <Row gap={2}>
      {[1, 2, 3, 4, 5].map((i) => (
        <Ionicons key={i} name={value >= i ? 'star' : value >= i - 0.5 ? 'star-half' : 'star-outline'} size={size} color="#F5A623" />
      ))}
    </Row>
  );
}

/** The astrologer's reviews: who wrote each one, for which session, and how the stars add up. */
export default function AstroReviews() {
  const [data, setData] = useState<Reviews | null>(() => cached('/panel/reviews') || null);
  const [filter, setFilter] = useState<Filter>('all');
  const load = useCallback(() => api<Reviews>('/panel/reviews').then(setData).catch(() => {}), []);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const [openedAt] = useState(() => Date.now());
  const shown = useMemo(() => {
    const all = data?.reviews || [];
    const weekAgo = openedAt - 7 * 86400000;
    if (filter === '5') return all.filter((r) => r.rating === 5);
    if (filter === '4') return all.filter((r) => r.rating === 4);
    if (filter === 'low') return all.filter((r) => r.rating <= 3);
    if (filter === 'week') return all.filter((r) => new Date(r.created_at).getTime() >= weekAgo);
    return all;
  }, [data, filter, openedAt]);

  if (!data) return <Screen tabs={false} edges={[]}><Loading /></Screen>;
  const { summary } = data;
  const max = Math.max(1, ...Object.values(summary.by_stars));
  const chips: [Filter, string][] = [['all', `All ${summary.count}`], ['5', '5 ★'], ['4', '4 ★'], ['low', '3 ★ and below'], ['week', `This week ${summary.this_week}`]];

  return (
    <Screen tabs={false} edges={[]} onRefresh={load}>
      <Card>
        <Row gap={18} style={{ alignItems: 'center' }}>
          <View style={{ alignItems: 'center', gap: 4, minWidth: 92 }}>
            <Text style={styles.avg}>{summary.average != null ? summary.average.toFixed(1) : '–'}</Text>
            <Stars value={summary.average || 0} />
            <Text style={styles.count}>{summary.count} {summary.count === 1 ? 'review' : 'reviews'}</Text>
          </View>
          <View style={{ flex: 1, gap: 6 }}>
            {['5', '4', '3', '2', '1'].map((s) => (
              <Row key={s} gap={8}>
                <Text style={styles.starNum}>{s}</Text>
                <Ionicons name="star" size={11} color="#F5A623" />
                <View style={styles.track}><View style={[styles.fill, { width: `${(summary.by_stars[s] / max) * 100}%` }]} /></View>
                <Text style={styles.starCount}>{summary.by_stars[s]}</Text>
              </Row>
            ))}
          </View>
        </Row>
      </Card>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 8, alignItems: 'center' }}>
        {chips.map(([k, label]) => (
          <Pressable key={k} onPress={() => setFilter(k)} style={[styles.chip, filter === k && styles.chipOn]}>
            <Text style={[styles.chipText, filter === k && { color: C.white }]}>{label}</Text>
          </Pressable>
        ))}
      </ScrollView>

      {shown.length ? shown.map((r) => (
        <Pressable key={r.id} onPress={() => router.push(`/consult/${r.consultation_id}`)} accessibilityRole="button"
          accessibilityLabel={`${r.rating} stars from ${r.customer_name}, open the session`}
          style={({ pressed }) => [styles.review, pressed && { opacity: 0.7 }]}>
          <Row gap={12} style={{ alignItems: 'flex-start' }}>
            <View style={styles.initials}><Text style={styles.initialsText}>{initials(r.customer_name)}</Text></View>
            <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
              <Row style={{ justifyContent: 'space-between' }}>
                <Text style={styles.name} numberOfLines={1}>{r.customer_name}</Text>
                <Text style={styles.date}>{when(r.created_at)}</Text>
              </Row>
              <Stars value={r.rating} size={13} />
              {r.comment ? <Text style={styles.comment}>{r.comment}</Text> : <Text style={styles.noComment}>No written comment</Text>}
              <Row gap={6} style={{ flexWrap: 'wrap', rowGap: 6, marginTop: 2 }}>
                <View style={styles.meta}>
                  <Ionicons name={r.via === 'call' ? 'call-outline' : 'chatbubble-outline'} size={12} color={C.muted} />
                  <Text style={styles.metaText}>{r.via === 'call' ? 'Call' : 'Chat'} · {r.minutes} min</Text>
                </View>
                {r.topic ? <View style={styles.meta}><Text style={styles.metaText}>{r.topic}</Text></View> : null}
                <Text style={styles.open}>View session ›</Text>
              </Row>
            </View>
          </Row>
        </Pressable>
      )) : (
        <Empty icon="star-outline" title={summary.count ? 'No reviews match this filter' : 'No reviews yet'}
          text={summary.count ? undefined : 'Customers can rate you after each consultation.'} />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  avg: { fontSize: 40, fontWeight: '700', color: C.ink, letterSpacing: -1 },
  count: { fontSize: 13, color: C.muted },
  starNum: { width: 10, fontSize: 13, color: C.ink, fontWeight: '600', textAlign: 'right' },
  track: { flex: 1, height: 7, borderRadius: 4, backgroundColor: C.fill, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: 4, backgroundColor: '#F5A623' },
  starCount: { width: 26, fontSize: 12, color: C.muted, textAlign: 'right', fontVariant: ['tabular-nums'] },
  chip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, borderWidth: 1, borderColor: C.edge, backgroundColor: C.white },
  chipOn: { backgroundColor: C.royal, borderColor: C.royal },
  chipText: { fontSize: 13, fontWeight: '600', color: C.ink },
  review: { backgroundColor: C.white, borderRadius: radius.lg, borderWidth: 1, borderColor: C.edge, padding: 16 },
  initials: { width: 42, height: 42, borderRadius: 21, backgroundColor: C.fill, alignItems: 'center', justifyContent: 'center' },
  initialsText: { fontSize: 15, fontWeight: '700', color: C.ink },
  name: { fontSize: 15, fontWeight: '700', color: C.ink, flexShrink: 1 },
  date: { fontSize: 12, color: C.muted },
  comment: { fontSize: 14, color: C.ink, lineHeight: 20 },
  noComment: { fontSize: 13, color: C.faint, fontStyle: 'italic' },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: C.bg, borderRadius: 7, paddingHorizontal: 8, paddingVertical: 3 },
  metaText: { fontSize: 12, color: C.muted },
  open: { fontSize: 12, fontWeight: '600', color: C.gold, marginLeft: 'auto' },
});

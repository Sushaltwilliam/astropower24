import { router, useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from '@/components/text';

import { Card, Empty, H1, Ionicons, Row, Screen } from '@/components/ui';
import { C } from '@/constants/theme';
import { api, cached, rupees } from '@/lib/api';
import { Consultation } from '@/lib/types';

const dayKey = (iso: string) => new Date(iso).toDateString();

function dayLabel(iso: string) {
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date(); yesterday.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return 'Today';
  if (d.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short', year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric' });
}

/** What the right-hand side of a row says: the earning, or why there is none. */
function outcome(c: Consultation): { text: string; color: string; strong?: boolean } {
  if (c.refunded) return { text: 'Refunded', color: C.orange };
  if (c.status === 'active') return { text: 'Live now', color: C.green, strong: true };
  if (c.status === 'requested') return { text: 'Waiting', color: C.orange };
  if (c.status === 'ended') {
    const share = c.astrologer_share_paise || 0;
    return share > 0 ? { text: rupees(share), color: C.ink, strong: true } : { text: 'No charge', color: C.muted };
  }
  return { text: c.status === 'rejected' ? 'Declined' : c.status === 'cancelled' ? 'Cancelled' : 'Missed', color: C.faint };
}

export default function AstroHistory() {
  const [rows, setRows] = useState<Consultation[]>(() => cached('/consultations') || []);
  const load = useCallback(() => api<Consultation[]>('/consultations').then(setRows).catch(() => {}), []);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const groups = useMemo(() => {
    const out: { label: string; items: Consultation[] }[] = [];
    for (const c of rows) {
      const last = out[out.length - 1];
      if (last && dayKey(last.items[0].requested_at) === dayKey(c.requested_at)) last.items.push(c);
      else out.push({ label: dayLabel(c.requested_at), items: [c] });
    }
    return out;
  }, [rows]);

  return (
    <Screen onRefresh={load}>
      <H1>Sessions</H1>
      {groups.map((g) => (
        <View key={g.label} style={{ gap: 8 }}>
          <Text style={styles.day}>{g.label}</Text>
          <Card style={{ paddingVertical: 2, gap: 0 }}>
            {g.items.map((c, i) => {
              const o = outcome(c);
              const time = new Date(c.requested_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
              const mins = c.status === 'ended' && c.billed_minutes > 0 ? ` · ${c.billed_minutes} min` : '';
              return (
                <Pressable key={c.id} onPress={() => router.push(`/consult/${c.id}`)}
                  style={({ pressed }) => [styles.row, i > 0 && styles.rowBorder, pressed && { opacity: 0.6 }]}>
                  <View style={styles.initial}><Text style={styles.initialText}>{(c.customer.name || '?').trim()[0].toUpperCase()}</Text></View>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text numberOfLines={1} style={styles.name}>{c.customer.name}</Text>
                    <Row gap={5}>
                      <Ionicons name={c.kind === 'call' ? 'call-outline' : 'chatbubble-outline'} size={12} color={C.muted} />
                      <Text numberOfLines={1} style={styles.meta}>{time}{mins}</Text>
                    </Row>
                  </View>
                  <Text style={[styles.outcome, { color: o.color }, o.strong && { fontWeight: '700', fontSize: 15 }]}>{o.text}</Text>
                </Pressable>
              );
            })}
          </Card>
        </View>
      ))}
      {!rows.length && <Empty title="No sessions yet" />}
    </Screen>
  );
}

const styles = StyleSheet.create({
  day: { fontSize: 13, fontWeight: '600', color: C.muted, marginLeft: 4 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 },
  rowBorder: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line },
  initial: { width: 36, height: 36, borderRadius: 18, backgroundColor: C.fill, alignItems: 'center', justifyContent: 'center' },
  initialText: { fontSize: 15, fontWeight: '600', color: C.ink },
  name: { fontSize: 15, fontWeight: '600', color: C.ink },
  meta: { fontSize: 12, color: C.muted, flexShrink: 1 },
  outcome: { fontSize: 13, fontWeight: '500' },
});

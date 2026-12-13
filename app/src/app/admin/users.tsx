import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '@/components/text';

import { Avatar, Badge, Card, Chip, Empty, Field, H1, Ionicons, Label, Screen } from '@/components/ui';
import { C } from '@/constants/theme';
import { api, rupees } from '@/lib/api';
import { User } from '@/lib/types';

type Row_ = User & { is_blocked: boolean; created_at: string; sessions: number; spend_paise: number };

const SORTS: [string, string][] = [['newest', 'Newest'], ['spend', 'Top spenders'], ['sessions', 'Most sessions'], ['balance', 'Highest balance'], ['name', 'A–Z']];
const ONLY: [string, string][] = [['', 'Everyone'], ['balance', 'With balance'], ['inactive', 'Never consulted'], ['blocked', 'Blocked']];

/** Customer list: one clean row per person — name, contact, joined date, spend and balance. Tap for details. */
export default function AdminUsers() {
  const params = useLocalSearchParams<{ only?: string }>();
  const [q, setQ] = useState('');
  const [sort, setSort] = useState('newest');
  const [only, setOnly] = useState('');
  const [seen, setSeen] = useState('');
  const wanted = params.only ?? '';
  if (wanted !== seen) { setSeen(wanted); if (ONLY.some(([k]) => k === wanted)) setOnly(wanted); }
  const [rows, setRows] = useState<Row_[]>([]);
  const load = useCallback(() => api<Row_[]>(`/admin/users?q=${encodeURIComponent(q)}&sort=${sort}&only=${only}`).then(setRows).catch(() => {}), [q, sort, only]);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  useEffect(() => {
    const t = setTimeout(load, 300);
    return () => clearTimeout(t);
  }, [load]);

  const balance = rows.reduce((sum, u) => sum + u.wallet_paise, 0);
  const spend = rows.reduce((sum, u) => sum + u.spend_paise, 0);

  return (
    <Screen onRefresh={load}>
      <H1>Users</H1>
      <Field value={q} onChangeText={setQ} placeholder="Search name, phone or email" />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 8 }}>
        {SORTS.map(([k, label]) => <Chip key={k} label={label} active={sort === k} onPress={() => setSort(k)} />)}
      </ScrollView>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 8 }}>
        {ONLY.map(([k, label]) => <Chip key={k || 'all'} label={label} active={only === k} onPress={() => setOnly(k)} />)}
      </ScrollView>
      {rows.length > 0 && (
        <Label>{rows.length}{rows.length >= 200 ? '+' : ''} customers · spent {rupees(Math.round(spend / 100) * 100)} · holding {rupees(Math.round(balance / 100) * 100)}</Label>
      )}
      {rows.length ? (
        <Card style={{ paddingVertical: 4, gap: 0 }}>
          {rows.map((u, i) => (
            <Pressable key={u.id} onPress={() => router.push(`/admin-user/${u.id}`)}
              style={({ pressed }) => [styles.row, i > 0 && styles.border, pressed && { opacity: 0.6 }]}>
              <Avatar name={u.name || '?'} size={38} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <View style={styles.nameRow}>
                  <Text style={styles.name} numberOfLines={1}>{u.name || 'Unnamed'}</Text>
                  {u.is_blocked && <Badge text="blocked" color={C.red} />}
                </View>
                <Text style={styles.meta} numberOfLines={1}>{u.phone || u.email}</Text>
                <Text style={styles.meta} numberOfLines={1}>
                  {u.sessions ? `${u.sessions} session${u.sessions === 1 ? '' : 's'} · spent ${rupees(u.spend_paise)}` : 'No consultations yet'}
                </Text>
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                <Text style={styles.amount}>{rupees(u.wallet_paise, 2)}</Text>
                <Text style={styles.meta}>joined {new Date(u.created_at).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' })}</Text>
              </View>
              <Ionicons name="chevron-forward" size={17} color={C.faint} />
            </Pressable>
          ))}
        </Card>
      ) : (
        <Empty icon="people-outline" title={q || only ? 'No customers match' : 'No customers yet'} />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 },
  border: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  name: { fontSize: 15, fontWeight: '600', color: C.ink, flexShrink: 1 },
  meta: { fontSize: 13, color: C.muted },
  amount: { fontSize: 15, fontWeight: '700', color: C.ink },
});

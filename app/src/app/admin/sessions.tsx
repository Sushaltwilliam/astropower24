import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { Text } from '@/components/text';

import { Badge, Button, Card, Chip, confirm, Empty, Field, Grid, H1, Label, notify, Row, Screen } from '@/components/ui';
import { C, STATUS_COLOR } from '@/constants/theme';
import { api, rupees } from '@/lib/api';
import { Consultation } from '@/lib/types';

const FILTERS = ['active', 'requested', 'ended', 'missed', ''];
const KINDS: [string, string][] = [['', 'Chat + call'], ['chat', 'Chat'], ['call', 'Call']];
const PERIODS: [number, string][] = [[0, 'Any time'], [1, 'Today'], [7, '7 days'], [30, '30 days'], [90, '90 days']];

export default function AdminSessions() {
  const params = useLocalSearchParams<{ status?: string; days?: string; refunded?: string }>();
  // Overview and analytics tiles deep-link here with ?status= (and days / refunded); a new value replaces what the admin picked last.
  const wanted = `${params.status ?? ''}|${params.days ?? ''}|${params.refunded ?? ''}`;
  const [seen, setSeen] = useState('');
  const [filter, setFilter] = useState('active');
  const [kind, setKind] = useState('');
  const [days, setDays] = useState(0);
  const [refunded, setRefunded] = useState(false);
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  if (wanted !== seen) {
    setSeen(wanted);
    if (params.refunded === '1') { setRefunded(true); setFilter('ended'); }
    else if (params.status && FILTERS.includes(params.status)) setFilter(params.status);
    if (params.days && PERIODS.some(([d]) => d === Number(params.days))) setDays(Number(params.days));
  }
  const [rows, setRows] = useState<Consultation[]>([]);
  const load = useCallback(() => api<Consultation[]>(
    `/admin/consultations?status=${filter}&kind=${kind}&days=${days}&refunded=${refunded ? 1 : 0}&q=${encodeURIComponent(query)}`,
  ).then(setRows).catch(() => {}), [filter, kind, days, refunded, query]);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  useEffect(() => {
    // Live and waiting sessions change by the second; history does not need polling.
    if (filter !== 'active' && filter !== 'requested') return;
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, [load, filter]);
  useEffect(() => {
    const t = setTimeout(() => setQuery(q.trim()), 350);
    return () => clearTimeout(t);
  }, [q]);

  const act = (c: Consultation, path: string, label: string) =>
    confirm(`${label} #${c.id}?`, path === 'refund' ? `${rupees(c.amount_paise, 2)} goes back to the customer's wallet and the expert's share is reversed.` : 'The session is billed up to now.', async () => {
      try {
        await api(`/admin/consultations/${c.id}/${path}`, { body: { note: 'admin action' } });
        load();
      } catch (e: any) { notify(e.message); }
    }, label);

  const billed = rows.filter((c) => c.status === 'ended' && !c.refunded).reduce((sum, c) => sum + c.amount_paise, 0);
  const minutes = rows.filter((c) => c.status === 'ended').reduce((sum, c) => sum + c.billed_minutes, 0);

  return (
    <Screen onRefresh={load}>
      <H1>Sessions</H1>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 8 }}>
        {FILTERS.map((f) => <Chip key={f || 'all'} label={f ? f[0].toUpperCase() + f.slice(1) : 'All'} active={filter === f && !refunded} onPress={() => { setRefunded(false); setFilter(f); }} />)}
        <Chip label="Refunded" icon="return-down-back" active={refunded} onPress={() => { setRefunded(!refunded); if (!refunded) setFilter('ended'); }} />
      </ScrollView>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 8 }}>
        {KINDS.map(([k, label]) => <Chip key={k || 'both'} label={label} active={kind === k} onPress={() => setKind(k)} icon={k === 'chat' ? 'chatbubble' : k === 'call' ? 'call' : undefined} />)}
        <View style={{ width: 8 }} />
        {PERIODS.map(([d, label]) => <Chip key={d} label={label} active={days === d} onPress={() => setDays(d)} />)}
      </ScrollView>
      <Field value={q} onChangeText={setQ} placeholder="Search customer, phone or expert" autoCapitalize="none" />
      {rows.length > 0 && (
        <Label>
          {rows.length}{rows.length >= 200 ? '+' : ''} sessions{billed ? ` · billed ${rupees(billed, 2)}` : ''}{minutes ? ` · ${minutes} min` : ''}
        </Label>
      )}
      <Grid cols={2}>
        {rows.map((c) => (
          <Card key={c.id}>
            <Row style={{ justifyContent: 'space-between' }}>
              <View style={{ flex: 1 }}>
                <Text style={{ fontWeight: '700', color: C.ink }}>#{c.id} · {c.customer.name} → {c.astrologer.display_name}</Text>
                <Label>{c.kind} · {rupees(c.rate_paise)}/min · {new Date(c.requested_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</Label>
              </View>
              <Badge text={c.refunded ? 'refunded' : c.status} color={STATUS_COLOR[c.status]} />
            </Row>
            {c.status === 'ended' && (
              <Text style={{ color: C.ink }}>
                {c.billed_minutes} min · billed {rupees(c.amount_paise, 2)} · expert {rupees(c.astrologer_share_paise || 0, 2)} · {c.end_reason}
              </Text>
            )}
            <Row style={{ flexWrap: 'wrap' }}>
              <Button small kind="ghost" title="View chat" onPress={() => router.push(`/consult/${c.id}`)} />
              <Button small kind="ghost" title="Customer" onPress={() => router.push(`/admin-user/${c.customer.id}`)} />
              <Button small kind="ghost" title="Expert" onPress={() => router.push(`/admin-expert/${c.astrologer.id}`)} />
              <Button small kind="ghost" title="Log" onPress={() => router.push(`/admin-activity?consultation_id=${c.id}&days=0`)} />
              {['connecting', 'active'].includes(c.status) && <Button small kind="danger" title="Force end" onPress={() => act(c, 'end', 'End')} />}
              {c.status === 'ended' && !c.refunded && c.amount_paise > 0 && <Button small kind="outline" title="Refund" onPress={() => act(c, 'refund', 'Refund')} />}
            </Row>
          </Card>
        ))}
      </Grid>
      {!rows.length && <Empty icon="chatbubbles-outline" title="No sessions in this list" text={query ? 'Nothing matches that search.' : undefined} />}
    </Screen>
  );
}

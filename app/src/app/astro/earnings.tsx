import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { View } from 'react-native';
import { Text } from '@/components/text';

import { Badge, Button, Card, Columns, Field, H1, H2, Label, notify, P, Row, Screen, Stat, Stats } from '@/components/ui';
import { C, STATUS_COLOR } from '@/constants/theme';
import { api, cached, rupees } from '@/lib/api';

interface Earnings {
  earnings_paise: number; paid_out_paise: number; available_paise: number; pending_payout_paise: number; total_minutes: number;
  hours_logged?: number; per_hour_paise?: number; week_per_hour_paise?: number;
  sessions: { id: number; kind: string; customer_name: string; minutes: number; share_paise: number; refunded: boolean; ended_at: string }[];
  payouts: { id: number; amount_paise: number; status: string; note: string; created_at: string }[];
}

export default function EarningsScreen() {
  const [e, setE] = useState<Earnings | null>(() => cached('/panel/earnings') || null);
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => api<Earnings>('/panel/earnings').then(setE).catch(() => {}), []);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const withdraw = async () => {
    setBusy(true);
    try {
      await api('/panel/payouts', { body: { amount_paise: Math.round(Number(amount) * 100) } });
      setAmount('');
      notify('Payout requested', 'Admin will transfer it to your bank account.');
      load();
    } catch (err: any) {
      notify(err.message);
    }
    setBusy(false);
  };

  return (
    <Screen onRefresh={load}>
      <H1>Earnings</H1>
      <Stats>
        <Stat dark label="Available" value={rupees(e?.available_paise || 0)} />
        <Stat label="Paid out" value={rupees(e?.paid_out_paise || 0)} />
        <Stat label="In process" value={rupees(e?.pending_payout_paise || 0)} />
      </Stats>
      {/* Session time and what each hour earns: lifetime, and this week. */}
      <Stats>
        <Stat label="Lifetime earnings" value={rupees(e?.earnings_paise || 0)} />
        <Stat label="Session hours" value={String(e?.hours_logged ?? 0)} />
        <Stat label="Per hour" value={rupees(e?.per_hour_paise || 0)} />
      </Stats>
      <Columns>
        <View style={{ gap: 16 }}>
          <Card>
            <H2>Request payout</H2>
            <Field label="Amount (₹, minimum 100)" value={amount} onChangeText={(t) => setAmount(t.replace(/[^\d.]/g, ''))} keyboardType="decimal-pad" />
            <Button title="Request payout" icon="arrow-up-circle" onPress={withdraw} loading={busy} disabled={!amount} />
          </Card>
          {!!e?.payouts.length && <H2>Payouts</H2>}
          {e?.payouts.map((p) => (
            <Card key={p.id}>
              <Row style={{ justifyContent: 'space-between' }}>
                <View><Text style={{ fontWeight: '700', color: C.ink }}>{rupees(p.amount_paise, 2)}</Text><Label>{new Date(p.created_at).toLocaleDateString()}</Label></View>
                <Badge text={p.status} color={STATUS_COLOR[p.status] || C.muted} />
              </Row>
              {p.note ? <P muted>{p.note}</P> : null}
            </Card>
          ))}
        </View>
        <View style={{ gap: 16 }}>
          <H2>Recent sessions</H2>
          <Card style={{ gap: 0, paddingVertical: 4 }}>
            {e?.sessions.map((s, i) => (
              <Row key={s.id} style={{ paddingVertical: 10, borderTopWidth: i ? 1 : 0, borderTopColor: C.line, justifyContent: 'space-between' }}>
                <View><Text style={{ color: C.ink, fontWeight: '600' }}>{s.customer_name} · {s.kind}</Text><Label>{s.minutes} min · {new Date(s.ended_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</Label></View>
                <Text style={s.refunded || !s.share_paise ? { fontWeight: '500', color: C.muted } : { fontWeight: '700', color: C.green }}>
                  {s.refunded ? 'Refunded' : s.share_paise ? `+ ${rupees(s.share_paise, 2)}` : 'No charge'}
                </Text>
              </Row>
            ))}
            {!e?.sessions.length && <P muted style={{ padding: 8 }}>No completed sessions yet.</P>}
          </Card>
        </View>
      </Columns>
    </Screen>
  );
}

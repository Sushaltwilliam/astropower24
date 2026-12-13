import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { Text } from '@/components/text';

import { Badge, Button, Card, Chip, Empty, Field, Label, notify, P, Row, Screen, Stat, Stats } from '@/components/ui';
import { C } from '@/constants/theme';
import { api, API_URL, getToken, rupees } from '@/lib/api';

interface Payment {
  id: number; provider: string; order_id: string; payment_id: string | null; amount_paise: number; payable_paise: number; gst_paise: number;
  status: string; failure_reason: string; customer: { id: number; name: string; contact: string }; created_at: string;
}
interface Page {
  days: number; live: boolean; configured: boolean; rows: Payment[];
  totals: { paid_count: number; paid_paise: number; wallet_paise: number; gst_paise: number; failed_count: number; abandoned_count: number };
}

const STATUSES: [string, string][] = [['', 'All'], ['paid', 'Paid'], ['failed', 'Failed'], ['abandoned', 'Abandoned'], ['created', 'In progress']];
const PERIODS: [number, string][] = [[1, 'Today'], [7, '7 days'], [30, '30 days'], [365, '1 year'], [0, 'All time']];
const COLOR: Record<string, string> = { paid: C.green, failed: C.red, abandoned: C.muted, created: C.orange };
const WORDS: Record<string, string> = { paid: 'Paid', failed: 'Failed', abandoned: 'Abandoned', created: 'In progress' };

export default function AdminPayments() {
  const [page, setPage] = useState<Page | null>(null);
  const [status, setStatus] = useState('');
  const [days, setDays] = useState(30);
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');

  const load = useCallback(async () => {
    try {
      setPage(await api<Page>(`/admin/payments?status=${status}&days=${days}&q=${encodeURIComponent(query)}`));
    } catch (e: any) {
      notify('Could not load payments', e.message);
    }
  }, [status, days, query]);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  // Search as you type, after a short pause.
  useEffect(() => {
    const t = setTimeout(() => setQuery(q.trim()), 350);
    return () => clearTimeout(t);
  }, [q]);

  const exportCsv = async () => {
    const url = `${API_URL}/admin/payments.csv?status=${status}&days=${days}&q=${encodeURIComponent(query)}`;
    if (Platform.OS !== 'web') {
      notify('Export on the web portal', 'Open the admin portal in a browser to download the CSV.');
      return;
    }
    try {
      const r = await fetch(url, { headers: { Authorization: `Bearer ${getToken() || ''}` } });
      if (!r.ok) throw new Error('Export failed');
      const blob = await r.blob();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `astropower24-payments-${days || 'all'}d.csv`;
      a.click();
      URL.revokeObjectURL(a.href);
    } catch (e: any) {
      notify('Could not export', e.message);
    }
  };

  const t = page?.totals;
  return (
    <Screen tabs={false} edges={[]} onRefresh={load}>
      {page && !page.configured && (
        <Card style={{ borderColor: C.orange }}>
          <P>Razorpay is not connected on this server, so recharges use the built-in test flow. Add the Razorpay key ID and secret to the server settings to take real payments.</P>
        </Card>
      )}
      {page?.configured && !page.live && <Badge text="Razorpay test mode" color={C.orange} />}
      {t && (
        <Stats>
          <Stat dark label={`Collected · ${t.paid_count} paid`} value={rupees(t.paid_paise, 2)} />
          <Stat label="Wallet credits" value={rupees(t.wallet_paise, 2)} />
          <Stat label="GST collected" value={rupees(t.gst_paise, 2)} />
          <Stat label="Failed / abandoned" value={`${t.failed_count} / ${t.abandoned_count}`} />
        </Stats>
      )}
      <Row style={{ flexWrap: 'wrap', gap: 8 }}>
        {PERIODS.map(([d, label]) => <Chip key={d} label={label} active={days === d} onPress={() => setDays(d)} />)}
      </Row>
      <Row style={{ flexWrap: 'wrap', gap: 8 }}>
        {STATUSES.map(([k, label]) => <Chip key={k || 'all'} label={label} active={status === k} onPress={() => setStatus(k)} />)}
      </Row>
      <Row style={{ alignItems: 'flex-end' }}>
        <View style={{ flex: 1 }}>
          <Field label="Search" value={q} onChangeText={setQ} placeholder="Customer, phone, email, order or payment ID" autoCapitalize="none" />
        </View>
        {Platform.OS === 'web' && <Button small kind="outline" icon="download-outline" title="CSV" onPress={exportCsv} style={{ marginBottom: 8 }} />}
      </Row>

      {page && (page.rows.length ? (
        <Card style={{ paddingVertical: 4, gap: 0 }}>
          {page.rows.map((p, i) => (
            <View key={p.id} style={[styles.line, i > 0 && styles.border]}>
              <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={styles.name} onPress={() => router.push(`/admin-user/${p.customer.id}`)}>{p.customer.name || 'Customer'}</Text>
                  <Label>{p.customer.contact} · {new Date(p.created_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</Label>
                </View>
                <View style={{ alignItems: 'flex-end', gap: 4 }}>
                  <Text style={styles.amount}>{rupees(p.payable_paise, 2)}</Text>
                  <Badge text={WORDS[p.status] || p.status} color={COLOR[p.status] || C.muted} />
                </View>
              </Row>
              <Label>Wallet {rupees(p.amount_paise, 2)} + GST {rupees(p.gst_paise, 2)}</Label>
              <Text selectable style={styles.ids}>Order {p.order_id}{p.payment_id ? ` · Payment ${p.payment_id}` : ''}</Text>
              {!!p.failure_reason && <Label style={{ color: C.red }}>{p.failure_reason}</Label>}
            </View>
          ))}
          {page.rows.length >= 500 && <Label style={{ padding: 12 }}>Showing the latest 500. Narrow the period or search, or export the CSV.</Label>}
        </Card>
      ) : (
        <Empty icon="card-outline" title="No payments" text={query ? 'Nothing matches that search.' : 'No recharge attempts in this period.'} />
      ))}
      <Label>Paid means Razorpay confirmed the money and the wallet was credited. Abandoned means the customer opened checkout but never completed it. Amounts shown are what the customer paid, including GST.</Label>
    </Screen>
  );
}

const styles = StyleSheet.create({
  line: { paddingVertical: 12, paddingHorizontal: 4, gap: 4 },
  border: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line },
  name: { fontWeight: '700', color: C.ink, fontSize: 16 },
  amount: { fontWeight: '700', color: C.ink, fontSize: 17 },
  ids: { color: C.muted, fontSize: 12 },
});

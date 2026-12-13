import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { View } from 'react-native';
import { Text } from '@/components/text';

import { Badge, Button, Card, Empty, Grid, H1, H2, Label, notify, Row, Screen, Stat, Stats } from '@/components/ui';
import { C, STATUS_COLOR } from '@/constants/theme';
import { api, rupees } from '@/lib/api';

interface Payout { id: number; astrologer: string; astrologer_id: number; bank_account: string; bank_ifsc: string; bank_recently_changed?: boolean; amount_paise: number; status: string; note: string; created_at: string }
interface Safety {
  provider: string; live_keys: boolean; webhook_configured: boolean; events_24h: number; rejected_24h: number; blocked_24h: number; failed_24h: number;
  orders_waiting: number; experts_in_cooling: number; cooling_hours: number;
  limits: { min_paise: number; max_paise: number; daily_cap_paise: number; attempts_per_hour: number };
  last_check: { checked_at: string; reconciliation: { checked: number; credited: number; failed: number; mismatched: number; errors: number; skipped: boolean }; integrity: { ok: boolean; problem_count: number; users_checked: number; orders_checked: number; problems: any[] } } | null;
}

const whole = (paise: number) => rupees(Math.round(paise / 100) * 100);

export default function Finance() {
  const [payouts, setPayouts] = useState<Payout[]>([]);
  const [stats, setStats] = useState<any>(null);
  const [safety, setSafety] = useState<Safety | null>(null);
  const [revealed, setRevealed] = useState<Record<number, string>>({});
  const [checking, setChecking] = useState(false);

  const load = useCallback(async () => {
    try {
      const [p, s, safe] = await Promise.all([api<Payout[]>('/admin/payouts'), api('/admin/stats'), api<Safety>('/admin/payments/safety')]);
      setPayouts(p);
      setStats(s);
      setSafety(safe);
    } catch {}
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const process = async (p: Payout, status: string) => {
    await api(`/admin/payouts/${p.id}`, { body: { status, note: status === 'paid' ? 'Transferred' : 'Rejected by admin' } }).catch((e) => notify(e.message));
    load();
  };

  // The full account number is fetched only when the admin asks for it, and that look is in the activity log.
  const reveal = async (p: Payout) => {
    try {
      const r = await api<{ bank_account: string }>(`/admin/astrologers/${p.astrologer_id}/bank`);
      setRevealed((m) => ({ ...m, [p.astrologer_id]: r.bank_account }));
    } catch (e: any) { notify(e.message); }
  };

  const runCheck = async () => {
    setChecking(true);
    try {
      const r = await api('/admin/payments/check', { method: 'POST' });
      const rec = r.reconciliation, integ = r.integrity;
      notify(integ.ok ? 'Books balance' : `${integ.problem_count} problem${integ.problem_count === 1 ? '' : 's'} found`,
        `${rec.checked} unconfirmed order${rec.checked === 1 ? '' : 's'} checked, ${rec.credited} credited, ${rec.failed} marked failed. ${integ.users_checked} wallets and ${integ.orders_checked} paid orders verified.`);
      load();
    } catch (e: any) { notify('Check failed', e.message); } finally { setChecking(false); }
  };

  const pending = payouts.filter((p) => p.status === 'requested');
  const done = payouts.filter((p) => p.status !== 'requested');
  const owed = pending.reduce((sum, p) => sum + p.amount_paise, 0);

  const card = (p: Payout) => (
    <Card key={p.id}>
      <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
        <View style={{ flex: 1 }}>
          <Text style={{ fontWeight: '700', color: C.ink, fontSize: 16 }}>{p.astrologer}</Text>
          <Label>A/c {revealed[p.astrologer_id] || p.bank_account || '—'} · {p.bank_ifsc || '—'} · {new Date(p.created_at).toLocaleDateString([], { dateStyle: 'medium' })}</Label>
          {p.bank_recently_changed && <Badge text={`bank details changed in the last ${safety?.cooling_hours ?? 48} h`} color={C.orange} />}
        </View>
        <View style={{ alignItems: 'flex-end', gap: 4 }}>
          <Text style={{ fontWeight: '700', color: C.ink, fontSize: 17 }}>{rupees(p.amount_paise, 2)}</Text>
          <Badge text={p.status} color={STATUS_COLOR[p.status] || C.muted} />
        </View>
      </Row>
      {p.status === 'requested' ? (
        <Row style={{ flexWrap: 'wrap' }}>
          <Button small title="Mark paid" icon="checkmark" onPress={() => process(p, 'paid')} />
          <Button small kind="outline" title="Reject" onPress={() => process(p, 'rejected')} />
          <Button small kind="ghost" title="Expert details" onPress={() => router.push(`/admin-expert/${p.astrologer_id}`)} />
          {!revealed[p.astrologer_id] && <Button small kind="ghost" icon="eye-outline" title="Show account number" onPress={() => reveal(p)} />}
        </Row>
      ) : p.note ? <Label>{p.note}</Label> : null}
    </Card>
  );

  return (
    <Screen onRefresh={load}>
      <H1>Finance</H1>
      {stats && (
        <Stats>
          <Stat dark label="Sales 7 days" value={whole(stats.revenue_week_paise)} />
          <Stat label="Commission 7 days" value={whole(stats.commission_week_paise)} />
          <Stat label="Recharges 7 days" value={whole(stats.recharges_week_paise)} onPress={() => router.push('/admin-payments')} />
          <Stat label="Payouts due" value={whole(owed)} />
        </Stats>
      )}
      <Row style={{ flexWrap: 'wrap' }}>
        <Button kind="outline" icon="card-outline" title="Payment history (Razorpay)" onPress={() => router.push('/admin-payments')} />
        <Button kind="outline" icon="analytics-outline" title="Revenue analytics" onPress={() => router.push('/admin-analytics')} />
        <Button kind="outline" icon="receipt-outline" title="Revenue & GST buckets" onPress={() => router.push('/admin-revenue' as never)} />
      </Row>
      {safety && (
        <Card>
          <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap', rowGap: 6 }}>
            <H2>Payment safety</H2>
            <Button small kind="outline" icon="shield-checkmark-outline" title={checking ? 'Checking…' : 'Check now'} onPress={runCheck} disabled={checking} />
          </Row>
          <Stats>
            <Stat label="Gateway" value={safety.provider === 'mock' ? 'Test mode' : safety.live_keys ? 'Razorpay live' : 'Razorpay test'} />
            <Stat label="Signed webhook" value={safety.webhook_configured ? 'Verified' : 'Not set'} />
            <Stat label="Webhook events 24 h" value={String(safety.events_24h)} />
            <Stat label="Refused attempts 24 h" value={String(safety.blocked_24h + safety.rejected_24h)} onPress={() => router.push('/admin-activity?group=wallet&days=1')} />
            <Stat label="Awaiting confirmation" value={String(safety.orders_waiting)} onPress={() => router.push('/admin-payments')} />
            <Stat label="Experts in bank cooling" value={String(safety.experts_in_cooling)} />
          </Stats>
          <Label>
            {safety.last_check
              ? `Last check ${new Date(safety.last_check.checked_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}: ${safety.last_check.integrity.ok ? 'books balance' : `${safety.last_check.integrity.problem_count} problem(s) found`}, ${safety.last_check.reconciliation.credited} missed payment(s) credited. Runs every 30 minutes.`
              : 'The automatic check runs every 30 minutes: it credits any payment whose confirmation went missing and proves every wallet against its ledger.'}
          </Label>
          {safety.last_check && !safety.last_check.integrity.ok && (
            <Card style={{ backgroundColor: C.goldSoft }}>
              {safety.last_check.integrity.problems.slice(0, 5).map((p, i) => (
                <Text key={i} style={{ fontSize: 13, color: C.ink }} onPress={p.user_id ? () => router.push(`/admin-user/${p.user_id}`) : undefined}>
                  {p.kind.replace(/_/g, ' ')}{p.user_id ? ` · customer #${p.user_id}` : ''}{p.order_id ? ` · ${p.order_id}` : ''}
                </Text>
              ))}
            </Card>
          )}
          <Label>Recharges {rupees(safety.limits.min_paise)} to {rupees(safety.limits.max_paise)}, at most {rupees(safety.limits.daily_cap_paise)} a day and {safety.limits.attempts_per_hour} attempts an hour per customer. Bank numbers are encrypted and masked; a changed account pauses payouts for {safety.cooling_hours} hours. Limits are in Settings.</Label>
        </Card>
      )}
      <H2>Payout requests</H2>
      {pending.length ? <Grid cols={2}>{pending.map(card)}</Grid> : <Empty icon="checkmark-done-outline" title="No payouts waiting" />}
      {done.length > 0 && (
        <>
          <H2>Payout history</H2>
          <Grid cols={2}>{done.map(card)}</Grid>
        </>
      )}
      <Label>Commission, GST, recharge packs and the minimum payout are set in Settings.</Label>
    </Screen>
  );
}

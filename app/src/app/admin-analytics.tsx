import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { Platform, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '@/components/text';

import { asNumber, BarChart, Delta, Kpi, RankBars, ShareBar } from '@/components/charts';
import { Button, Card, Chip, Columns, H2, Label, Loading, notify, Row, Screen, Stats } from '@/components/ui';
import { C } from '@/constants/theme';
import { api, API_URL, getToken, rupees } from '@/lib/api';

interface Summary {
  revenue_paise: number; commission_paise: number; expert_share_paise: number; sessions: number; requests: number; minutes: number;
  avg_session_paise: number; avg_minutes: number; active_customers: number; new_customers: number; recharge_paise: number; recharge_count: number;
  refunds: number; refund_paise: number; completion_rate: number; avg_rating: number; reviews: number;
}
interface Point { date: string; revenue_paise: number; sessions: number; minutes: number; requests: number; new_customers: number; recharge_paise: number }
interface Expert { id: number; name: string; requests: number; sessions: number; revenue_paise: number; minutes: number; missed: number; avg_rating: number; answer_rate: number }
interface Analytics {
  days: number; kind: string; bucket: 'day' | 'week'; summary: Summary; previous: Summary; series: Point[];
  by_kind: Record<'chat' | 'call', { sessions: number; revenue_paise: number; minutes: number; requests: number }>;
  funnel: { requested: number; ended: number; active: number; waiting: number; missed: number; rejected: number; cancelled: number };
  by_hour: number[]; by_weekday: number[]; weekday_labels: string[];
  top_experts: Expert[]; top_customers: { id: number; name: string; sessions: number; spend_paise: number; minutes: number }[];
  by_skill: { skill: string; sessions: number; revenue_paise: number; minutes: number }[];
  by_language: { language: string; sessions: number; revenue_paise: number }[];
  rating_histogram: number[];
  retention: { active: number; returning: number; first_time: number; returning_rate: number; repeat_rate: number; first_time_revenue_paise: number; returning_revenue_paise: number; sessions_per_customer: number };
  money: { wallet_liability_paise: number; customers_with_balance: number; payment_attempts: number; payments_paid: number; payment_success_rate: number; payments_failed: number; sms_count: number; sms_cost_paise: number };
  supply: { approved: number; online: number; with_sessions: number; pending: number };
}

const PERIODS: [number, string][] = [[7, '7 days'], [14, '14 days'], [30, '30 days'], [90, '90 days'], [180, '6 months'], [365, '1 year']];
const KINDS: [string, string][] = [['', 'All'], ['chat', 'Chat'], ['call', 'Call']];
type Metric = 'revenue_paise' | 'sessions' | 'requests' | 'minutes' | 'new_customers' | 'recharge_paise';
const METRICS: [Metric, string][] = [['revenue_paise', 'Revenue'], ['sessions', 'Sessions'], ['requests', 'Requests'], ['minutes', 'Minutes'], ['new_customers', 'New users'], ['recharge_paise', 'Recharges']];
const MONEY: Metric[] = ['revenue_paise', 'recharge_paise'];

const whole = (paise: number) => rupees(Math.round(paise / 100) * 100);
const money2 = (paise: number) => rupees(paise, 2);
const pct = (n: number) => `${n}%`;
const dayLabel = (iso: string, bucket: 'day' | 'week') => {
  const d = new Date(iso + 'T00:00:00');
  return bucket === 'week' ? d.toLocaleDateString([], { day: 'numeric', month: 'short' }) : String(d.getDate());
};
const dayHint = (iso: string, bucket: 'day' | 'week') => {
  const d = new Date(iso + 'T00:00:00');
  const text = d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
  return bucket === 'week' ? `Week of ${text}` : text;
};
const hourLabel = (h: number) => (h % 6 === 0 ? `${h === 0 ? 12 : h > 12 ? h - 12 : h}${h < 12 ? 'am' : 'pm'}` : '');
const hourHint = (h: number) => `${h === 0 ? 12 : h > 12 ? h - 12 : h}${h < 12 ? 'am' : 'pm'} – ${(h + 1) % 12 || 12}${h + 1 < 12 || h + 1 === 24 ? 'am' : 'pm'} IST`;

/**
 * The numbers behind the business for a chosen period, each against the period before it:
 * revenue and sessions over time, who sells, what sells, when people call and whether they come back.
 */
export default function AdminAnalytics() {
  const params = useLocalSearchParams<{ days?: string }>();
  const [days, setDays] = useState(Number(params.days) && PERIODS.some(([d]) => d === Number(params.days)) ? Number(params.days) : 30);
  const [kind, setKind] = useState('');
  const [metric, setMetric] = useState<Metric>('revenue_paise');
  const [data, setData] = useState<Analytics | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setBusy(true);
    try {
      setData(await api<Analytics>(`/admin/analytics?days=${days}&kind=${kind}`));
    } catch (e: any) {
      notify('Could not load analytics', e.message);
    } finally {
      setBusy(false);
    }
  }, [days, kind]);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const exportCsv = async () => {
    const url = `${API_URL}/admin/analytics.csv?days=${days}&kind=${kind}`;
    if (Platform.OS !== 'web') {
      notify('Export on the web portal', 'Open the admin portal in a browser to download the spreadsheet.');
      return;
    }
    try {
      const r = await fetch(url, { headers: { Authorization: `Bearer ${getToken() || ''}` } });
      if (!r.ok) throw new Error('Export failed');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(await r.blob());
      a.download = `astropower24-analytics-${days}d${kind ? `-${kind}` : ''}.csv`;
      a.click();
      URL.revokeObjectURL(a.href);
    } catch (e: any) {
      notify('Could not export', e.message);
    }
  };

  const s = data?.summary;
  const p = data?.previous;
  const vs = `vs previous ${days} days`;
  const fmt = MONEY.includes(metric) ? whole : asNumber;
  const trend = data ? data.series.map((pt) => ({ label: dayLabel(pt.date, data.bucket), hint: dayHint(pt.date, data.bucket), value: pt[metric] })) : [];
  const trendTotal = trend.reduce((sum, t) => sum + t.value, 0);

  return (
    <Screen tabs={false} edges={[]} onRefresh={load}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 8 }}>
        {PERIODS.map(([d, label]) => <Chip key={d} label={label} active={days === d} onPress={() => setDays(d)} />)}
      </ScrollView>
      <Row style={{ justifyContent: 'space-between' }}>
        <Row gap={8}>
          {KINDS.map(([k, label]) => <Chip key={k || 'all'} label={label} active={kind === k} onPress={() => setKind(k)} icon={k === 'chat' ? 'chatbubble' : k === 'call' ? 'call' : undefined} />)}
        </Row>
        {Platform.OS === 'web' && <Button small kind="outline" icon="download-outline" title="CSV" onPress={exportCsv} />}
      </Row>

      {!data && <Loading />}
      {data && s && p && (
        <>
          <Label>Each number is compared with the {days} days before it. Times are India Standard Time.{busy ? ' Updating…' : ''}</Label>

          <Stats>
            <Kpi dark label="Revenue" value={whole(s.revenue_paise)} now={s.revenue_paise} prev={p.revenue_paise} onPress={() => router.push('/admin/finance')} />
            <Kpi label="Platform commission" value={whole(s.commission_paise)} now={s.commission_paise} prev={p.commission_paise} />
            <Kpi label="Paid sessions" value={asNumber(s.sessions)} now={s.sessions} prev={p.sessions} onPress={() => router.push(`/admin/sessions?status=ended&days=${days}`)} />
            <Kpi label="Minutes consulted" value={asNumber(s.minutes)} now={s.minutes} prev={p.minutes} />
            <Kpi label="Avg per session" value={money2(s.avg_session_paise)} now={s.avg_session_paise} prev={p.avg_session_paise} />
            <Kpi label="Avg session length" value={`${s.avg_minutes} min`} now={s.avg_minutes} prev={p.avg_minutes} />
            <Kpi label="Active customers" value={asNumber(s.active_customers)} now={s.active_customers} prev={p.active_customers} />
            <Kpi label="New customers" value={asNumber(s.new_customers)} now={s.new_customers} prev={p.new_customers} onPress={() => router.push('/admin/users')} />
            <Kpi label={`Recharges · ${s.recharge_count}`} value={whole(s.recharge_paise)} now={s.recharge_paise} prev={p.recharge_paise} onPress={() => router.push('/admin-payments')} />
            <Kpi label={`Refunds · ${s.refunds}`} value={money2(s.refund_paise)} now={s.refund_paise} prev={p.refund_paise} goodWhenDown onPress={() => router.push('/admin/sessions?refunded=1')} />
            <Kpi label="Requests answered" value={pct(s.completion_rate)} now={s.completion_rate} prev={p.completion_rate} />
            <Kpi label={`Rating · ${s.reviews} reviews`} value={s.avg_rating ? `${s.avg_rating} ★` : '—'} now={s.avg_rating} prev={p.avg_rating} />
          </Stats>

          <Card>
            <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
              <View style={{ flex: 1 }}>
                <H2>Trend</H2>
                <Row gap={6} style={{ flexWrap: 'wrap' }}>
                  <Label>{data.bucket === 'week' ? 'Per week' : 'Per day'} · total {fmt(trendTotal)} ·</Label>
                  <Delta now={s[metric]} prev={p[metric]} suffix={` ${vs}`} />
                </Row>
              </View>
            </Row>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 8 }}>
              {METRICS.map(([m, label]) => <Chip key={m} label={label} active={metric === m} onPress={() => setMetric(m)} />)}
            </ScrollView>
            <BarChart data={trend} format={fmt} height={170} color={MONEY.includes(metric) ? C.gold : C.royal} />
          </Card>

          <Columns>
            <Card>
              <H2>Where requests end up</H2>
              <ShareBar parts={[
                { label: 'Completed', value: data.funnel.ended, color: C.green },
                { label: 'In progress', value: data.funnel.active + data.funnel.waiting, color: C.gold },
                { label: 'Missed', value: data.funnel.missed, color: C.orange },
                { label: 'Rejected', value: data.funnel.rejected, color: C.red },
                { label: 'Cancelled', value: data.funnel.cancelled, color: C.faint },
              ]} />
              <Label>{data.funnel.requested} requests. Missed and rejected requests are lost sales: an expert who is online but not answering.</Label>
            </Card>
            <Card>
              <H2>Chat vs call</H2>
              <ShareBar format={whole} parts={[
                { label: 'Chat', value: data.by_kind.chat.revenue_paise, color: C.royal },
                { label: 'Call', value: data.by_kind.call.revenue_paise, color: C.gold },
              ]} />
              <Row style={{ justifyContent: 'space-between' }}>
                <Label>Chat · {data.by_kind.chat.sessions} sessions · {data.by_kind.chat.minutes} min</Label>
                <Label>Call · {data.by_kind.call.sessions} sessions · {data.by_kind.call.minutes} min</Label>
              </Row>
            </Card>
          </Columns>

          <Columns>
            <Card>
              <H2>Busiest hours</H2>
              <Label>Requests by hour of day. Make sure experts are online at the peaks.</Label>
              <BarChart data={data.by_hour.map((v, h) => ({ label: hourLabel(h), hint: hourHint(h), value: v }))} labelEvery={6} height={120} color={C.royal} />
            </Card>
            <Card>
              <H2>Busiest days</H2>
              <Label>Requests by weekday.</Label>
              <BarChart data={data.by_weekday.map((v, i) => ({ label: data.weekday_labels[i], value: v }))} labelEvery={1} height={120} color={C.royal} />
            </Card>
          </Columns>

          <Columns>
            <Card>
              <H2>Top experts by revenue</H2>
              <RankBars format={whole} rows={data.top_experts.map((e) => ({
                key: e.id, label: e.name, value: e.revenue_paise, onPress: () => router.push(`/admin-expert/${e.id}`),
                sub: `${e.sessions} sessions · ${e.minutes} min · answers ${e.answer_rate}%${e.avg_rating ? ` · ${e.avg_rating} ★` : ''}`,
              }))} />
              <Label>{data.supply.with_sessions} of {data.supply.approved} approved experts took a session · {data.supply.online} online now · {data.supply.pending} awaiting approval.</Label>
            </Card>
            <View style={{ gap: 16 }}>
              <Card>
                <H2>Revenue by speciality</H2>
                <RankBars format={whole} color={C.royal} rows={data.by_skill.map((k) => ({ key: k.skill, label: k.skill, value: k.revenue_paise, sub: `${k.sessions} sessions · ${k.minutes} min` }))} />
              </Card>
              <Card>
                <H2>Revenue by language</H2>
                <RankBars format={whole} color={C.orange} rows={data.by_language.map((l) => ({ key: l.language, label: l.language, value: l.revenue_paise, sub: `${l.sessions} sessions` }))} />
              </Card>
            </View>
          </Columns>

          <Columns>
            <Card>
              <H2>Customers</H2>
              <Stats perRow={2}>
                <Kpi label="Came back from before" value={pct(data.retention.returning_rate)}>
                  <Text style={styles.small}>{data.retention.returning} of {data.retention.active} active</Text>
                </Kpi>
                <Kpi label="Took 2+ sessions" value={pct(data.retention.repeat_rate)}>
                  <Text style={styles.small}>{data.retention.sessions_per_customer} sessions each</Text>
                </Kpi>
                <Kpi label="Revenue from first-timers" value={whole(data.retention.first_time_revenue_paise)}>
                  <Text style={styles.small}>{data.retention.first_time} new buyers</Text>
                </Kpi>
                <Kpi label="Revenue from returning" value={whole(data.retention.returning_revenue_paise)}>
                  <Text style={styles.small}>{data.retention.returning} returning buyers</Text>
                </Kpi>
              </Stats>
              <H2>Top spenders</H2>
              <RankBars format={whole} rows={data.top_customers.map((u) => ({
                key: u.id, label: u.name, value: u.spend_paise, sub: `${u.sessions} sessions · ${u.minutes} min`, onPress: () => router.push(`/admin-user/${u.id}`),
              }))} />
            </Card>
            <View style={{ gap: 16 }}>
              <Card>
                <H2>Ratings</H2>
                <RankBars color={C.green} rows={[5, 4, 3, 2, 1].map((star) => ({ key: star, label: `${star} ★`, value: data.rating_histogram[star - 1] }))} empty="No reviews in this period" />
              </Card>
              <Card>
                <H2>Money</H2>
                <Stats perRow={2}>
                  <Kpi label="Held in wallets" value={whole(data.money.wallet_liability_paise)} onPress={() => router.push('/admin/users?only=balance')}>
                    <Text style={styles.small}>{data.money.customers_with_balance} customers with balance</Text>
                  </Kpi>
                  <Kpi label="Payment success" value={data.money.payment_attempts ? pct(data.money.payment_success_rate) : '—'} onPress={() => router.push('/admin-payments')}>
                    <Text style={styles.small}>{data.money.payments_paid} paid · {data.money.payments_failed} failed</Text>
                  </Kpi>
                  <Kpi label="Paid to experts" value={whole(s.expert_share_paise)} onPress={() => router.push('/admin/finance')}>
                    <Text style={styles.small}>{s.revenue_paise ? Math.round((s.expert_share_paise / s.revenue_paise) * 100) : 0}% of revenue</Text>
                  </Kpi>
                  <Kpi label="OTP SMS cost" value={money2(data.money.sms_cost_paise)}>
                    <Text style={styles.small}>{data.money.sms_count} messages</Text>
                  </Kpi>
                </Stats>
              </Card>
            </View>
          </Columns>
          <Label>Revenue counts finished sessions that were not refunded, by the day they were requested. Held in wallets is money customers have paid but not yet spent; it is owed to them, not income.</Label>
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  small: { fontSize: 12, color: C.muted, fontWeight: '500' },
});

import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';

import { ActivityLine, Entry } from '@/components/activity';
import { BarChart, Delta } from '@/components/charts';
import { Brand, Button, Card, H1, H2, Label, Row, Screen, Stat, Stats } from '@/components/ui';
import { C } from '@/constants/theme';
import { api, rupees } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useWide } from '@/lib/layout';

export default function Overview() {
  const { signOut } = useAuth();
  const wide = useWide();
  const [s, setS] = useState<any>(null);
  const [trend, setTrend] = useState<any>(null);
  const [latest, setLatest] = useState<Entry[]>([]);
  const load = useCallback(() => {
    api('/admin/stats').then(setS).catch(() => {});
    api('/admin/analytics?days=14').then(setTrend).catch(() => {});
    api<{ rows: Entry[] }>('/admin/activity?days=7&limit=6').then((f) => setLatest(f.rows)).catch(() => {});
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  return (
    <Screen onRefresh={load}>
      {!wide && (
        <Row style={{ justifyContent: 'space-between' }}>
          <Brand />
          <Button small kind="outline" title="Sign out" onPress={signOut} />
        </Row>
      )}
      <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap', rowGap: 8 }}>
        <H1>Operations overview</H1>
        <Row gap={8} style={{ flexWrap: 'wrap', rowGap: 8, maxWidth: '100%' }}>
          <Button small kind="outline" icon="list" title="Activity" onPress={() => router.push('/admin-activity')} />
          <Button small icon="analytics" title="Analytics" onPress={() => router.push('/admin-analytics')} />
          <Button small kind="outline" icon="receipt-outline" title="Revenue" onPress={() => router.push('/admin-revenue' as never)} />
        </Row>
      </Row>
      {s && (
        <>
          <Stats>
            <Stat dark label="Live sessions" value={String(s.live_sessions)} onPress={() => router.push('/admin/sessions')} />
            <Stat label="Experts online" value={`${s.astrologers_online} / ${s.astrologers_approved}`} onPress={() => router.push('/admin/astrologers?status=approved')} />
            <Stat label="Pending approvals" value={String(s.astrologers_pending)} onPress={() => router.push('/admin/astrologers?status=pending')} />
            <Stat label="Customers" value={String(s.customers)} onPress={() => router.push('/admin/users')} />
          </Stats>
          <H2>Revenue</H2>
          <Stats>
            <Stat label="Sales today" value={rupees(Math.round(s.revenue_today_paise / 100) * 100)} onPress={() => router.push('/admin/sessions?status=ended')} />
            <Stat label="Sales 7 days" value={rupees(Math.round(s.revenue_week_paise / 100) * 100)} onPress={() => router.push('/admin/finance')} />
            <Stat label="Commission 7 days" value={rupees(Math.round(s.commission_week_paise / 100) * 100)} onPress={() => router.push('/admin/finance')} />
            <Stat label="Recharges 7 days" value={rupees(Math.round(s.recharges_week_paise / 100) * 100)} onPress={() => router.push('/admin-payments')} />
          </Stats>
          {trend && (
            <Card onPress={() => router.push('/admin-analytics?days=14')}>
              <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap', rowGap: 4 }}>
                <H2>Revenue, last 14 days</H2>
                <Delta now={trend.summary.revenue_paise} prev={trend.previous.revenue_paise} suffix=" vs the 14 before" />
              </Row>
              <BarChart height={90} color={C.gold} format={(n) => rupees(Math.round(n / 100) * 100)}
                data={trend.series.map((pt: any) => ({ label: String(new Date(pt.date + 'T00:00:00').getDate()), value: pt.revenue_paise,
                  hint: new Date(pt.date + 'T00:00:00').toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' }) }))} />
              <Label>{trend.summary.sessions} paid sessions · {trend.summary.active_customers} customers · {trend.summary.completion_rate}% of requests answered. Tap for the full picture.</Label>
            </Card>
          )}
          {latest.length > 0 && (
            <>
              <Row style={{ justifyContent: 'space-between' }}>
                <H2>Happening now</H2>
                <Button small kind="ghost" title="Full log" onPress={() => router.push('/admin-activity')} />
              </Row>
              <Card style={{ paddingVertical: 4, gap: 0 }}>
                {latest.map((e, i) => <ActivityLine key={e.id} e={e} first={i === 0} compact />)}
              </Card>
            </>
          )}
          <H2>Needs attention</H2>
          <Stats>
            <Stat label="Open tickets" value={String(s.open_tickets)} onPress={() => router.push('/admin/support')} />
            <Stat label="Payout requests" value={String(s.pending_payouts)} onPress={() => router.push('/admin/finance')} />
            <Stat label="Security alarms" value={String(s.security_alarms_open ?? 0)} onPress={() => router.push('/admin-security')} />
          </Stats>
          <Stats>
            <Stat dark={(s.sos_open ?? 0) > 0} label="SOS alerts open" value={String(s.sos_open ?? 0)} onPress={() => router.push('/admin-safety' as never)} />
            <Stat label="Safety reports open" value={String(s.safety_open ?? 0)} onPress={() => router.push('/admin-safety' as never)} />
          </Stats>
          <H2>Login messages</H2>
          <Stats>
            <Stat label="OTP SMS today" value={`${s.sms_today} · ${rupees(s.sms_today_cost_paise, 2)}`} onPress={() => router.push('/admin/settings')} />
            <Stat label="OTP SMS 30 days" value={`${s.sms_month} · ${rupees(s.sms_month_cost_paise, 2)}`} onPress={() => router.push('/admin/settings')} />
            <Stat label="OTP emails 30 days" value={String(s.email_month)} onPress={() => router.push('/admin/settings')} />
          </Stats>
        </>
      )}
    </Screen>
  );
}

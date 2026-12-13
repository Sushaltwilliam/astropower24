import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from '@/components/text';

import { Button, Card, Columns, H2, Ionicons, Label, notify, P, Row, Screen, Stat, Stats } from '@/components/ui';
import { C } from '@/constants/theme';
import { api } from '@/lib/api';
import { useSensitiveScreen } from '@/lib/protect';

interface Alarm {
  id: number; kind: string; title: string; count: number; threshold: number;
  detail: { window_minutes?: number; samples?: { path: string; status: number }[] };
  opened_at: string; last_seen_at: string; resolved_at: string | null; note: string;
}
interface Overview {
  alarms: Alarm[]; recent: Alarm[];
  metrics: Record<string, number>;
  recent_errors: { path: string; status: number; ago_seconds: number }[];
  rules: { kind: string; title: string; threshold: number; window_minutes: number }[];
  posture: { score: number; passed: number; total: number; items: { key: string; label: string; ok: boolean; detail: string; fix: string }[] };
  audit_chain: { ok: boolean; checked: number; sealed?: number; unsealed?: number; broken_at?: number; checked_at: string } | null;
  last_tick: { checked_at: string } | null;
}
const when = (iso: string) => new Date(iso).toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

/** Security centre: watchdog alarms, live error and throttle counters, the posture checklist and the sealed activity log. */
export default function AdminSecurity() {
  useSensitiveScreen('admin-security');
  const [o, setO] = useState<Overview | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => api<Overview>('/admin/security').then(setO).catch((e) => notify(e.message)), []);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const check = async () => {
    setBusy(true);
    try {
      const r = await api('/admin/security/check', { method: 'POST' });
      notify(r.audit_chain.ok ? 'Checks complete' : 'Activity log chain is broken',
        `${r.sealed} log entries sealed · ${r.tick.opened.length} new alarm${r.tick.opened.length === 1 ? '' : 's'} · posture ${r.posture.score}%`);
      load();
    } catch (e: any) {
      notify('Check failed', e.message);
    } finally {
      setBusy(false);
    }
  };
  const resolve = async (a: Alarm) => {
    try { await api(`/admin/security/alarms/${a.id}/resolve`, { method: 'POST' }); load(); } catch (e: any) { notify(e.message); }
  };

  if (!o) return <Screen tabs={false} edges={[]}><Label>Loading…</Label></Screen>;
  const m = o.metrics;
  const chain = o.audit_chain;
  const p = o.posture;
  const scoreColor = p.score >= 80 ? C.green : p.score >= 50 ? C.orange : C.red;

  return (
    <Screen tabs={false} edges={[]} onRefresh={load}>
      <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap', rowGap: 6 }}>
        <Label>{o.last_tick ? `Watchdog last ran ${when(o.last_tick.checked_at)} · runs every minute` : 'The watchdog runs every minute'}</Label>
        <Button small kind="outline" icon="shield-checkmark-outline" title={busy ? 'Checking…' : 'Run checks now'} onPress={check} disabled={busy} />
      </Row>

      {o.alarms.length ? o.alarms.map((a) => (
        <Card key={a.id} style={{ borderColor: C.red }}>
          <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <Row gap={10} style={{ flex: 1, alignItems: 'flex-start' }}>
              <View style={[styles.icon, { backgroundColor: C.red + '1A' }]}><Ionicons name="alert-circle" size={20} color={C.red} /></View>
              <View style={{ flex: 1 }}>
                <Text style={styles.title}>{a.title}</Text>
                <Label>{a.count} in {a.detail.window_minutes} min (threshold {a.threshold}) · since {when(a.opened_at)}</Label>
                {a.detail.samples?.length ? <Label>{a.detail.samples.map((s) => `${s.status} ${s.path}`).join(' · ')}</Label> : null}
              </View>
            </Row>
            <Button small kind="ghost" title="Resolve" onPress={() => resolve(a)} />
          </Row>
        </Card>
      )) : (
        <Card style={{ borderColor: C.green }}>
          <Row gap={10}><Ionicons name="checkmark-circle" size={22} color={C.green} /><Text style={styles.title}>No open alarms</Text></Row>
          <Label>{o.rules.map((r) => `${r.title}: ${r.threshold} in ${r.window_minutes} min`).join(' · ')}</Label>
        </Card>
      )}

      <Columns>
        <View style={{ gap: 16 }}>
          <Card>
            <Row style={{ justifyContent: 'space-between' }}>
              <H2>Security posture</H2>
              <Text style={[styles.score, { color: scoreColor }]}>{p.score}%</Text>
            </Row>
            <Label>{p.passed} of {p.total} checks pass. These are the settings an auditor looks at first.</Label>
            {p.items.map((it) => (
              <Row key={it.key} gap={10} style={{ alignItems: 'flex-start' }}>
                <Ionicons name={it.ok ? 'checkmark-circle' : 'alert-circle'} size={18} color={it.ok ? C.green : C.orange} style={{ marginTop: 2 }} />
                <View style={{ flex: 1 }}>
                  <Text style={{ color: C.ink, fontSize: 15 }}>{it.label}</Text>
                  <Label>{it.ok ? it.detail : `${it.detail} · ${it.fix}`}</Label>
                </View>
              </Row>
            ))}
          </Card>
          <Card>
            <H2>Activity log integrity</H2>
            {chain ? (
              <>
                <Row gap={8} style={{ alignItems: 'flex-start' }}>
                  <Ionicons name={chain.ok ? 'lock-closed' : 'warning'} size={18} color={chain.ok ? C.green : C.red} />
                  <Text style={{ color: C.ink, fontSize: 15, flex: 1 }}>
                    {chain.ok ? `${(chain.sealed || 0).toLocaleString()} entries sealed and verified`
                      : `Chain broken at entry #${chain.broken_at}: an entry was changed or removed outside the app`}
                  </Text>
                </Row>
                <Label>Each entry carries the hash of the one before it and is sealed every 10 minutes.{chain.unsealed ? ` ${chain.unsealed} newer entries await sealing.` : ''} Checked {when(chain.checked_at)}.</Label>
              </>
            ) : <Label>Not checked yet. Run the checks to seal and verify the log.</Label>}
          </Card>
        </View>
        <View style={{ gap: 16 }}>
          <H2>Last 24 hours</H2>
          <Stats>
            <Stat label="Failed admin logins" value={String(m.failed_admin_logins_24h)} onPress={() => router.push('/admin-activity?group=signins&days=1')} />
            <Stat label="Login codes" value={String(m.login_codes_24h)} />
            <Stat label="Refused recharges" value={String(m.recharges_blocked_24h)} onPress={() => router.push('/admin-activity?group=wallet&days=1')} />
            <Stat label="Bad webhooks" value={String(m.webhook_rejected_24h)} />
            <Stat label="App crashes" value={String(m.crashes_24h)} onPress={() => router.push('/admin-activity?group=system&days=1')} />
            <Stat label="Bank changes" value={String(m.bank_changes_24h)} />
          </Stats>
          <H2>Right now</H2>
          <Stats>
            <Stat dark label="Errors, 5 min" value={String(m.errors_5m)} />
            <Stat label="Throttled, 5 min" value={String(m.throttled_5m)} />
            <Stat label="Errors, 1 hour" value={String(m.errors_1h)} />
            <Stat label="Throttled, 1 hour" value={String(m.throttled_1h)} />
          </Stats>
          {o.recent_errors.length > 0 && (
            <Card>
              <H2>Recent server errors</H2>
              {o.recent_errors.map((e, i) => <Label key={i}>{e.status} · {e.path} · {Math.round(e.ago_seconds / 60)} min ago</Label>)}
            </Card>
          )}
          {o.recent.length > 0 && (
            <Card>
              <H2>Resolved this week</H2>
              {o.recent.map((a) => <Label key={a.id}>{a.title} · {a.count} events · {when(a.opened_at)} · {a.note}</Label>)}
            </Card>
          )}
          <P muted>Payouts, refunds, wallet changes, account blocks, settings and identity data ask for the admin password again, at most every 10 minutes. Bank and ID numbers are encrypted and masked; every reveal is in the activity log.</P>
        </View>
      </Columns>
    </Screen>
  );
}

const styles = StyleSheet.create({
  icon: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 15, fontWeight: '600', color: C.ink },
  score: { fontSize: 24, fontWeight: '700' },
});

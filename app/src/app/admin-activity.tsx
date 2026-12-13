import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { Platform, ScrollView, StyleSheet, View } from 'react-native';

import { ActivityLine, Entry, Feed } from '@/components/activity';
import { BarChart } from '@/components/charts';
import { Button, Card, Chip, Empty, Field, H2, Label, notify, Row, Screen } from '@/components/ui';
import { C } from '@/constants/theme';
import { api, API_URL, getToken } from '@/lib/api';

/** Everything that happened on the platform, newest first: sign-ins, new accounts, every step of every
 *  consultation, recharges, experts going online, tickets and what the admins did. */

const GROUPS: [string, string][] = [['', 'Everything'], ['sessions', 'Sessions'], ['signins', 'Sign-ins'], ['accounts', 'Accounts'],
  ['wallet', 'Money'], ['experts', 'Experts'], ['support', 'Support'], ['admin', 'Admin'], ['system', 'Crashes']];
const PERIODS: [number, string][] = [[1, 'Today'], [7, '7 days'], [30, '30 days'], [90, '90 days'], [0, 'All time']];

function dayLabel(iso: string) {
  const d = new Date(iso); const today = new Date();
  const diff = Math.round((new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime() - new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()) / 86400000);
  if (diff === 0) return 'Today'; if (diff === 1) return 'Yesterday';
  return d.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'short', year: diff > 300 ? 'numeric' : undefined });
}

export default function AdminActivity() {
  const params = useLocalSearchParams<{ group?: string; days?: string; user_id?: string; astrologer_id?: string; consultation_id?: string; q?: string }>();
  const [group, setGroup] = useState(params.group ?? '');
  const [days, setDays] = useState(params.days !== undefined && PERIODS.some(([d]) => d === Number(params.days)) ? Number(params.days) : 7);
  const [q, setQ] = useState(params.q ?? '');
  const [typed, setTyped] = useState(params.q ?? '');
  const [feed, setFeed] = useState<Feed | null>(null);
  const [more, setMore] = useState<Entry[]>([]);
  const [busy, setBusy] = useState(false);
  const scope = { user_id: params.user_id, astrologer_id: params.astrologer_id, consultation_id: params.consultation_id };
  const scoped = Boolean(scope.user_id || scope.astrologer_id || scope.consultation_id);
  const scopeKey = `${scope.user_id ?? ''}/${scope.astrologer_id ?? ''}/${scope.consultation_id ?? ''}`;

  const query = useCallback((before?: number) => {
    const p = new URLSearchParams({ group, days: String(days), q, limit: '100' });
    if (scope.user_id) p.set('user_id', scope.user_id);
    if (scope.astrologer_id) p.set('astrologer_id', scope.astrologer_id);
    if (scope.consultation_id) p.set('consultation_id', scope.consultation_id);
    if (before) p.set('before', String(before));
    return api<Feed>(`/admin/activity?${p}`);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [group, days, q, scopeKey]);

  const load = useCallback(() => query().then((f) => { setFeed(f); setMore([]); }).catch(() => {}), [query]);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  // Search as you type, a beat after the last key.
  useEffect(() => { const t = setTimeout(() => setQ(typed.trim()), 350); return () => clearTimeout(t); }, [typed]);
  // The first page refreshes itself every few seconds while nothing older has been loaded, so the log is live.
  const paged = more.length > 0;
  const liveRef = useRef(load);
  useEffect(() => { liveRef.current = load; }, [load]);
  useFocusEffect(useCallback(() => {
    if (paged) return undefined;
    const t = setInterval(() => liveRef.current(), 8000);
    return () => clearInterval(t);
  }, [paged]));

  const loadMore = async () => {
    const last = (more.length ? more : feed?.rows || []).slice(-1)[0];
    if (!last || busy) return;
    setBusy(true);
    try {
      const f = await query(last.id);
      setMore((m) => [...m, ...f.rows]);
      setFeed((cur) => (cur ? { ...cur, next: f.next } : cur));
    } catch {} finally { setBusy(false); }
  };

  const exportCsv = async () => {
    const p = new URLSearchParams({ group, days: String(days), q });
    if (scope.user_id) p.set('user_id', scope.user_id);
    if (scope.astrologer_id) p.set('astrologer_id', scope.astrologer_id);
    if (scope.consultation_id) p.set('consultation_id', scope.consultation_id);
    if (Platform.OS !== 'web') { notify('Export on the web portal', 'Open the admin portal in a browser to download the spreadsheet.'); return; }
    try {
      const r = await fetch(`${API_URL}/admin/activity.csv?${p}`, { headers: { Authorization: `Bearer ${getToken() || ''}` } });
      if (!r.ok) throw new Error('Export failed');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(await r.blob());
      a.download = `astropower24-activity-${days ? `${days}d` : 'all'}${group ? `-${group}` : ''}.csv`;
      a.click();
      URL.revokeObjectURL(a.href);
    } catch (e: any) { notify('Could not export', e.message); }
  };

  const rows = [...(feed?.rows || []), ...more];
  const total = feed ? Object.values(feed.counts).reduce((a, b) => a + b, 0) : 0;
  const bars = (feed?.series || []).map((pt) => ({
    label: String(new Date(pt.date + 'T00:00:00').getDate()), value: pt.value,
    hint: new Date(pt.date + 'T00:00:00').toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' }),
  }));
  const periodName = PERIODS.find(([d]) => d === days)?.[1].toLowerCase();

  // Group the feed by day so a long list stays readable.
  const sections: { day: string; items: Entry[] }[] = [];
  for (const e of rows) {
    const day = dayLabel(e.created_at);
    const last = sections[sections.length - 1];
    if (last && last.day === day) last.items.push(e); else sections.push({ day, items: [e] });
  }

  return (
    <Screen tabs={false} edges={[]} onRefresh={load}>
      {scoped && (
        <Row style={{ justifyContent: 'space-between' }}>
          <Label>Showing only {scope.consultation_id ? `session #${scope.consultation_id}` : scope.astrologer_id ? 'this expert' : 'this customer'}</Label>
          <Button small kind="ghost" title="Show everything" onPress={() => router.replace('/admin-activity')} />
        </Row>
      )}
      <Field value={typed} onChangeText={setTyped} placeholder="Search a name, phone, email or event" />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 8 }}>
        {GROUPS.map(([k, label]) => {
          const n = k ? feed?.counts[k] || 0 : total;
          if (k && feed && !n && k !== group) return null;
          return <Chip key={k || 'all'} label={feed ? `${label} · ${n}` : label} active={group === k} onPress={() => setGroup(k)} />;
        })}
      </ScrollView>
      <Row style={{ justifyContent: 'space-between' }}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0, flexShrink: 1 }} contentContainerStyle={{ gap: 8 }}>
          {PERIODS.map(([d, label]) => <Chip key={d} label={label} active={days === d} onPress={() => setDays(d)} />)}
        </ScrollView>
        {Platform.OS === 'web' && <Button small kind="outline" icon="download-outline" title="CSV" onPress={exportCsv} />}
      </Row>

      {feed && days !== 1 && bars.length > 1 && (
        <Card>
          <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap', rowGap: 4 }}>
            <H2>{feed.total.toLocaleString()} events {periodName === 'all time' ? 'in all' : `in the last ${periodName}`}</H2>
            {!paged && <Row gap={5}><View style={styles.liveDot} /><Label>Live</Label></Row>}
          </Row>
          <BarChart height={80} color={C.royal} data={bars} />
          <Label>Per day, India time. Tap a bar to read it.</Label>
        </Card>
      )}

      {sections.length ? sections.map((sec, n) => (
        <Fragment key={`${n}-${sec.day}`}>
          <H2>{sec.day}</H2>
          <Card style={{ paddingVertical: 4, gap: 0 }}>
            {sec.items.map((e, i) => <ActivityLine key={e.id} e={e} first={i === 0} />)}
          </Card>
        </Fragment>
      )) : feed ? (
        <Empty icon="list-outline" title={q || group || scoped ? 'Nothing matches' : 'Nothing logged yet'}
          text="Sign-ins, new accounts, every consultation step, recharges and admin actions appear here as they happen." />
      ) : null}
      {feed?.next ? <Button kind="outline" title={busy ? 'Loading…' : 'Show older events'} onPress={loadMore} disabled={busy} /> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  liveDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: C.green },
});

import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import { Text } from '@/components/text';

import { Avatar, Badge, Button, Card, Chip, Columns, confirm, Empty, Field, H2, Label, notify, P, Row, Screen, Stars, Stat, Stats } from '@/components/ui';
import { C, STATUS_COLOR } from '@/constants/theme';
import { api, rupees } from '@/lib/api';
import { Astrologer, Consultation } from '@/lib/types';
import { useSensitiveScreen } from '@/lib/protect';
import { AdminAdsCard } from '@/components/admin-ads-card';
import { AdminTestimonialsCard } from '@/components/admin-testimonials-card';

type Detail = Astrologer & { joined_at: string; sessions: Consultation[]; payouts: { id: number; amount_paise: number; status: string; created_at: string }[] };

const when = (iso: string) => new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

async function openKyc(id: number) {
  try {
    // A short-lived signed link; asking for it needs the admin's password again (ID documents are sensitive).
    const { url } = await api<{ url: string }>(`/admin/astrologers/${id}/kyc-document/link`, { method: 'POST' });
    if (typeof window !== 'undefined' && (window as any).URL && typeof document !== 'undefined') {
      // Web: fetch the bytes and open them as a blob in a new tab.
      const res = await fetch(url);
      if (!res.ok) return notify('No document uploaded');
      window.open(URL.createObjectURL(await res.blob()), '_blank');
    } else {
      await WebBrowser.openBrowserAsync(url);
    }
  } catch (e: any) { notify('Could not open document', e.message); }
}

export default function AdminExpertDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  useSensitiveScreen('admin-expert');
  const [a, setA] = useState<Detail | null>(null);
  const [chat, setChat] = useState('');
  const [call, setCall] = useState('');
  const [bank, setBank] = useState<string | null>(null); // full account number, fetched only on request (audited)
  const [kyc, setKyc] = useState<string | null>(null); // full ID number, same rule

  const load = useCallback(async () => {
    try {
      const d = await api<Detail>(`/admin/astrologers/${id}`);
      setA(d);
      setChat(String(d.chat_rate_paise / 100));
      setCall(String(d.call_rate_paise / 100));
    } catch (e: any) { notify(e.message); }
  }, [id]);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const setStatus = (status: string, title: string, text: string) =>
    confirm(title, text, async () => {
      await api(`/admin/astrologers/${id}/status`, { body: { status } }).catch((e) => notify(e.message));
      load();
    }, title.replace('?', ''));

  const [syncing, setSyncing] = useState(false);
  const syncCallerDesk = async () => {
    setSyncing(true);
    try { setA(await api<Detail>(`/admin/astrologers/${id}/callerdesk-sync`, { method: 'POST' })); }
    catch (e: any) { notify(e.message); } finally { setSyncing(false); }
  };

  const saveRates = async () => {
    try {
      await api(`/admin/astrologers/${id}`, { method: 'PATCH', body: { chat_rate_paise: Math.round(+chat * 100), call_rate_paise: Math.round(+call * 100) } });
      notify('Rates updated');
      load();
    } catch (e: any) { notify(e.message); }
  };

  if (!a) return <Screen tabs={false} edges={[]}><P muted>Loading…</P></Screen>;
  const due = (a.earnings_paise || 0) - (a.paid_out_paise || 0);

  return (
    <Screen tabs={false} edges={[]} onRefresh={load}>
      <Card>
        <Row gap={16} style={{ alignItems: 'flex-start' }}>
          <Avatar uri={a.photo_url} name={a.display_name} size={72} online={a.is_online} />
          <View style={{ flex: 1, gap: 4 }}>
            <Row gap={8} style={{ flexWrap: 'wrap' }}>
              <Text style={styles.name}>{a.display_name}</Text>
              <Badge text={a.status || ''} color={STATUS_COLOR[a.status || ''] || C.muted} />
            </Row>
            <P muted>{[a.phone, a.email].filter(Boolean).join(' · ')} · joined {new Date(a.joined_at).toLocaleDateString([], { dateStyle: 'medium' })}</P>
            <Row gap={6}><Stars value={a.rating_avg} /><Label>{a.rating_count} reviews · {a.experience_years} yrs experience</Label></Row>
          </View>
        </Row>
        <Row style={{ flexWrap: 'wrap', gap: 8 }}>
          {a.skills.map((s) => <Chip key={s} label={s} />)}
          {a.languages.map((s) => <Chip key={s} label={s} icon="language" />)}
        </Row>
        {a.bio ? <P>{a.bio}</P> : null}
        <Row style={{ flexWrap: 'wrap' }}>
          {a.status !== 'approved' && (
            <Button small title="Approve" icon="checkmark" onPress={() => setStatus('approved', 'Approve this astrologer?', 'They can go online and take consultations right away.')} />
          )}
          {a.status === 'pending' && (
            <Button small kind="outline" title="Reject" onPress={() => setStatus('rejected', 'Reject this application?', 'They will be asked to update their details and resubmit.')} />
          )}
          {a.status === 'approved' && (
            <Button small kind="danger" title="Suspend" icon="ban" onPress={() => setStatus('suspended', 'Suspend this astrologer?', 'They go offline and can’t take consultations until reinstated.')} />
          )}
          <Button small kind="outline" icon="list" title="Activity" onPress={() => router.push(`/admin-activity?astrologer_id=${a.id}&days=0`)} />
        </Row>
      </Card>

      <Stats>
        <Stat dark label="Earned (lifetime)" value={rupees(a.earnings_paise || 0)} />
        <Stat label="Paid out" value={rupees(a.paid_out_paise || 0)} />
        <Stat label="Balance due" value={rupees(due)} />
        <Stat label="Minutes served" value={String(a.total_minutes)} />
      </Stats>

      <Columns>
        <View style={{ gap: 16 }}>
          <Card>
            <H2>Identity verification</H2>
            <Row style={{ flexWrap: 'wrap' }}>
              <View style={styles.fact}><Label>ID type</Label><P>{a.kyc_id_type || '—'}</P></View>
              <View style={styles.fact}>
                <Label>ID number</Label>
                <P>{kyc || a.kyc_id_number || '—'}</P>
                {a.kyc_id_number && !kyc ? (
                  <Text style={{ color: C.royal, fontSize: 13, fontWeight: '600' }}
                    onPress={() => api<{ kyc_id_number: string }>(`/admin/astrologers/${a.id}/kyc-number`).then((r) => setKyc(r.kyc_id_number)).catch((e) => notify(e.message))}>Show</Text>
                ) : null}
              </View>
            </Row>
            <Button small kind="ghost" title={a.has_kyc_document ? 'View ID document' : 'No ID document uploaded'} icon="document"
              disabled={!a.has_kyc_document} onPress={() => openKyc(a.id)} />
          </Card>
          <Card>
            <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap', rowGap: 6 }}>
              <H2>Bank account</H2>
              {a.bank_recently_changed && <Badge text="changed in the last 48 h · payouts paused" color={C.orange} />}
            </Row>
            <Row style={{ flexWrap: 'wrap' }}>
              <View style={styles.fact}><Label>Account number</Label><P>{bank || a.bank_account || '—'}</P></View>
              <View style={styles.fact}><Label>IFSC</Label><P>{a.bank_ifsc || '—'}</P></View>
            </Row>
            {a.bank_account && !bank ? (
              <Button small kind="ghost" icon="eye-outline" title="Show full number"
                onPress={() => api<{ bank_account: string }>(`/admin/astrologers/${a.id}/bank`).then((r) => setBank(r.bank_account)).catch((e) => notify(e.message))} />
            ) : null}
            <Label>Stored encrypted. Every look at the full number is written to the activity log.</Label>
          </Card>
          {a.callerdesk_state !== undefined && (
            <Card>
              <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap', rowGap: 6 }}>
                <H2>Phone calls</H2>
                <Badge text={callerDeskLabel(a.callerdesk_state)} color={a.callerdesk_state === 'active' ? C.green : a.callerdesk_state.startsWith('error') ? C.red : C.muted} />
              </Row>
              <P muted>{a.callerdesk_state.startsWith('error') ? a.callerdesk_state.replace(/^error: /, '')
                : 'Approved astrologers are added to CallerDesk automatically, so their phone can be rung for calls. Suspending them switches this off.'}</P>
              {a.callerdesk_member_id ? <Label>CallerDesk member ID {a.callerdesk_member_id}</Label> : null}
              <Button small kind="outline" icon="refresh" title={a.callerdesk_state === 'active' ? 'Check again' : 'Retry'} loading={syncing} onPress={syncCallerDesk} />
            </Card>
          )}
          <Card>
            <H2>Per-minute rates</H2>
            <Row style={{ alignItems: 'flex-start' }}>
              <View style={{ flex: 1 }}><Field label="Chat (₹/min)" value={chat} onChangeText={setChat} keyboardType="decimal-pad" /></View>
              <View style={{ flex: 1 }}><Field label="Call (₹/min)" value={call} onChangeText={setCall} keyboardType="decimal-pad" /></View>
            </Row>
            <Button kind="dark" title="Save rates" onPress={saveRates} />
          </Card>
          <AdminAdsCard astrologerId={Number(id)} />
          <AdminTestimonialsCard astrologerId={Number(id)} />
        </View>

        <View style={{ gap: 16 }}>
          <H2>Recent consultations</H2>
          {a.sessions.length ? (
            <Card style={{ paddingVertical: 4, gap: 0 }}>
              {a.sessions.map((s, i) => (
                <Row key={s.id} style={[styles.line, i > 0 && styles.border]}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.lineTitle} onPress={() => router.push(`/consult/${s.id}`)}>#{s.id} · {s.customer.name}</Text>
                    <Label>{s.kind === 'call' ? 'Call' : 'Chat'} · {when(s.requested_at)}</Label>
                  </View>
                  <View style={{ alignItems: 'flex-end', gap: 4 }}>
                    <Badge text={s.refunded ? 'refunded' : s.status} color={STATUS_COLOR[s.status]} />
                    {s.status === 'ended' && <Label>{s.billed_minutes} min · {rupees(s.astrologer_share_paise || 0)}</Label>}
                  </View>
                </Row>
              ))}
            </Card>
          ) : <Empty icon="chatbubbles-outline" title="No consultations yet" />}

          <H2>Payouts</H2>
          {a.payouts.length ? (
            <Card style={{ paddingVertical: 4, gap: 0 }}>
              {a.payouts.map((p, i) => (
                <Row key={p.id} style={[styles.line, i > 0 && styles.border, { justifyContent: 'space-between' }]}>
                  <View><Text style={styles.lineTitle}>{rupees(p.amount_paise, 2)}</Text><Label>{when(p.created_at)}</Label></View>
                  <Badge text={p.status} color={STATUS_COLOR[p.status] || C.muted} />
                </Row>
              ))}
            </Card>
          ) : <Empty icon="cash-outline" title="No payouts yet" />}
        </View>
      </Columns>
    </Screen>
  );
}

const styles = StyleSheet.create({
  name: { fontSize: 24, fontWeight: '700', color: C.ink, letterSpacing: -0.5 },
  fact: { minWidth: 140, flex: 1, gap: 2 },
  line: { paddingVertical: 12 },
  border: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line },
  lineTitle: { fontSize: 15, fontWeight: '600', color: C.ink },
});

function callerDeskLabel(state: string) {
  if (state === 'active') return 'CallerDesk agent: active';
  if (state === 'inactive') return 'CallerDesk agent: off';
  if (state.startsWith('skipped')) return 'Not added (test mode)';
  if (state.startsWith('error')) return 'CallerDesk setup failed';
  return 'Not set up yet';
}

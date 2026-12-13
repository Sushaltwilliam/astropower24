import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { formatBirthTime } from '@/components/birth-time';
import { useCallback, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from '@/components/text';

import { Avatar, Badge, Button, Card, Columns, confirm, Empty, Field, H2, Label, notify, P, Row, Screen, Stat, Stats } from '@/components/ui';
import { C, STATUS_COLOR } from '@/constants/theme';
import { api, rupees } from '@/lib/api';
import { Consultation, User } from '@/lib/types';

interface Txn { id: number; amount_paise: number; kind: string; description: string; created_at: string }
type Detail = User & { is_blocked: boolean; created_at: string; transactions: Txn[]; sessions: Consultation[] };

const when = (iso: string) => new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

export default function AdminUserDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [u, setU] = useState<Detail | null>(null);
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => api<Detail>(`/admin/users/${id}`).then(setU).catch((e) => notify(e.message)), [id]);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const adjust = async () => {
    setBusy(true);
    try {
      await api(`/admin/users/${id}/wallet-adjust`, { body: { amount_paise: Math.round(Number(amount) * 100), reason } });
      setAmount('');
      setReason('');
      notify('Wallet updated');
      load();
    } catch (e: any) {
      notify('Not adjusted', e.message);
    } finally {
      setBusy(false);
    }
  };

  const toggleBlock = () => {
    if (!u) return;
    const block = !u.is_blocked;
    confirm(block ? 'Block this account?' : 'Unblock this account?',
      block ? 'They will be signed out and can’t start new consultations.' : 'They will be able to sign in again.',
      async () => {
        await api(`/admin/users/${id}/block`, { body: { blocked: block } }).catch((e) => notify(e.message));
        load();
      }, block ? 'Block' : 'Unblock');
  };

  if (!u) return <Screen tabs={false} edges={[]}><P muted>Loading…</P></Screen>;
  const spent = u.sessions.filter((s) => s.status === 'ended' && !s.refunded).reduce((t, s) => t + s.amount_paise, 0);

  return (
    <Screen tabs={false} edges={[]} onRefresh={load}>
      <Card>
        <Row gap={14}>
          <Avatar name={u.name} size={60} />
          <View style={{ flex: 1 }}>
            <Row gap={8}>
              <Text style={styles.name}>{u.name || 'Unnamed customer'}</Text>
              {u.is_blocked && <Badge text="blocked" color={C.red} />}
            </Row>
            <P muted>{[u.phone, u.email].filter(Boolean).join(' · ')}</P>
            <Label>Joined {new Date(u.created_at).toLocaleDateString([], { dateStyle: 'medium' })}</Label>
          </View>
          <Button small kind="outline" icon="list" title="Activity" onPress={() => router.push(`/admin-activity?user_id=${u.id}&days=0`)} />
        </Row>
        <Row style={{ flexWrap: 'wrap' }}>
          <View style={styles.fact}><Label>Born</Label><P>{u.birth_date || '—'} {u.birth_date ? formatBirthTime(u.birth_time, 'time not known') : ''}</P></View>
          <View style={styles.fact}><Label>Place of birth</Label><P>{u.birth_place || '—'}</P></View>
          <View style={styles.fact}><Label>Gender</Label><P>{u.gender ? u.gender[0].toUpperCase() + u.gender.slice(1) : '—'}</P></View>
        </Row>
      </Card>

      <Stats>
        <Stat dark label="Wallet balance" value={rupees(u.wallet_paise)} />
        <Stat label="Consultations" value={String(u.sessions.length)} />
        <Stat label="Spent" value={rupees(spent)} />
      </Stats>

      <Columns>
        <View style={{ gap: 16 }}>
          <Card>
            <H2>Adjust wallet</H2>
            <P muted>Add credit with a positive amount, or take it back with a negative one. The reason is saved in the activity log.</P>
            <Row style={{ alignItems: 'flex-start', flexWrap: 'wrap' }}>
              <View style={{ width: 130 }}><Field label="Amount (₹)" value={amount} onChangeText={setAmount} placeholder="100 or -50" /></View>
              <View style={{ flex: 1, minWidth: 170 }}><Field label="Reason" value={reason} onChangeText={setReason} placeholder="Goodwill credit" /></View>
            </Row>
            <Button kind="dark" title="Adjust wallet" icon="wallet" onPress={adjust} loading={busy} disabled={!amount || !reason.trim()} />
          </Card>
          <Card>
            <H2>Account</H2>
            <P muted>{u.is_blocked ? 'This account is blocked.' : 'Blocking signs the customer out and stops new consultations.'}</P>
            <Button kind={u.is_blocked ? 'ghost' : 'danger'} title={u.is_blocked ? 'Unblock account' : 'Block account'}
              icon={u.is_blocked ? 'lock-open' : 'ban'} onPress={toggleBlock} />
          </Card>
        </View>

        <View style={{ gap: 16 }}>
          <H2>Consultations</H2>
          {u.sessions.length ? (
            <Card style={{ paddingVertical: 4, gap: 0 }}>
              {u.sessions.map((s, i) => (
                <Row key={s.id} style={[styles.line, i > 0 && styles.border]}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.lineTitle} onPress={() => router.push(`/consult/${s.id}`)}>#{s.id} · {s.astrologer.display_name}</Text>
                    <Label>{s.kind === 'call' ? 'Call' : 'Chat'} · {when(s.requested_at)}</Label>
                  </View>
                  <View style={{ alignItems: 'flex-end', gap: 4 }}>
                    <Badge text={s.refunded ? 'refunded' : s.status} color={STATUS_COLOR[s.status]} />
                    {s.status === 'ended' && <Label>{s.billed_minutes} min · {rupees(s.amount_paise)}</Label>}
                  </View>
                </Row>
              ))}
            </Card>
          ) : <Empty icon="chatbubbles-outline" title="No consultations yet" />}

          <H2>Wallet transactions</H2>
          {u.transactions.length ? (
            <Card style={{ paddingVertical: 4, gap: 0 }}>
              {u.transactions.map((t, i) => (
                <Row key={t.id} style={[styles.line, i > 0 && styles.border]}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.lineTitle} numberOfLines={1}>{t.description}</Text>
                    <Label>{when(t.created_at)}</Label>
                  </View>
                  <Text style={{ fontWeight: '700', color: t.amount_paise > 0 ? C.green : C.ink }}>
                    {t.amount_paise > 0 ? '+' : '−'}{rupees(Math.abs(t.amount_paise), 2)}
                  </Text>
                </Row>
              ))}
            </Card>
          ) : <Empty icon="receipt-outline" title="No transactions yet" />}
        </View>
      </Columns>
    </Screen>
  );
}

const styles = StyleSheet.create({
  name: { fontSize: 24, fontWeight: '700', color: C.ink, letterSpacing: -0.4 },
  fact: { minWidth: 140, flex: 1, gap: 2 },
  line: { paddingVertical: 12 },
  border: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line },
  lineTitle: { fontSize: 15, fontWeight: '600', color: C.ink },
});

import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { View } from 'react-native';
import { Text } from '@/components/text';

import { Badge, Button, Card, confirm, Field, Grid, H1, Label, notify, P, Row, Screen } from '@/components/ui';
import { C, STATUS_COLOR } from '@/constants/theme';
import { api, rupees } from '@/lib/api';

interface Ticket { id: number; subject: string; message: string; status: string; admin_reply: string; consultation_id: number | null;
  refund_requested: boolean; consultation: { amount_paise: number; refunded: boolean; astrologer: string } | null;
  user: { name: string; phone: string; role: string }; created_at: string }

/** One-tap refund for a customer's refund request: refunds the session, then answers and resolves the ticket. */
function RefundButton({ t, onDone }: { t: Ticket; onDone: () => void }) {
  const amount = rupees(t.consultation!.amount_paise);
  const refund = () => confirm(`Refund ${amount}?`, `The amount goes back to the customer's wallet and the ticket is resolved.`, async () => {
    try {
      await api(`/admin/consultations/${t.consultation_id}/refund`, { body: { note: `Refund request #${t.id}` } });
      await api(`/admin/tickets/${t.id}/reply`, { body: { reply: `We've refunded ${amount} to your wallet.`, resolve: true } });
    } catch (e: any) {
      notify('Refund failed', e.message);
    }
    onDone();
  }, 'Refund');
  return <Button small kind="dark" icon="return-down-back" title={`Refund ${amount}`} onPress={refund} />;
}

function Reply({ t, onDone }: { t: Ticket; onDone: () => void }) {
  const [text, setText] = useState(t.admin_reply);
  const send = async () => {
    await api(`/admin/tickets/${t.id}/reply`, { body: { reply: text, resolve: true } }).catch((e) => notify(e.message));
    onDone();
  };
  return (
    <>
      <Field value={text} onChangeText={setText} placeholder="Reply to the user" multiline />
      <Button small title="Reply & resolve" onPress={send} disabled={!text} />
    </>
  );
}

export default function AdminSupport() {
  const [rows, setRows] = useState<Ticket[]>([]);
  const load = useCallback(() => api<Ticket[]>('/admin/tickets').then(setRows).catch(() => {}), []);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  return (
    <Screen onRefresh={load}>
      <H1>Support tickets</H1>
      <Grid cols={2}>
        {rows.map((t) => (
          <Card key={t.id}>
            <Row style={{ justifyContent: 'space-between' }}>
              <View style={{ flex: 1 }}>
                <Text style={{ fontWeight: '700', color: C.ink }}>{t.subject}</Text>
                <Label>{t.user.name || t.user.phone} ({t.user.role}){t.consultation_id ? ` · session #${t.consultation_id}` : ''} · {new Date(t.created_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</Label>
              </View>
              <Badge text={t.status} color={STATUS_COLOR[t.status]} />
            </Row>
            {t.refund_requested || t.consultation ? (
              <Row style={{ flexWrap: 'wrap', gap: 8 }}>
                {t.refund_requested && <Badge text="Refund requested" color={C.red} />}
                {t.consultation?.refunded && <Badge text="Refunded" color={C.green} />}
                {t.consultation && <Label>{rupees(t.consultation.amount_paise)} session with {t.consultation.astrologer}</Label>}
              </Row>
            ) : null}
            <P>{t.message}</P>
            {t.refund_requested && t.consultation && !t.consultation.refunded && t.consultation.amount_paise > 0 && <RefundButton t={t} onDone={load} />}
            {t.status === 'resolved' && t.admin_reply ? (
              <View style={{ backgroundColor: C.goldSoft, borderRadius: 12, padding: 12, gap: 2 }}>
                <Label>Your reply</Label>
                <P>{t.admin_reply}</P>
              </View>
            ) : <Reply t={t} onDone={load} />}
          </Card>
        ))}
      </Grid>
      {!rows.length && <P muted>No tickets.</P>}
    </Screen>
  );
}

import { useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Text } from '@/components/text';

import { Badge, Button, Card, Checkbox, Field, H2, Label, notify, P, Row, Screen } from '@/components/ui';
import { C, STATUS_COLOR } from '@/constants/theme';
import { api } from '@/lib/api';
import { StaySafe } from '@/components/stay-safe';
import { useT } from '@/lib/i18n';

interface Ticket { id: number; subject: string; message: string; status: string; admin_reply: string; created_at: string; consultation_id: number | null; refund_requested: boolean }

export default function Support() {
  const { consultation, refund: wantsRefund } = useLocalSearchParams<{ consultation?: string; refund?: string }>();
  const { t } = useT();
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [refund, setRefund] = useState(wantsRefund === '1');
  const [subject, setSubject] = useState(consultation ? t(wantsRefund === '1' ? 'Refund for consultation #{id}' : 'Issue with consultation #{id}', { id: consultation }) : '');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => api<Ticket[]>('/support/tickets').then(setTickets).catch(() => {}), []);
  useEffect(() => { load(); }, [load]);

  const submit = async () => {
    setBusy(true);
    try {
      await api('/support/tickets', { body: { subject, message, consultation_id: consultation ? Number(consultation) : null, refund_requested: !!consultation && refund } });
      setSubject('');
      setMessage('');
      notify(t('Ticket raised'), refund ? t('We review refund requests within 48 hours. Approved refunds go to your wallet.') : t('Our team usually replies within a few hours.'));
      load();
    } catch (e: any) {
      notify(e.message);
    }
    setBusy(false);
  };

  return (
    <Screen edges={[]}>
      <Card>
        <H2>{t('Raise a ticket')}</H2>
        <Field label={t('Subject')} value={subject} onChangeText={setSubject} />
        <Field label={t('Describe the issue')} value={message} onChangeText={setMessage} multiline />
        {consultation ? (
          <Checkbox checked={refund} onChange={setRefund}>
            <Text style={{ color: C.ink, fontSize: 15 }}>{t('I’d like a refund for this consultation (within 24 hours of it)')}</Text>
          </Checkbox>
        ) : null}
        <Button title={t('Submit')} onPress={submit} loading={busy} disabled={subject.length < 3 || message.length < 3} />
      </Card>
      <StaySafe />
      <H2>{t('Your tickets')}</H2>
      {tickets.map((ticket) => (
        <Card key={ticket.id}>
          <Row style={{ justifyContent: 'space-between' }}>
            <Text style={{ fontWeight: '700', color: C.ink, flex: 1 }}>{ticket.subject}</Text>
            <Badge text={t(ticket.status)} color={STATUS_COLOR[ticket.status]} />
          </Row>
          <P muted>{ticket.message}</P>
          {ticket.refund_requested ? <Badge text={t('Refund requested')} color={C.orange} /> : null}
          {ticket.admin_reply ? (<><Label>{t('Reply from support')}</Label><P>{ticket.admin_reply}</P></>) : null}
        </Card>
      ))}
      {!tickets.length && <P muted>{t('No tickets yet.')}</P>}
    </Screen>
  );
}

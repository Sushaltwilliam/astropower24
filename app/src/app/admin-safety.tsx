import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text, TextInput } from '@/components/text';

import { Badge, Button, Card, Empty, Ionicons, Loading, notify, Row, Screen, Segmented } from '@/components/ui';
import { C, radius } from '@/constants/theme';
import { api } from '@/lib/api';

type Status = 'open' | 'reviewing' | 'resolved';
interface Report {
  id: number; kind: 'sos' | 'complaint'; category_label: string; note: string; status: Status; admin_note: string;
  created_at: string; resolved_at: string | null; consultation_id: number; kind_of_session: string | null; session_status: string;
  customer: { id: number; name: string } | null; astrologer: { id: number; name: string } | null;
}

const when = (iso: string) => new Date(iso).toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

/** SOS alerts from astrologers and complaints from customers, newest SOS first, until someone resolves them. */
export default function AdminSafety() {
  const [status, setStatus] = useState<Status>('open');
  const [data, setData] = useState<{ counts: Record<Status, number>; reports: Report[] } | null>(null);
  const load = useCallback(() => { api<{ counts: Record<Status, number>; reports: Report[] }>(`/admin/safety?status=${status}`).then(setData).catch((e) => notify(e.message)); }, [status]);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  return (
    <Screen tabs={false} edges={[]} onRefresh={load}>
      <Segmented value={status} onChange={setStatus} options={[
        ['open', `Open${data ? ` ${data.counts.open}` : ''}`], ['reviewing', `Reviewing${data ? ` ${data.counts.reviewing}` : ''}`], ['resolved', 'Resolved']]} />
      {!data ? <Loading /> : data.reports.length ? data.reports.map((r) => <ReportCard key={r.id} r={r} onChange={load} />)
        : <Empty icon="shield-checkmark-outline" title={status === 'open' ? 'No open reports' : 'Nothing here'} text="SOS alerts from astrologers and complaints from customers appear here." />}
    </Screen>
  );
}

function ReportCard({ r, onChange }: { r: Report; onChange: () => void }) {
  const [note, setNote] = useState(r.admin_note);
  const [busy, setBusy] = useState('');
  const sos = r.kind === 'sos';
  const set = async (status: Status) => {
    setBusy(status);
    try { await api(`/admin/safety/${r.id}`, { method: 'PATCH', body: { status, admin_note: note } }); onChange(); }
    catch (e: any) { notify(e.message); } finally { setBusy(''); }
  };
  return (
    <Card style={[sos && r.status !== 'resolved' && styles.sosCard]}>
      <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
        <Row gap={8} style={{ flex: 1 }}>
          <View style={[styles.icon, { backgroundColor: sos ? C.red : C.maroon }]}><Ionicons name={sos ? 'alert' : 'flag'} size={15} color={C.white} /></View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.title}>{sos ? 'SOS' : 'Complaint'} · {r.category_label}</Text>
            <Text style={styles.meta}>{when(r.created_at)} · {r.kind_of_session} #{r.consultation_id} · raised while session was {r.session_status}</Text>
          </View>
        </Row>
        <Badge text={r.status} color={r.status === 'resolved' ? C.green : r.status === 'reviewing' ? C.orange : C.red} />
      </Row>
      <Text style={styles.people}>
        {sos ? `Raised by ${r.astrologer?.name} (astrologer) about ${r.customer?.name} (customer)` : `Raised by ${r.customer?.name} (customer) about ${r.astrologer?.name} (astrologer)`}
      </Text>
      {r.note ? <Text style={styles.note}>“{r.note}”</Text> : null}
      <TextInput value={note} onChangeText={setNote} placeholder="What you did (kept on the record)" placeholderTextColor={C.faint} multiline style={styles.input} />
      <Row gap={8} style={{ flexWrap: 'wrap' }}>
        <Button small kind="outline" icon="chatbubbles-outline" title="Open session" onPress={() => router.push(`/consult/${r.consultation_id}`)} />
        {r.customer && <Button small kind="ghost" title="Customer" onPress={() => router.push(`/admin-user/${r.customer!.id}`)} />}
        {r.astrologer && <Button small kind="ghost" title="Astrologer" onPress={() => router.push(`/admin-expert/${r.astrologer!.id}`)} />}
      </Row>
      <Row gap={8}>
        {r.status !== 'reviewing' && r.status !== 'resolved' && <Button small kind="outline" title="Mark reviewing" style={{ flex: 1 }} loading={busy === 'reviewing'} onPress={() => set('reviewing')} />}
        {r.status !== 'resolved' ? <Button small title="Resolve" icon="checkmark" style={{ flex: 1 }} loading={busy === 'resolved'} onPress={() => set('resolved')} />
          : <Button small kind="ghost" title="Reopen" style={{ flex: 1 }} loading={busy === 'open'} onPress={() => set('open')} />}
      </Row>
    </Card>
  );
}

const styles = StyleSheet.create({
  sosCard: { borderColor: 'rgba(217,58,43,0.5)', borderWidth: 1.5 },
  icon: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 15, fontWeight: '700', color: C.ink },
  meta: { fontSize: 12, color: C.muted },
  people: { fontSize: 13, color: C.ink },
  note: { fontSize: 14, color: C.ink, fontStyle: 'italic', backgroundColor: C.bg, padding: 10, borderRadius: radius.sm },
  input: { minHeight: 56, borderWidth: 1, borderColor: C.line, borderRadius: radius.sm, padding: 10, fontSize: 14, color: C.ink, textAlignVertical: 'top' },
});

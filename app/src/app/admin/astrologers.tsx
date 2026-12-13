import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '@/components/text';

import { Avatar, Badge, Button, Card, Chip, confirm, Empty, Grid, H1, Ionicons, notify, Row, Screen } from '@/components/ui';
import { C, STATUS_COLOR } from '@/constants/theme';
import { api, rupees } from '@/lib/api';
import { Astrologer } from '@/lib/types';

const FILTERS = ['pending', 'approved', 'suspended', 'rejected', ''];

/** One readiness check on the card: green when done, amber when still missing. */
function Check({ ok, label }: { ok: boolean; label: string }) {
  return (
    <View style={[styles.check, { backgroundColor: ok ? C.greenSoft : 'rgba(194,106,0,0.10)' }]}>
      <Ionicons name={ok ? 'checkmark-circle' : 'alert-circle'} size={14} color={ok ? C.green : C.orange} />
      <Text style={[styles.checkText, { color: ok ? C.green : C.orange }]}>{label}</Text>
    </View>
  );
}

/**
 * Expert list for approvals. Each card answers one question — "can I act on this person?" —
 * with name, status, three readiness checks and the actions. Everything else (ID document,
 * bank details, rates, earnings, sessions) is on the Details screen.
 */
export default function AdminAstrologers() {
  const params = useLocalSearchParams<{ status?: string }>();
  // Overview tiles deep-link here with ?status=; a new value replaces the chip the admin picked last.
  const wanted = params.status && FILTERS.includes(params.status) ? params.status : null;
  const [seen, setSeen] = useState(wanted);
  const [filter, setFilter] = useState(wanted ?? 'pending');
  if (wanted !== seen) { setSeen(wanted); if (wanted) setFilter(wanted); }
  const [rows, setRows] = useState<Astrologer[]>([]);
  const load = useCallback(() => api<Astrologer[]>(`/admin/astrologers?status=${filter}`).then(setRows).catch(() => {}), [filter]);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const setStatus = (a: Astrologer, status: string, title: string, text: string) =>
    confirm(title, text, async () => {
      try {
        await api(`/admin/astrologers/${a.id}/status`, { body: { status } });
        load();
      } catch (e: any) { notify(e.message); }
    }, title.replace('?', ''));

  return (
    <Screen onRefresh={load}>
      <H1>Experts</H1>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 8 }}>
        {FILTERS.map((f) => <Chip key={f || 'all'} label={f ? f[0].toUpperCase() + f.slice(1) : 'All'} active={filter === f} onPress={() => setFilter(f)} />)}
      </ScrollView>
      <Grid cols={2}>
        {rows.map((a) => {
          const idDone = !!(a.kyc_id_number && a.has_kyc_document);
          const bankDone = !!(a.bank_account && a.bank_ifsc);
          const details = () => router.push(`/admin-expert/${a.id}`);
          return (
            <Card key={a.id} onPress={details}>
              <Row gap={12}>
                <Avatar uri={a.photo_url} name={a.display_name} size={48} online={a.is_online} />
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={styles.name} numberOfLines={1}>{a.display_name}</Text>
                  <Text style={styles.meta} numberOfLines={1}>
                    {[a.skills.slice(0, 2).join(', ') || 'No speciality', `${a.experience_years} yrs`, a.languages[0]].filter(Boolean).join(' · ')}
                  </Text>
                </View>
                <Badge text={a.status || ''} color={STATUS_COLOR[a.status || '']} />
              </Row>

              <Row gap={6} style={{ flexWrap: 'wrap' }}>
                <Check ok={idDone} label={idDone ? 'ID uploaded' : 'ID missing'} />
                <Check ok={bankDone} label={bankDone ? 'Bank added' : 'Bank missing'} />
                <View style={[styles.check, { backgroundColor: C.fill }]}>
                  <Ionicons name="pricetag" size={13} color={C.muted} />
                  <Text style={[styles.checkText, { color: C.ink }]}>{rupees(a.chat_rate_paise)}/min</Text>
                </View>
              </Row>

              <View style={styles.divider} />
              <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap', rowGap: 8 }}>
                <Button small kind="ghost" title={a.status === 'pending' ? 'Review' : 'Details'} icon="chevron-forward" onPress={details} />
                <Row gap={8} style={{ flexWrap: 'wrap', marginLeft: 'auto' }}>
                  {a.status === 'pending' && (
                    <Button small kind="outline" title="Reject"
                      onPress={() => setStatus(a, 'rejected', 'Reject this application?', 'They will be asked to update their details and resubmit.')} />
                  )}
                  {a.status !== 'approved' && (
                    <Button small title="Approve" icon="checkmark"
                      onPress={() => setStatus(a, 'approved', 'Approve this astrologer?', idDone && bankDone
                        ? 'They can go online and take consultations right away.'
                        : 'Their ID or bank details are still missing. Approve anyway?')} />
                  )}
                  {a.status === 'approved' && (
                    <Button small kind="danger" title="Suspend"
                      onPress={() => setStatus(a, 'suspended', 'Suspend this astrologer?', 'They go offline and can’t take consultations until reinstated.')} />
                  )}
                </Row>
              </Row>
            </Card>
          );
        })}
      </Grid>
      {!rows.length && <Empty icon="people-outline" title="No experts in this list" />}
    </Screen>
  );
}

const styles = StyleSheet.create({
  name: { fontSize: 17, fontWeight: '700', color: C.ink, letterSpacing: -0.2 },
  meta: { fontSize: 13, color: C.muted },
  check: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999 },
  checkText: { fontSize: 13, fontWeight: '600' },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: C.line },
});

import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from '@/components/text';

import { Avatar, Badge, Button, Card, Empty, H1, Ionicons, Row, Screen } from '@/components/ui';
import { C, STATUS_COLOR } from '@/constants/theme';
import { api, cached, rupees } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { Consultation } from '@/lib/types';

function when(iso: string) {
  const d = new Date(iso);
  const today = new Date().toDateString() === d.toDateString();
  return today ? d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : d.toLocaleDateString([], { day: 'numeric', month: 'short' });
}

export default function History() {
  const { t } = useT();
  const [rows, setRows] = useState<Consultation[]>(() => cached('/consultations') || []);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try { setRows(await api<Consultation[]>('/consultations')); } catch {}
    setLoading(false);
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  return (
    <Screen refreshing={loading} onRefresh={load}>
      <H1>{t('Chats & calls')}</H1>
      {rows.length > 0 && (
        <Card style={{ paddingVertical: 4, gap: 0 }}>
          {rows.map((c, i) => (
            <Pressable key={c.id} onPress={() => router.push(`/consult/${c.id}`)} style={({ pressed }) => [styles.row, i > 0 && styles.border, pressed && { opacity: 0.6 }]}>
              <Avatar uri={c.astrologer.photo_url} name={c.astrologer.display_name} size={46} />
              <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
                <Text style={styles.name} numberOfLines={1}>{c.astrologer.display_name}</Text>
                <Row gap={6} style={{ flexWrap: 'wrap', rowGap: 4 }}>
                  <Ionicons name={c.kind === 'call' ? 'call' : 'chatbubble'} size={13} color={C.muted} />
                  <Text style={styles.sub} numberOfLines={1}>
                    {c.status === 'ended' ? `${t('{n} min', { n: c.billed_minutes })} · ${rupees(c.amount_paise)}` : c.status === 'active' ? t('In progress') : c.end_reason === 'timeout' ? t('No reply') : t(c.end_reason || c.status)}
                  </Text>
                  {(c.status !== 'ended' || c.refunded) && <Badge text={t(c.refunded ? 'refunded' : c.status)} color={STATUS_COLOR[c.status]} />}
                  <Text style={styles.time}>{when(c.requested_at)}</Text>
                </Row>
              </View>
              {c.status === 'ended' || c.status === 'missed' || c.status === 'rejected' ? (
                // Icon-only "again" button: the row keeps room for the expert's full name and the bill on a narrow phone.
                <Pressable accessibilityLabel={t('Chat again')} accessibilityRole="button" hitSlop={6}
                  onPress={() => router.push(`/astrologer/${c.astrologer.id}`)}
                  style={({ pressed }) => [styles.again, pressed && { opacity: 0.6 }]}>
                  <Ionicons name="refresh" size={17} color={C.gold} />
                </Pressable>
              ) : <Ionicons name="chevron-forward" size={17} color={C.faint} />}
            </Pressable>
          ))}
        </Card>
      )}
      {!loading && !rows.length && (
        <>
          <Empty icon="chatbubbles-outline" title={t('No consultations yet')} text={t('Your chats and calls with astrologers will appear here.')} />
          <Button title={t('Find an astrologer')} onPress={() => router.push('/astrologers')} />
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 },
  border: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line },
  name: { fontSize: 16, fontWeight: '600', color: C.ink },
  time: { fontSize: 13, color: C.faint, flexShrink: 0, marginLeft: 'auto' },
  sub: { fontSize: 15, color: C.muted, flexShrink: 1 },
  again: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: C.goldSoft },
});

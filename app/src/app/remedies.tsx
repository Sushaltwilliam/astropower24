import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';

import { Text } from '@/components/text';
import { Avatar, Button, Card, Empty, Ionicons, P, Row, Screen } from '@/components/ui';
import { C } from '@/constants/theme';
import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { startWith } from '@/lib/start';
import { Consultation } from '@/lib/types';

/** Every remedy and note astrologers wrote after a consultation, newest first. */
export default function Remedies() {
  const { t } = useT();
  const [rows, setRows] = useState<Consultation[]>([]);
  const [loading, setLoading] = useState(true);
  const load = useCallback(() => {
    api<Consultation[]>('/me/remedies').then(setRows).catch(() => {}).finally(() => setLoading(false));
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  return (
    <Screen tabs={false} edges={[]} onRefresh={load}>
      {rows.map((c) => (
        <Card key={c.id}>
          <Row gap={10}>
            <Avatar uri={c.astrologer.photo_url} name={c.astrologer.display_name} size={40} />
            <Row style={{ flex: 1, flexDirection: 'column', alignItems: 'flex-start', gap: 0 }}>
              <Text style={{ color: C.ink, fontWeight: '600', fontSize: 16 }}>{c.astrologer.display_name}</Text>
              <Text style={{ color: C.muted, fontSize: 13 }}>
                {new Date(c.ended_at || c.requested_at).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' })}
                {c.for_profile ? ` · ${t('for {name}', { name: c.for_profile.name })}` : ''}
              </Text>
            </Row>
            <Ionicons name="leaf" size={18} color={C.green} />
          </Row>
          <P>{c.remedies}</P>
          <Row style={{ flexWrap: 'wrap' }}>
            <Button small kind="ghost" title={t('Open chat')} icon="chatbubble-ellipses-outline" onPress={() => router.push(`/consult/${c.id}`)} />
            <Button small kind="ghost" title={t('Chat again')} icon="refresh" onPress={() => startWith(c.astrologer.id, 'chat')} />
          </Row>
        </Card>
      ))}
      {!loading && !rows.length && (
        <Empty icon="leaf-outline" title={t('No remedies yet')} text={t('When an astrologer gives you remedies after a consultation, they are saved here.')} />
      )}
    </Screen>
  );
}

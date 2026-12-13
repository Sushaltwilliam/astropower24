import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from '@/components/text';

import { C, radius } from '@/constants/theme';
import { api, rupees } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { startConsult } from '@/lib/start';
import { Astrologer } from '@/lib/types';
import { leaveWaitlist, useWaitlist, waitText } from '@/lib/waitlist';

import { Avatar, Button, Card, Ionicons, notify, Row } from './ui';

function useCountdown(until: string | null) {
  const [left, setLeft] = useState(0);
  useEffect(() => {
    if (!until) return;
    const tick = () => setLeft(Math.max(0, Math.round((new Date(until).getTime() - Date.now()) / 1000)));
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [until]);
  return left;
}

/** The customer's place in line, or "it's your turn" with a countdown and a Start button. */
export function WaitlistBanner() {
  const { t } = useT();
  const e = useWaitlist();
  const left = useCountdown(e?.turn_ends_at || null);
  const [busy, setBusy] = useState(false);
  if (!e) return null;
  const a = e.astrologer;
  const turn = e.status === 'offered';

  const start = async () => {
    setBusy(true);
    try { startConsult(await api<Astrologer>(`/astrologers/${a.id}`), e.kind); }
    catch (err: any) { notify(err.message); } finally { setBusy(false); }
  };
  const leave = () => leaveWaitlist().catch((err) => notify(err.message));

  return (
    <Card style={[styles.card, turn && styles.turn]} onPress={turn ? undefined : () => router.push(`/astrologer/${a.id}`)}>
      <Row gap={12}>
        <Avatar uri={a.photo_url} name={a.display_name} size={46} online={a.is_online} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={[styles.kicker, turn && { color: C.goldLight }]}>{turn ? t("It's your turn") : t('In the waitlist')}</Text>
          <Text style={[styles.name, turn && { color: C.white }]} numberOfLines={1}>{a.display_name}</Text>
          <Text style={[styles.meta, turn && { color: 'rgba(255,255,255,0.85)' }]}>
            {turn
              ? `${t('Start within {time} to keep your turn', { time: `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` })} · ${t('{price}/min', { price: rupees(a.rate_paise) })}`
              : `${t('You are number {n}', { n: e.position })} · ${t('about {time} (estimate)', { time: waitText(e.wait_minutes) })}`}
          </Text>
        </View>
      </Row>
      <Row gap={8}>
        {turn && <Button small kind="gold" icon={e.kind === 'call' ? 'call' : 'chatbubble'} style={{ flex: 1 }} loading={busy}
          title={t(e.kind === 'call' ? 'Start call' : 'Start chat')} onPress={start} />}
        <Button small kind={turn ? 'glass' : 'outline'} title={turn ? t('Leave') : t('Leave waitlist')} style={turn ? undefined : { flex: 1 }} onPress={leave} />
      </Row>
      {!turn && (
        <Row gap={6}>
          <Ionicons name="notifications-outline" size={13} color={C.muted} />
          <Text style={styles.note}>{t("We'll notify you when it's your turn. You won't be charged while you wait.")}</Text>
        </Row>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { gap: 12, borderColor: 'rgba(164,112,31,0.45)' },
  turn: { backgroundColor: C.maroon, borderColor: C.maroon },
  kicker: { fontSize: 12, fontWeight: '700', color: C.gold },
  name: { fontSize: 16, fontWeight: '700', color: C.ink },
  meta: { fontSize: 13, color: C.muted },
  note: { flex: 1, fontSize: 12, color: C.muted, lineHeight: 17 },
  pill: { borderRadius: radius.pill },
});

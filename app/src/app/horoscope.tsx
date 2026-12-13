import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from '@/components/text';

import { SignBadge } from '@/components/astro-visuals';
import { Button, Card, Columns, H2, Label, P, Row, Screen } from '@/components/ui';
import { C } from '@/constants/theme';
import { api, cached } from '@/lib/api';
import { ELEMENT_COLOR, Sign, vedicSunSign, ZODIAC } from '@/lib/astro';
import { useAuth } from '@/lib/auth';
import { useT } from '@/lib/i18n';
import { Horoscope } from '@/lib/types';

/** Daily horoscope for all twelve signs; opens on the reader's own sign. */
export default function HoroscopeScreen() {
  const { t, lang } = useT();
  const { user } = useAuth();
  const [sign, setSign] = useState<Sign>(() => (user?.birth_date ? vedicSunSign(user.birth_date) : ZODIAC[0]));
  const path = `/horoscope/${sign.key}?lang=${lang}`;
  // Keep the fetched reading with the path it belongs to, so switching signs never shows the old one.
  const [got, setGot] = useState<{ path: string; data: Horoscope } | null>(null);
  useEffect(() => { api<Horoscope>(path).then((data) => setGot({ path, data })).catch(() => {}); }, [path]);
  const h: Horoscope | null = got?.path === path ? got.data : cached<Horoscope>(path) || null;
  const mine = user?.birth_date ? vedicSunSign(user.birth_date).key : null;
  const color = ELEMENT_COLOR[sign.element];

  return (
    <Screen tabs={false} edges={[]}>
      <View style={styles.grid}>
        {ZODIAC.map((s) => (
          <Pressable key={s.key} onPress={() => setSign(s)} style={({ pressed }) => [styles.cell, pressed && { opacity: 0.7 }]}>
            <SignBadge sign={s} size={50} active={s.key === sign.key} />
            <Text style={[styles.name, s.key === sign.key && { color: C.ink, fontWeight: '700' }]} numberOfLines={1}>{t(s.key)}</Text>
            {s.key === mine && <Text style={styles.you}>{t('You')}</Text>}
          </Pressable>
        ))}
      </View>
      <Columns>
        <Card style={{ borderTopWidth: 3, borderTopColor: color }}>
          <Row gap={12}>
            <SignBadge sign={sign} size={56} active />
            <View style={{ flex: 1 }}>
              <H2>{t('{sign} today', { sign: t(sign.key) })}</H2>
              <Label>{sign.en} · {t(sign.element)} · {t('ruled by {planet}', { planet: t(sign.ruler) })} · {sign.dates}</Label>
            </View>
          </Row>
          {h ? (
            <>
              <P>{h.text}</P>
              <Row gap={10} style={{ flexWrap: 'wrap' }}>
                <View style={styles.pill}><Text style={styles.pillLabel}>{t('Lucky colour')}</Text><Text style={styles.pillValue}>{h.lucky_colour}</Text></View>
                <View style={styles.pill}><Text style={styles.pillLabel}>{t('Lucky number')}</Text><Text style={styles.pillValue}>{h.lucky_number}</Text></View>
              </Row>
            </>
          ) : <Label>{t('Loading…')}</Label>}
        </Card>
        <Card>
          <H2>{t('Want a personal reading?')}</H2>
          <P muted>{t('Daily horoscopes are general for everyone born under a sign. An astrologer reads your own chart for your question.')}</P>
          <Button icon="chatbubbles" title={t('Talk to an astrologer')} onPress={() => router.push({ pathname: '/astrologers', params: { online: '1' } })} />
        </Card>
      </Columns>
    </Screen>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 14 },
  cell: { width: '25%', alignItems: 'center', gap: 5 },
  name: { fontSize: 13, color: C.muted },
  you: { position: 'absolute', top: -6, right: 10, fontSize: 11, fontWeight: '700', color: C.white, backgroundColor: C.gold,
    paddingHorizontal: 5, paddingVertical: 1, borderRadius: 6, overflow: 'hidden' },
  pill: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 12, backgroundColor: C.goldSoft, gap: 2 },
  pillLabel: { fontSize: 12, color: C.muted },
  pillValue: { fontSize: 15, fontWeight: '700', color: C.ink },
});

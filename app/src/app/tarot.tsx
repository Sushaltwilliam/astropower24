import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Animated, Pressable, StyleSheet, View } from 'react-native';
import { Text } from '@/components/text';

import { StarField } from '@/components/astro-visuals';
import { Button, Card, Ionicons, Label, P, Screen } from '@/components/ui';
import { C, radius } from '@/constants/theme';
import { cardOfTheDay, MAJOR_ARCANA } from '@/lib/astro';
import { useAuth } from '@/lib/auth';
import { useT } from '@/lib/i18n';

/** Card of the day: one Major Arcana card per person per day. Tap to turn it over. */
export default function Tarot() {
  const { t } = useT();
  const { user } = useAuth();
  const card = MAJOR_ARCANA[cardOfTheDay(user?.id ?? 'guest')];
  const [open, setOpen] = useState(false);
  const [flip] = useState(() => new Animated.Value(0));
  useEffect(() => { Animated.spring(flip, { toValue: open ? 1 : 0, useNativeDriver: true, friction: 8 }).start(); }, [open, flip]);
  const front = flip.interpolate({ inputRange: [0, 1], outputRange: ['180deg', '360deg'] });
  const back = flip.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '180deg'] });

  return (
    <Screen tabs={false} edges={[]}>
      <Label style={{ textAlign: 'center' }}>{new Date().toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })}</Label>
      <Pressable onPress={() => setOpen(true)} disabled={open} style={styles.stage} accessibilityLabel={t('Turn over your card')}>
        <Animated.View style={[styles.card, { transform: [{ perspective: 1000 }, { rotateY: back }] }]}>
          <View style={[styles.face, { backgroundColor: C.royal }]}>
            <StarField dense />
            <View style={styles.backMark}><Ionicons name="sparkles" size={40} color={C.goldLight} /></View>
            <Text style={styles.tap}>{t('Tap to reveal')}</Text>
          </View>
        </Animated.View>
        <Animated.View style={[styles.card, styles.absolute, { transform: [{ perspective: 1000 }, { rotateY: front }] }]}>
          <View style={[styles.face, { backgroundColor: card.hue }]}>
            <StarField />
            <View style={styles.emblem}><Ionicons name={card.icon} size={54} color="#FFFFFF" /></View>
            <Text display style={styles.cardName}>{card.name}</Text>
          </View>
        </Animated.View>
      </Pressable>
      {open ? (
        <Card style={{ gap: 10 }}>
          <Text style={styles.keywords}>{card.keywords}</Text>
          <P>{card.message}</P>
          <Label>{t('Your card stays the same all day. Come back tomorrow for a new one.')}</Label>
          <Button kind="outline" icon="chatbubbles" title={t('Ask a tarot reader')} onPress={() => router.push({ pathname: '/astrologers', params: { skill: 'Tarot' } })} />
        </Card>
      ) : (
        <P muted style={{ textAlign: 'center' }}>{t('Take a breath, think of your question, then turn over your card for today.')}</P>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  stage: { alignSelf: 'center', marginVertical: 8 },
  card: { width: 220, height: 340, borderRadius: radius.lg, backfaceVisibility: 'hidden' },
  absolute: { position: 'absolute', top: 0, left: 0 },
  face: { flex: 1, borderRadius: radius.lg, alignItems: 'center', justifyContent: 'center', gap: 16, overflow: 'hidden',
    borderWidth: 1, borderColor: 'rgba(242,208,138,0.6)' },
  backMark: { width: 96, height: 96, borderRadius: 48, borderWidth: 1, borderColor: 'rgba(242,208,138,0.6)', alignItems: 'center', justifyContent: 'center' },
  tap: { color: C.goldLight, fontSize: 13, fontWeight: '600' },
  emblem: { width: 110, height: 110, borderRadius: 55, backgroundColor: 'rgba(255,255,255,0.15)', alignItems: 'center', justifyContent: 'center' },
  cardName: { color: '#FFFFFF', fontSize: 24, fontWeight: '700', textAlign: 'center', paddingHorizontal: 12 },
  keywords: { color: C.royal, fontWeight: '700', fontSize: 15, letterSpacing: 0.3 },
});

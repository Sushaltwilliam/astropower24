import { router } from 'expo-router';
import { ElementRef, useRef, useState } from 'react';
import { NativeScrollEvent, NativeSyntheticEvent, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Text } from '@/components/text';

import { Button, IconName, Ionicons, Row } from '@/components/ui';
import { C, radius } from '@/constants/theme';
import { LANGUAGES, useT } from '@/lib/i18n';
import { INTRO_SEEN, writePref } from '@/lib/prefs';

/** Three welcome slides, shown once on the phone before the first sign-in. */
const SLIDES: { icon: IconName; title: string; text: string }[] = [
  { icon: 'chatbubbles', title: 'Talk to verified astrologers',
    text: 'Chat or call experts in Vedic astrology, Tarot, Numerology and Vastu. Pay only for the minutes you use.' },
  { icon: 'gift', title: 'Your first minutes are free',
    text: 'Try your first chat on us. No balance needed to start, no subscription ever.' },
  { icon: 'shield-checkmark', title: 'Private and secure',
    text: 'Your birth details stay between you and your astrologer. Every payment is protected and every rupee is on your invoice.' },
];

export default function Intro() {
  const { t, lang, setLang } = useT();
  const { width } = useWindowDimensions();
  const [index, setIndex] = useState(0);
  const scroller = useRef<ElementRef<typeof ScrollView>>(null);
  const last = index === SLIDES.length - 1;

  const finish = async () => {
    await writePref(INTRO_SEEN, '1');
    router.replace('/login');
  };
  const next = () => {
    if (last) return finish();
    scroller.current?.scrollTo({ x: (index + 1) * width, animated: true });
    setIndex(index + 1);
  };
  const onScrollEnd = (e: NativeSyntheticEvent<NativeScrollEvent>) => setIndex(Math.round(e.nativeEvent.contentOffset.x / width));

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <ScrollView ref={scroller} horizontal pagingEnabled showsHorizontalScrollIndicator={false} onMomentumScrollEnd={onScrollEnd} style={{ flex: 1 }}>
        {SLIDES.map((s) => (
          <View key={s.title} style={[styles.slide, { width }]}>
            <SafeAreaView style={{ flex: 1 }}>
              <Row style={{ justifyContent: 'flex-end', paddingHorizontal: 20, paddingTop: 8 }}>
                {LANGUAGES.map(([code, label]) => (
                  <Pressable key={code} onPress={() => setLang(code)} style={[styles.lang, lang === code && styles.langOn]}>
                    <Text style={[styles.langText, lang === code && { color: C.white }]}>{label}</Text>
                  </Pressable>
                ))}
              </Row>
              <View style={styles.body}>
                <View style={styles.halo}><Ionicons name={s.icon} size={64} color={C.white} /></View>
                <Text display style={styles.title}>{t(s.title)}</Text>
                <Text style={styles.text}>{t(s.text)}</Text>
              </View>
            </SafeAreaView>
          </View>
        ))}
      </ScrollView>
      <SafeAreaView edges={['bottom']} style={styles.footer}>
        <Row style={{ justifyContent: 'space-between' }}>
          <Row gap={6}>
            {SLIDES.map((_, i) => <View key={i} style={[styles.dot, i === index && styles.dotOn]} />)}
          </Row>
          <Row gap={10}>
            {!last && <Button kind="ghost" small title={t('Skip')} onPress={finish} />}
            <Button small icon={last ? 'arrow-forward' : undefined} title={last ? t('Get started') : t('Next')} onPress={next} />
          </Row>
        </Row>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  slide: { flex: 1, backgroundColor: C.bg },
  body: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32, gap: 18 },
  halo: { width: 120, height: 120, borderRadius: 60, backgroundColor: C.royal, alignItems: 'center', justifyContent: 'center' },
  title: { color: C.ink, fontSize: 28, fontWeight: '600', textAlign: 'center', letterSpacing: -0.4 },
  text: { color: C.muted, fontSize: 16, lineHeight: 24, textAlign: 'center' },
  footer: { paddingHorizontal: 20, paddingVertical: 14, backgroundColor: C.bg, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: C.line },
  dotOn: { width: 22, backgroundColor: C.gold },
  lang: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: radius.pill, backgroundColor: C.white, borderWidth: 1, borderColor: C.edge, marginLeft: 8 },
  langOn: { backgroundColor: C.royal, borderColor: C.royal },
  langText: { color: C.ink, fontWeight: '600', fontSize: 13 },
});

import { StyleProp, StyleSheet, View, ViewStyle } from 'react-native';
import { Text } from '@/components/text';

import { C } from '@/constants/theme';
import { ELEMENT_COLOR, Sign } from '@/lib/astro';

/**
 * A quiet field of stars for the dark and gradient hero cards: fixed positions (the same on every
 * render and device), drawn with plain views so no graphics library is needed. Place it first inside
 * a card with `overflow: 'hidden'`.
 */
const STARS = Array.from({ length: 26 }, (_, i) => {
  const r = (n: number) => ((Math.sin(i * 12.9898 + n * 78.233) * 43758.5453) % 1 + 1) % 1;
  return { left: `${r(1) * 100}%`, top: `${r(2) * 100}%`, size: 1.5 + r(3) * 2.2, opacity: 0.25 + r(4) * 0.55 };
});

export function StarField({ style, dense }: { style?: StyleProp<ViewStyle>; dense?: boolean }) {
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, style]}>
      {(dense ? STARS : STARS.slice(0, 16)).map((s, i) => (
        <View key={i} style={{ position: 'absolute', left: s.left as any, top: s.top as any, width: s.size, height: s.size,
          borderRadius: s.size, backgroundColor: '#FFFFFF', opacity: s.opacity }} />
      ))}
      <View style={styles.orbit} />
      <View style={[styles.orbit, styles.orbitInner]} />
    </View>
  );
}

/** A zodiac sign as a round, element-coloured badge with its glyph. */
export function SignBadge({ sign, size = 52, active }: { sign: Sign; size?: number; active?: boolean }) {
  const color = ELEMENT_COLOR[sign.element];
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, alignItems: 'center', justifyContent: 'center',
      backgroundColor: active ? color : color + '1A', borderWidth: 1, borderColor: color + (active ? 'FF' : '40') }}>
      <Text style={{ fontSize: size * 0.46, color: active ? C.white : color, lineHeight: size * 0.6 }}>{sign.glyph}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  orbit: { position: 'absolute', right: -60, top: -60, width: 200, height: 200, borderRadius: 100, borderWidth: 1, borderColor: 'rgba(255,255,255,0.10)' },
  orbitInner: { right: -20, top: -20, width: 120, height: 120, borderRadius: 60, borderColor: 'rgba(255,255,255,0.14)' },
});

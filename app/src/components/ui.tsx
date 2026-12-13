import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { Children, ComponentProps, createContext, ReactNode, useContext } from 'react';
import {
  ActivityIndicator, Alert, ImageStyle, Platform, Pressable, RefreshControl, ScrollView, StyleProp, StyleSheet, TextInputProps, TextStyle, View, ViewStyle,
} from 'react-native';
import { Text, TextInput } from '@/components/text';
import { SafeAreaView } from 'react-native-safe-area-context';

import { C, MaxWidth, radius, TAB_BAR_SPACE } from '@/constants/theme';
import { showDialog } from '@/lib/dialog';
import { useWide, WIDE_MAX_WIDTH } from '@/lib/layout';

export type IconName = ComponentProps<typeof Ionicons>['name'];
export { Ionicons };

// On web these render through DialogHost (mounted in the root layout) rather than the browser's
// native alert/confirm, which installed web apps, embedded views and some browsers silently block.
export function notify(title: string, message = '') {
  if (Platform.OS === 'web') showDialog({ title, message });
  else Alert.alert(title, message);
}

export function confirm(title: string, message: string, onYes: () => void, yesLabel = 'Yes') {
  if (Platform.OS === 'web') {
    showDialog({ title, message, onYes, yesLabel, destructive: true });
  } else {
    Alert.alert(title, message, [{ text: 'Cancel', style: 'cancel' }, { text: yesLabel, style: 'destructive', onPress: onYes }]);
  }
}

/** The page background: one flat colour. */
export function Backdrop({ dark }: { dark?: boolean }) {
  return <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: dark ? C.night : C.bg }]} />;
}

/** A plain surface: white (or near-black) with a hairline edge. The props of the old frosted version are accepted and ignored. */
export function Glass({ children, style, tint = 'light' }: {
  children?: ReactNode; style?: StyleProp<ViewStyle>; intensity?: number; tint?: 'light' | 'dark'; strong?: boolean;
}) {
  const dark = tint === 'dark';
  return <View style={[styles.glass, { backgroundColor: dark ? C.night : C.white, borderColor: dark ? 'rgba(255,255,255,0.12)' : C.edge }, style]}>{children}</View>;
}

export function Screen({ children, scroll = true, refreshing, onRefresh, padded = true, edges = ['top'], tabs = true, dark, footer }: {
  children: ReactNode; scroll?: boolean; refreshing?: boolean; onRefresh?: () => void; padded?: boolean;
  edges?: ('top' | 'bottom')[]; tabs?: boolean; dark?: boolean;
  /** Sticky frosted action bar pinned to the bottom (e.g. Chat / Call). */
  footer?: ReactNode;
}) {
  const wide = useWide();
  const inner = (
    <View style={[styles.inner, padded && styles.padded, wide && { maxWidth: tabs ? WIDE_MAX_WIDTH : 880, gap: 20 },
      wide && padded && { paddingHorizontal: 40, paddingTop: 34 }]}>
      {children}
    </View>
  );
  return (
    <View style={{ flex: 1 }}>
      <Backdrop dark={dark} />
      <SafeAreaView style={{ flex: 1 }} edges={edges}>
        {scroll ? (
          <ScrollView
            contentContainerStyle={{ flexGrow: 1, paddingBottom: footer ? 120 : wide ? 48 : tabs && edges.includes('top') ? TAB_BAR_SPACE + 16 : 32 }}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} tintColor={C.gold} /> : undefined}>
            {inner}
          </ScrollView>
        ) : (
          inner
        )}
      </SafeAreaView>
      {footer ? (
        <View style={styles.footer}>
          <SafeAreaView edges={['bottom']} style={styles.footerInner}>{footer}</SafeAreaView>
        </View>
      ) : null}
    </View>
  );
}

/** The original AstroPower24 emblem and wordmark. `full` shows the complete logo with its tagline. */
export function Brand({ light, full, large, style }: { light?: boolean; full?: boolean; large?: boolean; style?: StyleProp<ImageStyle> }) {
  if (full) {
    return <Image source={require('../../assets/brand/logo-full.png')} style={[styles.brandFull, style]} contentFit="contain" accessibilityLabel="AstroPower24 — Decoding karma, aligning destiny" />;
  }
  if (large) {
    // Page headers (the sign-in page): a bigger mark with the tagline under the name.
    return (
      <Row gap={12}>
        <Image source={require('../../assets/brand/emblem.png')} style={styles.brandMarkLarge} contentFit="contain" accessibilityLabel="AstroPower24" />
        <View style={{ gap: 2 }}>
          <Text style={[styles.brandTextLarge, light && { color: C.white }]}>
            AstroPower<Text style={{ color: light ? C.goldLight : C.brandGold }}>24</Text>
          </Text>
          <Text style={styles.brandTag}>Decoding karma · Aligning destiny</Text>
        </View>
      </Row>
    );
  }
  return (
    <Row gap={8}>
      <Image source={require('../../assets/brand/emblem.png')} style={styles.brandMark} contentFit="contain" />
      <Text style={[styles.brandText, light && { color: C.white }]}>
        AstroPower<Text style={{ color: light ? C.goldLight : C.brandGold }}>24</Text>
      </Text>
    </Row>
  );
}

export function H1({ children, style }: { children: ReactNode; style?: StyleProp<TextStyle> }) {
  return <Text display style={[styles.h1, style]}>{children}</Text>;
}
export function H2({ children, style }: { children: ReactNode; style?: StyleProp<TextStyle> }) {
  return <Text style={[styles.h2, style]}>{children}</Text>;
}
export function Label({ children, style }: { children: ReactNode; style?: StyleProp<TextStyle> }) {
  return <Text style={[styles.label, style]}>{children}</Text>;
}
export function P({ children, style, muted }: { children: ReactNode; style?: StyleProp<TextStyle>; muted?: boolean }) {
  return <Text style={[styles.p, muted && { color: C.muted }, style]}>{children}</Text>;
}

/** Section title with an optional action on the right ("See all"). */
export function Section({ title, action, onAction }: { title: string; action?: string; onAction?: () => void }) {
  return (
    <Row style={{ justifyContent: 'space-between', marginTop: 8 }}>
      <H2>{title}</H2>
      {action ? (
        <Pressable onPress={onAction} hitSlop={10}>
          <Text style={{ color: C.gold, fontSize: 15, fontWeight: '600' }}>{action}</Text>
        </Pressable>
      ) : null}
    </Row>
  );
}

type BtnKind = 'gold' | 'dark' | 'outline' | 'ghost' | 'danger' | 'glass';
export function Button({ title, onPress, kind = 'gold', icon, loading, disabled, style, small }: {
  title: string; onPress?: () => void; kind?: BtnKind; icon?: IconName; loading?: boolean; disabled?: boolean;
  style?: StyleProp<ViewStyle>; small?: boolean;
}) {
  const solid = kind === 'gold' || kind === 'dark' || kind === 'danger';
  const fg = solid ? C.white : kind === 'outline' || kind === 'ghost' ? C.gold : C.ink;
  const bg = { gold: C.gold, dark: C.royal, danger: C.red, ghost: C.goldSoft, outline: 'transparent', glass: C.white }[kind];
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      disabled={disabled || loading}
      style={({ pressed }) => [
        styles.btn,
        small && styles.btnSmall,
        { backgroundColor: bg },
        kind === 'outline' && { borderWidth: 1, borderColor: C.gold },
        kind === 'glass' && { borderWidth: 1, borderColor: C.edge },
        pressed && { opacity: 0.85 },
        disabled && { opacity: 0.4 },
        style,
      ]}>
      {loading ? <ActivityIndicator color={fg} size="small" /> : icon ? <Ionicons name={icon} size={small ? 16 : 19} color={fg} /> : null}
      <Text numberOfLines={1} style={[styles.btnText, { color: fg }, small && { fontSize: 15 }]}>{title}</Text>
    </Pressable>
  );
}

/** Round icon button (call, back, close). */
export function IconButton({ icon, onPress, color = C.ink, bg = C.white, size = 44, label }: {
  icon: IconName; onPress?: () => void; color?: string; bg?: string; size?: number; label?: string;
}) {
  return (
    <Pressable accessibilityLabel={label} onPress={onPress} hitSlop={6}
      style={({ pressed }) => [{ width: size, height: size, borderRadius: size / 2, backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }, pressed && { opacity: 0.7 }]}>
      <Ionicons name={icon} size={size * 0.45} color={color} />
    </Pressable>
  );
}

export function Card({ children, style, onPress, dark }: { children: ReactNode; style?: StyleProp<ViewStyle>; onPress?: () => void; dark?: boolean }) {
  const body = <View style={[styles.card, dark && { backgroundColor: C.royal, borderColor: C.royal }, style]}>{children}</View>;
  return onPress ? (
    <Pressable onPress={onPress} style={({ pressed }) => [{ borderRadius: radius.lg }, pressed && { opacity: 0.8 }]}>{body}</Pressable>
  ) : body;
}

/** Apple-settings style row for grouped lists inside a Card. */
export function ListRow({ icon, title, subtitle, right, onPress, first, tint = C.gold }: {
  icon?: IconName; title: string; subtitle?: string; right?: ReactNode; onPress?: () => void; first?: boolean; tint?: string;
}) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.listRow, !first && styles.listRowBorder, pressed && onPress && { opacity: 0.6 }]}>
      {icon && (
        <View style={styles.listIcon}>
          <Ionicons name={icon} size={18} color={C.ink} />
        </View>
      )}
      <View style={{ flex: 1 }}>
        <Text style={{ fontSize: 15, color: C.ink, fontWeight: '600' }}>{title}</Text>
        {subtitle ? <Text numberOfLines={1} style={{ fontSize: 12, color: C.muted, marginTop: 2, lineHeight: 16 }}>{subtitle}</Text> : null}
      </View>
      {right ?? (onPress ? <Ionicons name="chevron-forward" size={17} color={C.faint} /> : null)}
    </Pressable>
  );
}

export function Field({ label, hint, error, required, ...props }: TextInputProps & { label?: string; hint?: string; error?: string; required?: boolean }) {
  return (
    <View style={{ gap: 7 }}>
      {label ? <Text style={styles.fieldLabel}>{label}{required ? <Text style={styles.req}> *</Text> : null}</Text> : null}
      <TextInput placeholderTextColor={C.faint} {...props}
        style={[styles.input, props.multiline && { minHeight: 96, textAlignVertical: 'top' }, props.editable === false && { opacity: 0.55 },
          !!error && styles.inputError, props.style]} />
      {error ? <FieldError text={error} /> : hint ? <Text style={{ fontSize: 12, color: C.muted, marginLeft: 4 }}>{hint}</Text> : null}
    </View>
  );
}

/** Red helper line under a field or a group of chips. */
export function FieldError({ text }: { text: string }) {
  return (
    <Row gap={5} style={{ marginLeft: 4 }}>
      <Ionicons name="alert-circle" size={13} color={C.red} />
      <Text style={{ fontSize: 13, color: C.red, flex: 1 }}>{text}</Text>
    </Row>
  );
}

export function Chip({ label, active, onPress, icon }: { label: string; active?: boolean; onPress?: () => void; icon?: IconName }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.chip, active && { backgroundColor: C.royal, borderColor: C.royal }, pressed && { opacity: 0.7 }]}>
      {icon && <Ionicons name={icon} size={14} color={active ? C.white : C.ink} />}
      <Text style={[styles.chipText, active && { color: C.white }]}>{label}</Text>
    </Pressable>
  );
}

/** Tick box with a label; `children` may contain links. */
export function Checkbox({ checked, onChange, children, error }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode; error?: boolean }) {
  return (
    <Pressable accessibilityRole="checkbox" accessibilityState={{ checked }} onPress={() => onChange(!checked)} hitSlop={6}
      style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
      <View style={[styles.checkbox, checked && { backgroundColor: C.royal, borderColor: C.royal }, error && !checked && { borderColor: C.red }]}>
        {checked && <Ionicons name="checkmark" size={15} color={C.white} />}
      </View>
      <View style={{ flex: 1 }}>{children}</View>
    </Pressable>
  );
}

/** iOS-style segmented control. */
export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <View style={styles.segment}>
      {options.map(([v, label]) => (
        <Pressable key={v} onPress={() => onChange(v)} style={[styles.segmentBtn, value === v && styles.segmentOn]}>
          <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={[styles.segmentText, value === v && { color: C.ink, fontWeight: '600' }]}>{label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

/** Status dot: green = online, orange = busy in a consultation, grey = offline. */
export function Avatar({ uri, name, size = 56, online, busy }: { uri?: string; name: string; size?: number; online?: boolean; busy?: boolean }) {
  const dot = Math.max(12, size * 0.22);
  const dotColor = busy ? C.orange : online ? '#34C759' : '#C7C7CC';
  return (
    <View>
      {uri ? (
        <View style={{ padding: 2, borderRadius: size / 2 + 2, backgroundColor: C.white, borderWidth: 1, borderColor: C.edge }}>
          <Image source={{ uri }} style={{ width: size - 4, height: size - 4, borderRadius: size / 2, backgroundColor: C.fill, borderWidth: 2.5, borderColor: C.white }}
            contentFit="cover" transition={150} />
        </View>
      ) : (
        <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: C.royalSoft, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ color: C.royal, fontWeight: '700', fontSize: size / 2.4 }}>{(name || '?')[0].toUpperCase()}</Text>
        </View>
      )}
      {online !== undefined && (
        <View style={{ position: 'absolute', right: 0, bottom: 0, width: dot, height: dot, borderRadius: dot / 2, borderWidth: 2.5,
          borderColor: C.white, backgroundColor: dotColor, alignItems: 'center', justifyContent: 'center' }}>
          {/* A small bar inside the orange dot reads as "do not disturb" even without colour. */}
          {busy && <View style={{ width: dot * 0.45, height: Math.max(2, dot * 0.14), borderRadius: 2, backgroundColor: C.white }} />}
        </View>
      )}
    </View>
  );
}

export function Stars({ value, size = 13 }: { value: number; size?: number }) {
  if (!value) {
    // No ratings yet: say so plainly instead of showing a star with no score.
    return (
      <Row gap={3}>
        <Ionicons name="sparkles" size={size} color={C.gold} />
        <Text style={{ color: C.gold, fontSize: size + 1, fontWeight: '600' }}>New</Text>
      </Row>
    );
  }
  return (
    <Row gap={3}>
      <Ionicons name="star" size={size} color="#F5A623" />
      <Text style={{ color: C.ink, fontSize: size + 1, fontWeight: '600' }}>{value.toFixed(1)}</Text>
    </Row>
  );
}

export function Badge({ text, color = C.gold }: { text: string; color?: string }) {
  return (
    <View style={[styles.badge, { backgroundColor: color + '1A' }]}>
      <Text style={{ color, fontSize: 12, fontWeight: '700', letterSpacing: 0.2 }}>{text ? text[0].toUpperCase() + text.slice(1) : ''}</Text>
    </View>
  );
}

export function Empty({ icon = 'moon-outline', title, text }: { icon?: IconName; title: string; text?: string }) {
  return (
    <View style={{ alignItems: 'center', padding: 36, gap: 10 }}>
      <View style={{ width: 64, height: 64, borderRadius: 32, backgroundColor: C.goldSoft, alignItems: 'center', justifyContent: 'center' }}>
        <Ionicons name={icon} size={28} color={C.gold} />
      </View>
      <Text display style={{ fontSize: 20, fontWeight: '600', color: C.ink }}>{title}</Text>
      {text ? <P muted style={{ textAlign: 'center', maxWidth: 300 }}>{text}</P> : null}
    </View>
  );
}

export function Loading() {
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
      <Backdrop />
      <ActivityIndicator color={C.gold} />
    </View>
  );
}

export function Row({ children, style, gap = 10 }: { children: ReactNode; style?: StyleProp<ViewStyle>; gap?: number }) {
  return <View style={[{ flexDirection: 'row', alignItems: 'center', gap }, style]}>{children}</View>;
}

/** True inside a three-across row on a phone, where tiles use tighter padding and type. */
const CompactStats = createContext(false);

/** How many tiles per row so every row is full: 3 fills one phone row; 5 and 6 split into threes on desktop. */
function statsPerRow(count: number, wide: boolean) {
  if (!wide) return count === 3 ? 3 : 2;
  if (count <= 4) return Math.max(2, count);
  return count === 5 || count === 6 || count === 9 ? 3 : 4;
}

/**
 * Stat tiles in neat rows of equal width, chosen so rows come out full: three in one row, four as 2+2 on phones
 * and one row on desktop, six as 3+3 on desktop. A short last row is padded so a lone tile never stretches.
 */
export function Stats({ children, perRow }: { children: ReactNode; perRow?: number }) {
  const wide = useWide();
  const items = Children.toArray(children).filter(Boolean);
  const n = perRow ?? statsPerRow(items.length, wide);
  const rows: ReactNode[][] = [];
  for (let i = 0; i < items.length; i += n) rows.push(items.slice(i, i + n));
  return (
    <CompactStats.Provider value={!wide && n >= 3}>
    <View style={{ gap: 10 }}>
      {rows.map((row, i) => (
        <View key={i} style={{ flexDirection: 'row', gap: 10 }}>
          {row.map((child, j) => <View key={j} style={{ flex: 1 }}>{child}</View>)}
          {Array.from({ length: n - row.length }).map((_, j) => <View key={`pad${j}`} style={{ flex: 1 }} />)}
        </View>
      ))}
    </View>
    </CompactStats.Provider>
  );
}

/** Cards in `cols` columns on desktop; a single column on phones. */
/** `cols` applies on wide screens; `phoneCols` (default 1) on phones, e.g. 2 for a photo grid. */
export function Grid({ cols = 2, phoneCols = 1, children, gap = 16 }: { cols?: number; phoneCols?: number; children: ReactNode; gap?: number }) {
  const wide = useWide();
  const items = Children.toArray(children).filter(Boolean);
  const n = wide ? cols : phoneCols;
  if (n < 2) return <View style={{ gap }}>{items}</View>;
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -gap / 2, rowGap: gap }}>
      {items.map((child, i) => (
        <View key={i} style={{ width: `${100 / n}%`, paddingHorizontal: gap / 2 }}>{child}</View>
      ))}
    </View>
  );
}

/** Side-by-side columns on desktop (flex ratios in `weights`); stacked on phones. */
export function Columns({ children, weights, gap = 24 }: { children: ReactNode; weights?: number[]; gap?: number }) {
  const wide = useWide();
  const items = Children.toArray(children).filter(Boolean);
  if (!wide) return <>{items}</>;
  return (
    <View style={{ flexDirection: 'row', gap, alignItems: 'flex-start' }}>
      {items.map((child, i) => <View key={i} style={{ flex: weights?.[i] ?? 1, minWidth: 0, gap: 16 }}>{child}</View>)}
    </View>
  );
}

export function Stat({ label, value, dark, icon, onPress }: { label: string; value: string; dark?: boolean; icon?: IconName; onPress?: () => void }) {
  // Long values (money with thousands separators) step down in size; `adjustsFontSizeToFit` does nothing on the web.
  const compact = useContext(CompactStats);
  const size = compact
    ? (value.length <= 7 ? 18 : value.length <= 10 ? 15 : 13)
    : (value.length <= 5 ? 24 : value.length <= 8 ? 20 : value.length <= 13 ? 17 : 15);
  // The press target is an overlay inside the tile, so the tile's own flex layout (two per row, wrapping) is untouched.
  return (
    <Glass tint={dark ? 'dark' : 'light'} style={[styles.stat, !onPress && { paddingRight: 16 }, compact && styles.statCompact, dark && { backgroundColor: C.royal, borderColor: C.royal }]}>
      {icon && (
        <View style={[styles.statIcon, dark && { backgroundColor: 'rgba(255,255,255,0.12)' }]}>
          <Ionicons name={icon} size={16} color={dark ? C.goldLight : C.gold} />
        </View>
      )}
      <Text display={false} style={[styles.statValue, { fontSize: size }, dark && { color: C.white }]} numberOfLines={1} adjustsFontSizeToFit>{value}</Text>
      <Text style={[styles.statLabel, compact && styles.statLabelCompact, dark && { color: 'rgba(255,255,255,0.7)' }]} numberOfLines={2}>{label}</Text>
      {onPress && <Ionicons name={compact ? 'arrow-forward' : 'chevron-forward'} size={14} color={dark ? 'rgba(255,255,255,0.5)' : C.faint} style={[styles.statChevron, compact && { top: 14, right: 12 }]} />}
      {onPress && (
        <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`${label}: ${value}`}
          style={(state) => [StyleSheet.absoluteFill, { borderRadius: radius.md },
            (state as { hovered?: boolean }).hovered && { backgroundColor: 'rgba(164,112,31,0.05)' },
            state.pressed && { backgroundColor: 'rgba(0,0,0,0.06)' }]} />
      )}
    </Glass>
  );
}

const styles = StyleSheet.create({
  footer: { position: 'absolute', left: 0, right: 0, bottom: 0, backgroundColor: C.white, borderTopWidth: 1, borderTopColor: C.edge },
  footerInner: { width: '100%', maxWidth: MaxWidth, alignSelf: 'center', paddingHorizontal: 18, paddingTop: 12, paddingBottom: 12, gap: 8 },
  glass: { borderRadius: radius.lg, borderWidth: 1, overflow: 'hidden' },
  inner: { width: '100%', maxWidth: MaxWidth, alignSelf: 'center', gap: 16, flexGrow: 1 },
  padded: { paddingHorizontal: 18, paddingTop: 10 },
  brandMark: { width: 30, height: 30 },
  brandMarkLarge: { width: 52, height: 52 },
  brandTextLarge: { fontSize: 26, color: C.maroon, fontWeight: '700', letterSpacing: -0.4 },
  brandTag: { fontSize: 11, color: C.gold, fontWeight: '600', letterSpacing: 1.6, textTransform: 'uppercase' },
  brandText: { fontSize: 17, color: C.maroon, fontWeight: '700', letterSpacing: -0.3 },
  brandFull: { width: 230, height: 135, alignSelf: 'center' },
  h1: { fontSize: 28, color: C.ink, fontWeight: '600', letterSpacing: -0.4, lineHeight: 34 },
  h2: { fontSize: 20, color: C.ink, fontWeight: '700', letterSpacing: -0.3, lineHeight: 26 },
  label: { fontSize: 13, color: C.muted, fontWeight: '500', lineHeight: 18 },
  p: { fontSize: 15, color: C.ink, lineHeight: 22 },
  btn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, minHeight: 52, paddingHorizontal: 22, borderRadius: radius.md },
  btnSmall: { minHeight: 38, paddingHorizontal: 14, borderRadius: radius.sm },
  btnText: { fontSize: 15, fontWeight: '600' },
  card: { padding: 18, gap: 12, backgroundColor: C.white, borderRadius: radius.lg, borderWidth: 1, borderColor: C.edge },
  listRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 13, minHeight: 52 },
  listRowBorder: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line },
  listIcon: { width: 32, height: 32, borderRadius: 9, alignItems: 'center', justifyContent: 'center', backgroundColor: C.fill },
  fieldLabel: { fontSize: 13, color: C.muted, fontWeight: '600', marginLeft: 2 },
  req: { color: C.red, fontWeight: '700' },
  inputError: { borderColor: C.red, backgroundColor: 'rgba(217,58,43,0.04)' },
  input: { backgroundColor: C.white, borderRadius: radius.sm, paddingHorizontal: 16, paddingVertical: 14,
    fontSize: 16, color: C.ink, borderWidth: 1, borderColor: C.edge },
  chip: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 6, paddingHorizontal: 14, paddingVertical: 8, borderRadius: radius.pill,
    backgroundColor: C.white, borderWidth: 1, borderColor: C.edge },
  chipText: { color: C.ink, fontWeight: '500', fontSize: 13 },
  checkbox: { width: 22, height: 22, borderRadius: 7, borderWidth: 1.5, borderColor: C.faint, alignItems: 'center', justifyContent: 'center', marginTop: 1 },
  segment: { flexDirection: 'row', backgroundColor: C.fill, borderRadius: 12, padding: 3 },
  segmentBtn: { flex: 1, paddingVertical: 9, paddingHorizontal: 4, borderRadius: 10, alignItems: 'center' },
  segmentOn: { backgroundColor: C.white },
  segmentText: { fontSize: 14, color: C.muted, fontWeight: '600' },
  badge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: radius.pill, alignSelf: 'flex-start' },
  // minWidth keeps tiles at two per row on phones (four on wider screens), so values and labels have room.
  stat: { flex: 1, padding: 16, paddingRight: 28, gap: 6, minHeight: 92, justifyContent: 'flex-end', borderRadius: radius.md },
  statIcon: { width: 30, height: 30, borderRadius: 15, backgroundColor: C.goldSoft, alignItems: 'center', justifyContent: 'center', marginBottom: 2 },
  statCompact: { padding: 12, paddingRight: 12, minHeight: 80, justifyContent: 'flex-start' },
  statLabelCompact: { fontSize: 12, lineHeight: 15, minHeight: 30 },
  statChevron: { position: 'absolute', top: 12, right: 12 },
  // Sans with lining, tabular figures: money and counts line up and read cleanly at a glance.
  statValue: { fontSize: 24, color: C.ink, fontWeight: '700', letterSpacing: -0.6, fontVariant: ['tabular-nums', 'lining-nums'] },
  statLabel: { fontSize: 13, color: C.muted, fontWeight: '500', lineHeight: 17 },
});

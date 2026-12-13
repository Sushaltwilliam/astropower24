import { Tabs } from 'expo-router/js-tabs';
import type { ComponentProps, ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from '@/components/text';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { C, radius } from '@/constants/theme';
import { useAuth } from '@/lib/auth';
import { SIDEBAR_WIDTH, useWide } from '@/lib/layout';

import { Avatar, Brand, Ionicons, IconName } from './ui';

/** [route, label, icon, optional shorter label for the phone tab bar] */
type Tab = [string, string, IconName, string?];
type TabBarProps = Parameters<NonNullable<ComponentProps<typeof Tabs>['tabBar']>>[0];

/**
 * Navigation shared by the customer, astrologer and admin areas: a floating frosted
 * tab bar on phones, a sidebar on desktop-width screens.
 */
/** Small extras beside a sidebar item: a count/amount on the right, or a red dot. */
export type SideInfo = Record<string, { text?: string; live?: boolean; dot?: boolean }>;

export function GlassTabs({ tabs, area, centre, useBadges, useSideInfo }: {
  tabs: Tab[]; area: string;
  /** A round action button in the middle of the phone tab bar (the astrologer's online switch). */
  centre?: ReactNode;
  /** Small count bubbles on tabs, e.g. { history: 2 }. Called as a hook inside the bar. */
  useBadges?: () => Record<string, number>;
  /** Extras for the desktop sidebar (counts, balance, dots). Called as a hook inside the sidebar. */
  useSideInfo?: () => SideInfo;
}) {
  const wide = useWide();
  return (
    <Tabs
      tabBar={(props) => (wide ? <Sidebar {...props} tabs={tabs} area={area} useSideInfo={useSideInfo} /> : <PhoneBar {...props} tabs={tabs} centre={centre} useBadges={useBadges} />)}
      screenOptions={{ headerShown: false, tabBarPosition: wide ? 'left' : 'bottom' }}>
      {tabs.map(([name, title]) => <Tabs.Screen key={name} name={name} options={{ title }} />)}
    </Tabs>
  );
}

/**
 * The floating phone tab bar. Drawn by hand so every tab gets an equal share of the
 * width with no built-in padding: seven admin tabs then fit a 360px phone with whole
 * labels, instead of "Expe…" and "Finan…".
 */
function PhoneBar({ state, navigateToTab, tabs, centre, useBadges }: TabBarProps & { tabs: Tab[]; centre?: ReactNode; useBadges?: () => Record<string, number> }) {
  const insets = useSafeAreaInsets();
  const crowded = tabs.length > 5;
  const active = state.routes[state.index]?.name;
  const badges = (useBadges ?? noBadges)();
  const half = Math.ceil(tabs.length / 2);

  return (
    <View style={[styles.phone, { paddingBottom: Math.max(insets.bottom, 6) }]}>
      <View style={styles.phoneRow}>
        {tabs.map(([name, title, icon, short], i) => {
          const on = name === active;
          const route = state.routes.find((r) => r.name === name);
          const count = badges[name] || 0;
          return [
            centre && i === half ? <View key="centre" style={styles.centreSlot}>{centre}</View> : null,
            <Pressable key={name} accessibilityRole="tab" accessibilityState={{ selected: on }} accessibilityLabel={count ? `${title}, ${count} new` : title}
              onPress={() => { if (route && !on) navigateToTab(route.key); }}
              style={({ pressed }) => [styles.phoneItem, pressed && { opacity: 0.7 }]}>
              <View>
                <Ionicons name={(on ? icon : `${icon}-outline`) as IconName} size={23} color={on ? C.gold : C.muted} />
                {count > 0 && <View style={styles.badge}><Text allowFontScaling={false} style={styles.badgeText}>{count > 9 ? '9+' : count}</Text></View>}
              </View>
              <Text numberOfLines={1} allowFontScaling={false} style={[styles.phoneLabel, crowded && styles.phoneLabelSmall, on && { color: C.gold }]}>
                {short ?? title}
              </Text>
            </Pressable>,
          ];
        })}
      </View>
    </View>
  );
}

function Sidebar({ state, navigateToTab, tabs, area, useSideInfo }: TabBarProps & { tabs: Tab[]; area: string; useSideInfo?: () => SideInfo }) {
  const { user, signOut } = useAuth();
  const active = state.routes[state.index]?.name;
  const info = (useSideInfo ?? noInfo)();

  return (
    <View style={styles.side}>
      <View style={{ gap: 6, paddingHorizontal: 10 }}>
        <Brand />
        <Text style={styles.area}>{area}</Text>
      </View>

      <View style={{ gap: 4, marginTop: 28 }}>
        {tabs.map(([name, title, icon]) => {
          const on = name === active;
          const route = state.routes.find((r) => r.name === name);
          return (
            <Pressable key={name} accessibilityRole="link" accessibilityState={{ selected: on }}
              onPress={() => { if (route && !on) navigateToTab(route.key); }}
              style={({ hovered, pressed }: any) => [styles.item, on && styles.itemOn, !on && (hovered || pressed) && styles.itemHover]}>
              <Ionicons name={(on ? icon : `${icon}-outline`) as IconName} size={20} color={on ? C.white : C.muted} />
              <Text style={[styles.itemText, { flex: 1 }, on && { color: C.white }]} numberOfLines={1}>{title}</Text>
              {info[name]?.live && info[name]?.text ? (
                <View style={[styles.livePill, on && { backgroundColor: 'rgba(255,255,255,0.18)', borderColor: 'transparent' }]}>
                  <Text style={[styles.liveText, on && { color: C.white }]}>{info[name]?.text}</Text>
                </View>
              ) : info[name]?.text ? (
                <Text style={[styles.sideMeta, on && { color: C.goldLight }]}>{info[name]?.text}</Text>
              ) : null}
              {info[name]?.dot ? <View style={[styles.sideDot, on && { backgroundColor: C.goldLight }]} /> : null}
            </Pressable>
          );
        })}
      </View>

      <View style={{ flex: 1 }} />

      {user && (
        <View style={styles.me}>
          <Avatar name={user.name || user.email || 'A'} size={38} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.meName} numberOfLines={1}>{user.name || 'Administrator'}</Text>
            <Text style={styles.meSub} numberOfLines={1}>{user.phone || user.email}</Text>
          </View>
          <Pressable onPress={signOut} hitSlop={8} accessibilityLabel="Sign out" style={styles.out}>
            <Ionicons name="log-out-outline" size={19} color={C.muted} />
          </Pressable>
        </View>
      )}
    </View>
  );
}

const noBadges = () => ({} as Record<string, number>);
const noInfo = () => ({} as SideInfo);

const styles = StyleSheet.create({
  centreSlot: { width: 72, alignItems: 'center', justifyContent: 'flex-start', alignSelf: 'stretch' },
  badge: { position: 'absolute', top: -5, right: -9, minWidth: 17, height: 17, borderRadius: 9, paddingHorizontal: 4, backgroundColor: C.royal,
    alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderColor: C.white },
  badgeText: { color: C.white, fontSize: 10, fontWeight: '700' },
  side: { width: SIDEBAR_WIDTH, paddingVertical: 26, paddingHorizontal: 14, backgroundColor: C.white, borderRightWidth: 1, borderRightColor: C.edge },
  // Docked to the bottom edge, full width: a plain bar with a hairline on top.
  phone: { position: 'absolute', left: 0, right: 0, bottom: 0, backgroundColor: C.white, borderTopWidth: 1, borderTopColor: C.edge },
  phoneRow: { flexDirection: 'row', alignItems: 'center', height: 58, paddingHorizontal: 4 },
  phoneItem: { flex: 1, minWidth: 0, alignItems: 'center', justifyContent: 'center', gap: 4 },
  phoneLabel: { fontSize: 11, fontWeight: '600', color: C.muted, textAlign: 'center', maxWidth: '100%' },
  phoneLabelSmall: { fontSize: 11, letterSpacing: -0.1 },
  area: { fontSize: 12, fontWeight: '600', color: C.muted, marginLeft: 38 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 11, paddingHorizontal: 12, borderRadius: radius.sm },
  itemOn: { backgroundColor: C.royal },
  itemHover: { backgroundColor: C.royalSoft },
  itemText: { fontSize: 15, fontWeight: '600', color: C.ink },
  sideMeta: { fontSize: 13, fontWeight: '600', color: C.muted },
  livePill: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999, backgroundColor: C.greenSoft, borderWidth: 1, borderColor: 'rgba(36,138,61,0.25)' },
  liveText: { fontSize: 11, fontWeight: '700', color: C.green },
  sideDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: C.red },
  me: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10, borderRadius: radius.md, backgroundColor: C.bg, borderWidth: 1, borderColor: C.edge },
  meName: { fontSize: 15, fontWeight: '600', color: C.ink },
  meSub: { fontSize: 12, color: C.muted },
  out: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
});

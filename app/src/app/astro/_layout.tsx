import { useEffect } from 'react';
import { Pressable, StyleSheet } from 'react-native';

import { GlassTabs } from '@/components/glass-tabs';
import { Ionicons, notify } from '@/components/ui';
import { C } from '@/constants/theme';
import { setOnline, useAstroStatus, watchAstroStatus } from '@/lib/astro-status';

/** The lightning button in the middle of the tab bar: go online or offline from any tab. */
function OnlineButton() {
  const { online, busy } = useAstroStatus();
  const flip = async () => {
    // The button's colour and the status line on Today show the result; only failures need words.
    try {
      await setOnline(!online);
    } catch (e: any) {
      notify(e.message);
    }
  };
  return (
    <Pressable onPress={flip} disabled={busy} accessibilityRole="switch" accessibilityState={{ checked: online }}
      accessibilityLabel={online ? 'Go offline' : 'Go online'}
      style={({ pressed }) => [styles.fab, { backgroundColor: online ? C.gold : C.faint }, pressed && { opacity: 0.85 }]}>
      <Ionicons name={online ? 'flash' : 'flash-off'} size={24} color={C.white} />
    </Pressable>
  );
}

function useBadges() {
  const { waiting } = useAstroStatus();
  return { history: waiting };
}

export default function AstrologerTabs() {
  useEffect(() => watchAstroStatus(), []);
  return (
    <GlassTabs area="Astrologer studio" centre={<OnlineButton />} useBadges={useBadges} tabs={[
      ['index', 'Today', 'pulse'],
      ['history', 'Sessions', 'time'],
      ['earnings', 'Earnings', 'cash'],
      ['profile', 'Profile', 'id-card'],
    ]} />
  );
}

const styles = StyleSheet.create({
  fab: { width: 58, height: 58, borderRadius: 29, marginTop: -20, alignItems: 'center', justifyContent: 'center', borderWidth: 4, borderColor: C.bg },
});

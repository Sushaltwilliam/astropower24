import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from '@/components/text';

import { SponsoredTag } from '@/components/astro-card';
import { BarChart } from '@/components/charts';
import { Card, H2, Ionicons, Loading, P, Row, Screen, Stat, Stats } from '@/components/ui';
import { C } from '@/constants/theme';
import { api, cached, rupees } from '@/lib/api';

export interface AdStats {
  active: boolean; budget_paise: number; cpc_paise: number; spent_paise: number; remaining_paise: number | null; exhausted: boolean;
  impressions: number; clicks: number; ctr: number; daily: { date: string; impressions: number; clicks: number; spend_paise: number }[];
}

const day = (iso: string) => String(new Date(iso + 'T00:00:00').getDate());

/** The astrologer's sponsored placement: is it running, how many people saw and tapped it, and what it cost. */
export default function AstroAds() {
  const [s, setS] = useState<AdStats | null>(() => cached('/panel/ads') || null);
  const load = useCallback(() => api<AdStats>('/panel/ads').then(setS).catch(() => {}), []);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  if (!s) return <Screen tabs={false} edges={[]}><Loading /></Screen>;

  const state = s.exhausted ? ['Budget used up', C.orange] : s.active ? ['Running', C.green] : ['Not running', C.muted];
  return (
    <Screen tabs={false} edges={[]} onRefresh={load}>
      <Card>
        <Row style={{ justifyContent: 'space-between' }}>
          <Row gap={8}><SponsoredTag /><Text style={styles.title}>Your promotion</Text></Row>
          <Row gap={6}><View style={[styles.dot, { backgroundColor: state[1] }]} /><Text style={[styles.state, { color: state[1] }]}>{state[0]}</Text></Row>
        </Row>
        <P muted>
          {s.active
            ? `Your profile appears in the "Ad" slots on the Home and Experts screens, picked at random among promoted astrologers. You pay ${rupees(s.cpc_paise)} for each customer who taps it.`
            : 'Promotion shows your profile at the top of Home and Experts with an "Ad" label. Contact AstroPower24 support to start a campaign.'}
        </P>
      </Card>

      <Stats>
        <Stat label="Impressions" value={String(s.impressions)} />
        <Stat label="Clicks" value={String(s.clicks)} />
        <Stat label="Click rate" value={`${s.ctr}%`} />
      </Stats>
      <Stats>
        <Stat label="Spent" value={rupees(s.spent_paise)} />
        <Stat label="Budget" value={s.budget_paise ? rupees(s.budget_paise) : 'No cap'} />
        <Stat label="Left" value={s.remaining_paise != null ? rupees(s.remaining_paise) : '—'} />
      </Stats>

      <Card>
        <H2>Last 14 days</H2>
        <Text style={styles.label}>Impressions</Text>
        <BarChart height={90} color={C.gold} data={s.daily.map((d) => ({ label: day(d.date), value: d.impressions }))} />
        <Text style={styles.label}>Clicks</Text>
        <BarChart height={70} color={C.royal} data={s.daily.map((d) => ({ label: day(d.date), value: d.clicks }))} />
      </Card>

      <Row gap={8} style={styles.note}>
        <Ionicons name="information-circle-outline" size={16} color={C.muted} />
        <Text style={styles.noteText}>Each customer counts once per half hour, so repeated views or taps by the same person are not charged twice.</Text>
      </Row>
    </Screen>
  );
}

const styles = StyleSheet.create({
  title: { fontSize: 17, fontWeight: '700', color: C.ink },
  dot: { width: 8, height: 8, borderRadius: 4 },
  state: { fontSize: 13, fontWeight: '700' },
  label: { fontSize: 12, fontWeight: '600', color: C.muted, marginTop: 4 },
  note: { alignItems: 'flex-start', paddingHorizontal: 4 },
  noteText: { flex: 1, fontSize: 12, color: C.muted, lineHeight: 17 },
});

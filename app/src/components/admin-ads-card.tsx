import { useEffect, useState } from 'react';
import { Switch, View } from 'react-native';
import { Text } from '@/components/text';

import type { AdStats } from '@/app/astro-ads';
import { Button, Card, Field, H2, Label, notify, Row, Stat, Stats } from '@/components/ui';
import { C } from '@/constants/theme';
import { api, rupees } from '@/lib/api';

/** Admin control for one astrologer's sponsored placement: on/off, budget, cost per click, and its numbers. */
export function AdminAdsCard({ astrologerId }: { astrologerId: number }) {
  const [s, setS] = useState<AdStats | null>(null);
  const [active, setActive] = useState(false);
  const [budget, setBudget] = useState('');
  const [cpc, setCpc] = useState('5');
  const [busy, setBusy] = useState(false);
  const fill = (d: AdStats) => { setS(d); setActive(d.active); setBudget(d.budget_paise ? String(d.budget_paise / 100) : ''); setCpc(String(d.cpc_paise / 100)); };
  useEffect(() => { api<AdStats>(`/admin/astrologers/${astrologerId}/ads`).then(fill).catch(() => {}); }, [astrologerId]);

  const save = async () => {
    setBusy(true);
    try {
      const d = await api<AdStats>(`/admin/astrologers/${astrologerId}/ads`, {
        method: 'PUT', body: { active, budget_paise: Math.round((+budget || 0) * 100), cpc_paise: Math.round((+cpc || 5) * 100) },
      });
      fill(d);
      notify(d.active ? 'Promotion is running' : 'Promotion stopped');
    } catch (e: any) { notify(e.message); } finally { setBusy(false); }
  };

  return (
    <Card>
      <Row style={{ justifyContent: 'space-between' }}>
        <H2>Sponsored promotion</H2>
        <Switch value={active} onValueChange={setActive} trackColor={{ true: C.gold, false: C.line }} thumbColor={C.white} />
      </Row>
      <Label>Shown with an “Ad” label on Home and Experts, rotated at random among promoted astrologers. Spend is clicks × cost per click.</Label>
      <Row style={{ alignItems: 'flex-start' }}>
        <View style={{ flex: 1 }}><Field label="Budget (₹, empty = no cap)" value={budget} onChangeText={(v) => setBudget(v.replace(/[^\d.]/g, ''))} keyboardType="decimal-pad" /></View>
        <View style={{ flex: 1 }}><Field label="Cost per click (₹)" value={cpc} onChangeText={(v) => setCpc(v.replace(/[^\d.]/g, ''))} keyboardType="decimal-pad" /></View>
      </Row>
      <Button kind="dark" title="Save promotion" onPress={save} loading={busy} />
      {s && (
        <>
          <Stats>
            <Stat label="Impressions" value={String(s.impressions)} />
            <Stat label="Clicks" value={`${s.clicks} · ${s.ctr}%`} />
            <Stat label="Spent" value={rupees(s.spent_paise)} />
          </Stats>
          {s.exhausted && <Text style={{ color: C.orange, fontSize: 13 }}>Budget used up: the promotion is no longer shown.</Text>}
        </>
      )}
    </Card>
  );
}

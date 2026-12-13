import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import { Text } from '@/components/text';

import { BarChart, RankBars, ShareBar } from '@/components/charts';
import { Button, Card, Columns, H2, Ionicons, Label, Loading, notify, Row, Screen, Segmented, Stat, Stats } from '@/components/ui';
import { C } from '@/constants/theme';
import { api, API_URL, getToken, rupees } from '@/lib/api';

type Period = 'day' | 'week' | 'month' | 'year';
type Region = 'RJ' | 'IN' | 'INTL';
type Filter = 'ALL' | Region;
interface Bucket { region: 'RJ' | 'IN' | 'INTL'; label: string; recharges: number; taxable_paise: number; cgst_paise: number; sgst_paise: number; igst_paise: number; gst_paise: number; total_paise: number }
interface Leader { astrologer_id: number; display_name: string; requests: number; earnings_paise: number; minutes: number; sessions: number }
interface Report {
  period: Period; label: string; buckets: Bucket[]; totals: Omit<Bucket, 'region' | 'label'>;
  series: { label: string; total_paise: number }[];
  consultations: { sessions: number; gross_paise: number; astrologer_share_paise: number; commission_paise: number };
  top_by_demand: Leader[]; top_by_earnings: Leader[];
}

const COLORS = { RJ: C.maroon, IN: C.gold, INTL: '#3B6E8F' };
const NAMES = { RJ: 'Rajasthan', IN: 'Rest of India', INTL: 'International' };
const SHORT = { RJ: 'Rajasthan', IN: 'India', INTL: 'Overseas' };
const whole = (p: number) => rupees(Math.round(p / 100) * 100);

/** Revenue for GST filing: recharges split into Rajasthan (CGST + SGST), rest of India (IGST) and international. */
export default function AdminRevenue() {
  const [period, setPeriod] = useState<Period>('month');
  const [offset, setOffset] = useState(0);
  const [data, setData] = useState<Report | null>(null);
  const [region, setRegion] = useState<Filter>('ALL');
  const load = useCallback(() => {
    api<Report>(`/admin/revenue?period=${period}&offset=${offset}`).then(setData).catch((e) => notify(e.message));
  }, [period, offset]);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const exportCsv = async () => {
    if (Platform.OS !== 'web') return notify('Export on the web portal', 'Open the admin portal in a browser to download the spreadsheet.');
    try {
      const r = await fetch(`${API_URL}/admin/revenue.csv?period=${period}&offset=${offset}`, { headers: { Authorization: `Bearer ${getToken() || ''}` } });
      if (!r.ok) throw new Error('Export failed');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(await r.blob());
      a.download = `astropower24-gst-${period}-${(data?.label || '').replace(/\s+/g, '-')}.csv`;
      a.click();
      URL.revokeObjectURL(a.href);
    } catch (e: any) { notify('Could not export', e.message); }
  };

  return (
    <Screen tabs={false} edges={[]} onRefresh={load}>
      <Segmented value={period} onChange={(p) => { setPeriod(p); setOffset(0); }} options={[['day', 'Day'], ['week', 'Week'], ['month', 'Month'], ['year', 'Year']]} />
      <Row style={{ justifyContent: 'space-between' }}>
        <Pressable onPress={() => setOffset((o) => o + 1)} hitSlop={8} style={styles.nav} accessibilityLabel="Previous period"><Ionicons name="chevron-back" size={18} color={C.ink} /></Pressable>
        <Text style={styles.period}>{data?.label || ' '}</Text>
        <Pressable onPress={() => setOffset((o) => Math.max(0, o - 1))} disabled={offset === 0} hitSlop={8} style={[styles.nav, offset === 0 && { opacity: 0.3 }]} accessibilityLabel="Next period">
          <Ionicons name="chevron-forward" size={18} color={C.ink} />
        </Pressable>
      </Row>

      {!data ? <Loading /> : (
        <>
          {/* Where the money came from: one box per GST region; tap a box (or the filter) to see only that region. */}
          <Segmented<Filter> value={region} onChange={setRegion}
            options={[['ALL', 'All'], ['RJ', SHORT.RJ], ['IN', SHORT.IN], ['INTL', SHORT.INTL]]} />
          <Row gap={8} style={{ alignItems: 'stretch' }}>
            {data.buckets.map((b) => {
              const on = region === b.region;
              const share = data.totals.total_paise ? Math.round((b.total_paise / data.totals.total_paise) * 100) : 0;
              return (
                <Pressable key={b.region} onPress={() => setRegion(on ? 'ALL' : b.region)} accessibilityRole="button" accessibilityState={{ selected: on }}
                  style={({ pressed }) => [styles.regionBox, on && { borderColor: COLORS[b.region], backgroundColor: C.bg },
                    region !== 'ALL' && !on && { opacity: 0.55 }, pressed && { opacity: 0.8 }]}>
                  <Row gap={6}><View style={[styles.swatch, { backgroundColor: COLORS[b.region] }]} /><Text style={styles.regionName} numberOfLines={1}>{SHORT[b.region]}</Text></Row>
                  <Text style={styles.regionTotal} numberOfLines={1} adjustsFontSizeToFit>{whole(b.total_paise)}</Text>
                  <Text style={styles.regionMeta}>{share}% · {b.recharges} {b.recharges === 1 ? 'recharge' : 'recharges'}</Text>
                  <Text style={styles.regionMeta}>GST {whole(b.gst_paise)}</Text>
                </Pressable>
              );
            })}
          </Row>

          {(() => {
            const sel = region === 'ALL' ? data.totals : data.buckets.find((b) => b.region === region)!;
            return (
              <Stats>
                <Stat dark label={region === 'ALL' ? 'Collected (with GST)' : `${NAMES[region]} collected`} value={whole(sel.total_paise)} />
                <Stat label="GST collected" value={whole(sel.gst_paise)} />
                <Stat label="Recharges" value={String(sel.recharges)} />
              </Stats>
            );
          })()}

          <Card>
            <H2>{region === 'ALL' ? 'GST buckets' : `${NAMES[region]} GST`}</H2>
            {region === 'ALL' && <ShareBar format={whole} parts={data.buckets.map((b) => ({ label: NAMES[b.region], value: b.total_paise, color: COLORS[b.region] }))} />}
            {data.buckets.filter((b) => region === 'ALL' || b.region === region).map((b) => (
              <View key={b.region} style={styles.bucket}>
                <Row style={{ justifyContent: 'space-between' }}>
                  <Row gap={8}><View style={[styles.swatch, { backgroundColor: COLORS[b.region] }]} /><Text style={styles.bucketName}>{b.label}</Text></Row>
                  <Text style={styles.bucketTotal}>{whole(b.total_paise)}</Text>
                </Row>
                <View style={styles.grid}>
                  <Cell label="Recharges" value={String(b.recharges)} />
                  <Cell label="Taxable value" value={rupees(b.taxable_paise, 2)} />
                  {b.region === 'RJ' ? (
                    <>
                      <Cell label="CGST" value={rupees(b.cgst_paise, 2)} />
                      <Cell label="SGST" value={rupees(b.sgst_paise, 2)} />
                    </>
                  ) : <Cell label={b.region === 'INTL' ? 'GST' : 'IGST'} value={rupees(b.igst_paise, 2)} />}
                </View>
              </View>
            ))}
            <Button kind="outline" small icon="download-outline" title="Download for GST filing (CSV)" onPress={exportCsv} />
          </Card>

          <Card>
            <H2>Collected over time</H2>
            <BarChart height={130} color={C.maroon} format={whole} labelEvery={data.series.length > 14 ? Math.ceil(data.series.length / 7) : 1}
              data={data.series.map((s) => ({ label: s.label, value: s.total_paise }))} />
          </Card>

          <Stats>
            <Stat label="Paid sessions" value={String(data.consultations.sessions)} />
            <Stat label="Consultation value" value={whole(data.consultations.gross_paise)} />
            <Stat dark label="Platform commission" value={whole(data.consultations.commission_paise)} />
          </Stats>

          <Columns>
            <Card>
              <H2>Top astrologers by demand</H2>
              <Label>Requests received, accepted or not</Label>
              <RankBars color={C.gold} rows={data.top_by_demand.map((l) => ({ key: l.astrologer_id, label: l.display_name, value: l.requests,
                sub: `${l.sessions} sessions · ${l.minutes} min`, onPress: () => router.push(`/admin-expert/${l.astrologer_id}`) }))} />
            </Card>
            <Card>
              <H2>Top astrologers by earnings</H2>
              <Label>Their share of paid sessions</Label>
              <RankBars color={C.maroon} format={whole} rows={data.top_by_earnings.map((l) => ({ key: l.astrologer_id, label: l.display_name, value: l.earnings_paise,
                sub: `${l.requests} requests · ${l.minutes} min`, onPress: () => router.push(`/admin-expert/${l.astrologer_id}`) }))} />
            </Card>
          </Columns>
          <Label>Times are India time. International GST uses the rate in Settings; confirm the treatment with your accountant.</Label>
        </>
      )}
    </Screen>
  );
}

function Cell({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.cell}>
      <Text style={styles.cellLabel}>{label}</Text>
      <Text style={styles.cellValue}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  regionBox: { flex: 1, minWidth: 0, gap: 3, padding: 12, borderRadius: 14, borderWidth: 1.5, borderColor: C.edge, backgroundColor: C.white },
  regionName: { fontSize: 12, fontWeight: '700', color: C.muted, flexShrink: 1 },
  regionTotal: { fontSize: 20, fontWeight: '800', color: C.ink, letterSpacing: -0.3 },
  regionMeta: { fontSize: 11, color: C.muted },
  nav: { width: 36, height: 36, borderRadius: 18, borderWidth: 1, borderColor: C.edge, backgroundColor: C.white, alignItems: 'center', justifyContent: 'center' },
  period: { fontSize: 16, fontWeight: '700', color: C.ink },
  bucket: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line, paddingTop: 12, gap: 8 },
  swatch: { width: 10, height: 10, borderRadius: 3 },
  bucketName: { fontSize: 14, fontWeight: '700', color: C.ink },
  bucketTotal: { fontSize: 16, fontWeight: '700', color: C.ink },
  grid: { flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -4 },
  cell: { width: '50%', padding: 4 },
  cellLabel: { fontSize: 11, color: C.muted, fontWeight: '600' },
  cellValue: { fontSize: 14, fontWeight: '600', color: C.ink },
});

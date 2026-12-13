import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text, TextInput } from '@/components/text';

import { PhotoCard } from '@/components/astro-card';
import { WaitlistBanner } from '@/components/waitlist-banner';
import { useSponsored } from '@/lib/sponsored';
import { Chip, Columns, Empty, Glass, Grid, H1, Ionicons, Row, Screen, Segmented } from '@/components/ui';
import { C, radius } from '@/constants/theme';
import { api, cached } from '@/lib/api';
import { useWide } from '@/lib/layout';
import { useT } from '@/lib/i18n';
import { Astrologer } from '@/lib/types';

type Sort = 'popular' | 'rating' | 'price_low' | 'experience';
const SORTS: [Sort, string][] = [['popular', 'Popular'], ['rating', 'Rating'], ['price_low', 'Price'], ['experience', 'Experience']];
const LANGS = ['Hindi', 'English', 'Tamil', 'Telugu', 'Kannada', 'Malayalam', 'Marathi', 'Bengali', 'Gujarati', 'Punjabi'];

export default function FindAstrologer() {
  const wide = useWide();
  const { t } = useT();
  const params = useLocalSearchParams<{ topic?: string; online?: string; skill?: string }>();
  const [skills, setSkills] = useState<string[]>(() => cached('/astrologers/skills') || []);
  const [topics, setTopics] = useState<string[]>(() => cached('/astrologers/topics') || []);
  const [skill, setSkill] = useState(params.skill || '');
  const [topic, setTopic] = useState(params.topic || '');
  const [language, setLanguage] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  // Opening Experts from a Home topic button (again) selects that topic.
  const [lastParam, setLastParam] = useState(`${params.topic}|${params.online}|${params.skill}`);
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<Sort>('popular');
  const [onlineOnly, setOnlineOnly] = useState(params.online === '1');
  if (`${params.topic}|${params.online}|${params.skill}` !== lastParam) {
    setLastParam(`${params.topic}|${params.online}|${params.skill}`);
    setTopic(params.topic || '');
    setSkill(params.skill || '');
    if (params.online === '1') setOnlineOnly(true);
  }
  // The whole list is fetched once and filtered here, so every chip and keystroke answers instantly.
  const [all, setAll] = useState<Astrologer[]>(() => cached('/astrologers') || []);
  const sponsored = useSponsored('experts', 2);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    api<string[]>('/astrologers/skills').then(setSkills).catch(() => {});
    api<string[]>('/astrologers/topics').then(setTopics).catch(() => {});
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try { setAll(await api<Astrologer[]>('/astrologers')); } catch {}
    setLoading(false);
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const list = useMemo(() => filterExperts(all, { q, skill, topic, language, sort, onlineOnly }), [all, q, skill, topic, language, sort, onlineOnly]);
  const online = list.filter((a) => a.is_online).length;
  const extra = (skill ? 1 : 0) + (language ? 1 : 0);

  return (
    <Screen refreshing={loading} onRefresh={load}>
      <H1>{t('Experts')}</H1>
      <WaitlistBanner />
      <Columns weights={[3, 2]}>
        <Glass strong style={styles.search}>
          <Ionicons name="search" size={19} color={C.muted} />
          <TextInput value={q} onChangeText={setQ} placeholder={t('Name or specialty')} placeholderTextColor={C.faint} style={styles.searchInput} returnKeyType="search" />
          {q ? (
            <Pressable onPress={() => setQ('')} hitSlop={10}><Ionicons name="close-circle" size={19} color={C.faint} /></Pressable>
          ) : null}
        </Glass>
        <Segmented value={sort} options={SORTS.map(([k, v]) => [k, t(v)] as [Sort, string])} onChange={setSort} />
      </Columns>

      <PromptCard topic={topic} onPick={(x) => setTopic(topic === x ? '' : x)} />

      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: wide ? 0 : -18, flexGrow: 0 }} contentContainerStyle={{ gap: 8, paddingHorizontal: wide ? 0 : 18 }}>
        <Chip icon={showFilters ? 'options' : 'options-outline'} label={extra ? `${t('Filters')} · ${extra}` : t('Filters')} active={showFilters || !!extra} onPress={() => setShowFilters(!showFilters)} />
        <Chip icon="radio-button-on" label={t('Online')} active={onlineOnly} onPress={() => setOnlineOnly(!onlineOnly)} />
        {topics.map((x) => <Chip key={x} label={t(x)} active={topic === x} onPress={() => setTopic(topic === x ? '' : x)} />)}
      </ScrollView>
      {showFilters && (
        <View style={styles.filters}>
          <Text style={styles.filterLabel}>{t('Specialty')}</Text>
          <View style={styles.wrap}>
            <Chip label={t('All')} active={!skill} onPress={() => setSkill('')} />
            {skills.map((x) => <Chip key={x} label={x} active={skill === x} onPress={() => setSkill(skill === x ? '' : x)} />)}
          </View>
          <Text style={styles.filterLabel}>{t('Language')}</Text>
          <View style={styles.wrap}>
            <Chip label={t('Any language')} active={!language} onPress={() => setLanguage('')} />
            {LANGS.map((x) => <Chip key={x} label={t(x)} active={language === x} onPress={() => setLanguage(language === x ? '' : x)} />)}
          </View>
          {extra ? <Pressable onPress={() => { setSkill(''); setLanguage(''); }} hitSlop={8}><Text style={styles.clear}>{t('Clear filters')}</Text></Pressable> : null}
        </View>
      )}

      <Text style={{ color: C.muted, fontSize: 13, marginLeft: 4 }}>
        {t('{n} experts · {m} online now', { n: list.length, m: online })}
      </Text>
      <Grid cols={4} phoneCols={2} gap={12}>
        {[...sponsored, ...list.filter((a) => !sponsored.some((s) => s.id === a.id))].map((a) => <PhotoCard key={(a.sponsored ? 'ad-' : '') + a.id} a={a} />)}
      </Grid>
      {!loading && !list.length && <Empty icon="search" title={t('No experts found')} text={t('Try another topic, language or specialty, or turn off the Online filter.')} />}
    </Screen>
  );
}

/** Same rules as the server's /astrologers query, applied locally so filters never wait for the network. */
function filterExperts(all: Astrologer[], f: { q: string; skill: string; topic: string; language: string; sort: Sort; onlineOnly: boolean }) {
  const has = (xs: string[] | undefined, v: string) => !v || (xs || []).some((x) => x.toLowerCase() === v.toLowerCase());
  const q = f.q.trim().toLowerCase();
  const rows = all.filter((a) => (!f.onlineOnly || a.is_online) && has(a.skills, f.skill) && has(a.topics, f.topic) && has(a.languages, f.language)
    && (!q || a.display_name.toLowerCase().includes(q) || (a.bio || '').toLowerCase().includes(q) || a.skills.some((x) => x.toLowerCase().includes(q)) || (a.topics || []).some((x) => x.toLowerCase().includes(q))));
  const keys: Record<Sort, (a: Astrologer) => number[]> = {
    popular: (a) => [-Number(a.is_online), -(a.total_minutes || 0), -a.rating_avg],
    rating: (a) => [-Number(a.is_online), -a.rating_avg, -a.rating_count],
    price_low: (a) => [-Number(a.is_online), a.chat_rate_paise],
    experience: (a) => [-Number(a.is_online), -a.experience_years],
  };
  const key = keys[f.sort];
  return rows.map((a) => [key(a), a] as const).sort(([x], [y]) => { for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] - y[i]; return 0; }).map(([, a]) => a);
}

// The questions people actually come with. Tapping one filters by that topic.
const PROMPTS: [string, string][] = [
  ['When will I get married?', 'Marriage'], ['Is a job change coming?', 'Career'], ['Will this love last?', 'Love'],
  ['When will money improve?', 'Money'], ['Should I start a business?', 'Business'], ['Worried about health?', 'Health'],
];

function PromptCard({ topic, onPick }: { topic: string; onPick: (topic: string) => void }) {
  const { t } = useT();
  const [i, setI] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setI((x) => (x + 1) % PROMPTS.length), 4000);
    return () => clearInterval(id);
  }, []);
  const [question, which] = PROMPTS[i];
  return (
    <Pressable onPress={() => onPick(which)} accessibilityRole="button" style={({ pressed }) => [pressed && { opacity: 0.9 }]}>
      <View style={[styles.prompt, topic === which && { borderColor: C.goldLight }]}>
        <View style={{ flex: 1, gap: 4 }}>
          <Text style={styles.promptText}>{t(question)}</Text>
          <Text style={styles.promptSub}>{t('Ask an expert in {topic}', { topic: t(which) })}</Text>
        </View>
        <View style={styles.promptIcon}><Ionicons name="help" size={26} color={C.royal} /></View>
      </View>
      <Row gap={5} style={{ justifyContent: 'center', marginTop: 6 }}>
        {PROMPTS.map((_, k) => <View key={k} style={[styles.dot, k === i && styles.dotOn]} />)}
      </Row>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  prompt: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16, borderRadius: radius.lg, backgroundColor: C.royal, borderWidth: 1, borderColor: C.royal, minHeight: 78 },
  promptText: { color: C.white, fontSize: 17, fontWeight: '700', letterSpacing: -0.3 },
  promptSub: { color: 'rgba(255,255,255,0.72)', fontSize: 13, fontWeight: '500' },
  promptIcon: { width: 46, height: 46, borderRadius: 23, backgroundColor: C.goldLight, alignItems: 'center', justifyContent: 'center' },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: C.line },
  dotOn: { width: 16, backgroundColor: C.gold },
  search: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, height: 50, borderRadius: radius.pill },
  filters: { gap: 10, padding: 14, borderRadius: radius.md, backgroundColor: C.white, borderWidth: 1, borderColor: C.edge },
  filterLabel: { fontSize: 13, fontWeight: '600', color: C.muted },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  clear: { color: C.gold, fontWeight: '600', fontSize: 15 },
  searchInput: { position: 'relative', flex: 1, height: '100%', fontSize: 16, color: C.ink, outlineStyle: 'none' } as object,
});

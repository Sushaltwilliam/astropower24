import { Image } from 'expo-image';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Switch, View } from 'react-native';
import { Text } from '@/components/text';

import { AstroCard, SponsoredTag, availability } from '@/components/astro-card';
import { Avatar, Badge, Button, Card, Columns, Grid, H2, IconName, Ionicons, P, Row, Screen, Section, Stars } from '@/components/ui';
import { C, radius } from '@/constants/theme';
import { api, cached, rupees } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useWide } from '@/lib/layout';
import { Astrologer, Consultation, Horoscope } from '@/lib/types';
import { useT } from '@/lib/i18n';
import { startConsult } from '@/lib/start';
import { adClick, useSponsored } from '@/lib/sponsored';
import { clock, TOOLS } from '@/lib/astro';
import type { Panchang } from '../panchang';
import { mark } from '@/lib/startup';
import { WaitlistBanner } from '@/components/waitlist-banner';

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

/** "What's on your mind?" — the problems people actually come with, mapped to astrologers' topics. */
const TOPICS: [string, IconName, string][] = [
  ['Marriage', 'heart-circle', '#C2477A'], ['Love', 'heart', '#E0567A'], ['Career', 'briefcase', '#3478F6'],
  ['Money', 'cash', '#248A3D'], ['Health', 'fitness', '#C26A00'], ['Family', 'people', '#7A0E15'],
];

/** Fuller chip labels for the topics (the topic keys stay the same). */
const TOPIC_LABEL: Record<string, string> = {
  Marriage: 'Marriage & Kundli', Love: 'Love & Relationship', Career: 'Career & Job', Money: 'Money & Wealth',
  Health: 'Health & Remedy', Family: 'Family Harmony',
};
/** One line under each free tool. */
const TOOL_SUB: Record<string, string> = {
  kundli: 'Birth chart', horoscope: 'Daily & yearly', matching: 'Gun Milan', panchang: 'Tithi & Muhurat', tarot: 'Card reading', numerology: 'Life path',
};
/** A soft tint of a tool's colour for its icon tile. */
const tint = (hex: string) => `${hex}14`;

export default function Home() {
  const { user, refresh } = useAuth();
  const { t, lang } = useT();
  const wide = useWide();
  const [astros, setAstros] = useState<Astrologer[]>(() => cached('/astrologers') || []);
  const [favs, setFavs] = useState<Astrologer[]>(() => cached('/me/favorites') || []);
  const sponsored = useSponsored('home', 2);
  const [open, setOpen] = useState<Consultation | null>(null);
  const [recent, setRecent] = useState<Consultation[]>(() => cached('/consultations') || []);
  const [scope, setScope] = useState<Horoscope | null>(() => cached(`/me/horoscope?lang=${lang}`) || null);
  const [today, setToday] = useState<Panchang | null>(() => cached('/panchang') || null);
  const [loading, setLoading] = useState(false);
  // Six tools on one row only when each tile gets ~100px; otherwise a 3 x 2 grid, so names are never cut short.
  const [toolsWidth, setToolsWidth] = useState(0);
  const [wallet, setWallet] = useState<{ bonus?: { percent: number; min_paise: number } } | null>(() => cached('/wallet') || null);
  const bonus = wallet?.bonus && wallet.bonus.percent > 0 ? wallet.bonus : null;

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [list, mine, fav, , daily] = await Promise.all([api<Astrologer[]>('/astrologers'), api<Consultation[]>('/consultations'),
        api<Astrologer[]>('/me/favorites'), refresh(), api<Horoscope>(`/me/horoscope?lang=${lang}`).catch(() => null)]);
      setAstros(list);
      // Warm the image cache so Experts and profiles open with photos already there.
      Image.prefetch(list.slice(0, 16).map((a) => a.photo_url).filter(Boolean)).catch(() => {});
      setFavs(fav);
      setOpen(mine.find((c) => c.status === 'requested' || ['connecting', 'active'].includes(c.status)) || null);
      setRecent(mine);
      setScope(daily);
      mark('home-data');
      api<Panchang>('/panchang').then(setToday).catch(() => {});
      api<{ bonus?: { percent: number; min_paise: number } }>('/wallet').then(setWallet).catch(() => {});
    } catch {}
    setLoading(false);
  }, [refresh, lang]);
  useEffect(() => { mark('home'); }, []);

  const setReminder = async (on: boolean) => {
    await api('/me', { method: 'PATCH', body: { daily_horoscope: on } }).catch(() => {});
    refresh();
  };

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const free = user?.free_minutes_available || 0;
  const online = astros.filter((a) => a.is_online);
  // Connect me now: the top-rated expert who is free this moment, for the chosen topic, speaking the app's language when possible.
  const [topic, setTopic] = useState('');
  const match = useMemo(() => {
    const ready = astros.filter((a) => a.is_online && !a.is_busy);
    const onTopic = topic ? ready.filter((a) => (a.topics || []).includes(topic)) : ready;
    const speaks = lang === 'hi' ? onTopic.filter((a) => a.languages.includes('Hindi')) : onTopic;
    return [...(speaks.length ? speaks : onTopic)].sort((x, y) => (y.rating_avg - x.rating_avg) || (y.rating_count - x.rating_count))[0] || null;
  }, [astros, topic, lang]);
  // A promoted expert who is free right now and fits the topic takes this slot, always labelled "Ad".
  const ad = useMemo(() => sponsored.find((a) => a.is_online && !a.is_busy && (!topic || (a.topics || []).includes(topic))) || null,
    [sponsored, topic]);
  const pick = ad || match;
  // Astrologers this person has consulted before, most recent first, with their current card data.
  const previous = recent.filter((c) => c.status === 'ended')
    .map((c) => astros.find((a) => a.id === c.astrologer.id)).filter((a, i, arr): a is Astrologer => !!a && arr.indexOf(a) === i).slice(0, 6);

  return (
    <Screen refreshing={loading} onRefresh={load}>
      {/* Header: brand tile, greeting kicker and name; today's horoscope status on the right */}
      <Row style={{ justifyContent: 'space-between', alignItems: 'center' }}>
        <Row gap={14} style={{ flex: 1, minWidth: 0 }}>
          <View style={[styles.brandTile, !wide && { width: 46, height: 46, borderRadius: 13 }]}>
            <Image source={require('../../../assets/brand/emblem.png')} style={styles.emblem} contentFit="contain" accessibilityLabel="AstroPower24" />
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.kicker} numberOfLines={1}>{t(greeting())}{wide && lang === 'en' ? ' & Namaste' : ''}</Text>
            <Text style={[styles.name, !wide && { fontSize: 28 }]} numberOfLines={1}>{user?.name?.split(' ')[0] || t('Welcome')}</Text>
          </View>
        </Row>
        {scope && wide ? (
          <Pressable onPress={() => router.push('/horoscope')} style={({ pressed }) => [styles.readyPill, pressed && { opacity: 0.7 }]}>
            <View style={styles.greenDot} />
            <Text style={styles.readyText} numberOfLines={1}>{t('Daily horoscope ready')}</Text>
          </Pressable>
        ) : null}
        {!wide && (
          <Pressable onPress={() => router.push('/profile')} style={{ marginLeft: 10 }}>
            <Avatar name={user?.name || ''} size={42} />
          </Pressable>
        )}
      </Row>

      {/* Search */}
      <Pressable onPress={() => router.push('/astrologers')} accessibilityRole="search">
        <View style={styles.search}>
          <Ionicons name="search" size={19} color={C.muted} />
          <Text style={{ color: C.faint, fontSize: 15, flex: 1 }} numberOfLines={1}>
            {wide ? t('Search astrologers by name, Vedic, Tarot, Vastu, Palmistry…') : t('Search astrologers, Tarot, Vastu…')}
          </Text>
          {wide && <View style={styles.exploreBtn}><Text style={styles.exploreText}>{t('Explore')}</Text></View>}
        </View>
      </Pressable>

      {/* Welcome offer */}
      {free > 0 && !open && (
        <Pressable onPress={() => router.push('/astrologers')}>
          <Row gap={12} style={styles.offer}>
            <View style={styles.offerIcon}><Ionicons name="gift" size={22} color={C.white} /></View>
            <View style={{ flex: 1 }}>
              <Text style={{ color: C.green, fontWeight: '700', fontSize: 16 }}>{t('Your first {n} minutes are free', { n: free })}</Text>
              <Text style={{ color: C.muted, fontSize: 13 }}>{t('Start a chat with any astrologer. No balance needed.')}</Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={C.faint} />
          </Row>
        </Pressable>
      )}

      {/* Ongoing session */}
      {open && (
        <Card onPress={() => router.push(`/consult/${open.id}`)} style={{ borderColor: C.green }}>
          <Row>
            <View style={[styles.liveDot, { backgroundColor: open.status === 'active' ? '#34C759' : C.orange }]} />
            <View style={{ flex: 1 }}>
              <Text style={{ fontWeight: '600', color: C.ink, fontSize: 16 }}>
                {['connecting', 'active'].includes(open.status) ? t('Consultation in progress') : t('Waiting for astrologer…')}
              </Text>
              <P muted>{t('{name} · tap to return', { name: open.astrologer.display_name })}</P>
            </View>
            <Ionicons name="chevron-forward" size={18} color={C.faint} />
          </Row>
        </Card>
      )}

      <WaitlistBanner />

      {/* Connect me now */}
      {!open && (
        <View style={styles.instant}>
          <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', rowGap: 10 }}>
            <Row gap={12} style={{ flexShrink: 1 }}>
              <View style={styles.bolt}><Ionicons name="flash" size={18} color={C.gold} /></View>
              <View style={{ flexShrink: 1 }}>
                <Text style={styles.instantTitle}>{t('Connect me now')}</Text>
                <Text style={styles.instantText}>{ad ? t('A promoted expert who is online now for your question.') : t('We pick the top-rated expert online for your question.')}</Text>
              </View>
            </Row>
            <View style={styles.onlinePill}>
              <View style={styles.greenDot} />
              <Text style={styles.onlineText}>{t('{n} verified experts online', { n: online.length })}</Text>
            </View>
          </Row>
          <View style={styles.rule} />
          {/* The row bleeds to the card's edges, so it scrolls cleanly under them instead of being cut inside the padding. */}
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.instantChips} contentContainerStyle={styles.instantChipsInner}>
            {([['', t('Any topic')], ...TOPICS.map(([tp]) => [tp, t(TOPIC_LABEL[tp] || tp)])] as [string, string][]).map(([k, label]) => (
              <Pressable key={k || 'any'} onPress={() => setTopic(k)} style={[styles.instantChip, topic === k && styles.instantChipOn]}>
                <Text style={[styles.instantChipText, topic === k && { color: C.white }]}>{label}</Text>
              </Pressable>
            ))}
          </ScrollView>
          {pick ? (
            <Row gap={14} style={[styles.matchRow, ad && styles.matchRowAd, { flexWrap: wide ? 'nowrap' : 'wrap', rowGap: 12 }]}>
              {/* Photo and name open the profile; Call and Chat start straight away. */}
              <Pressable onPress={() => { if (ad) adClick(ad, 'home'); router.push(`/astrologer/${pick.id}`); }} accessibilityRole="link"
                accessibilityLabel={t('Open profile of {name}', { name: pick.display_name })}
                style={({ pressed }) => [{ flex: 1, minWidth: 220, flexDirection: 'row', alignItems: 'center', gap: 14 }, pressed && { opacity: 0.7 }]}>
                <View>
                  <Avatar uri={pick.photo_url} name={pick.display_name} size={56} online />
                  {ad ? <View style={styles.adTag}><SponsoredTag /></View> : null}
                </View>
                <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
                  <Row gap={8} style={{ minWidth: 0 }}>
                    <Text style={{ color: C.ink, fontWeight: '700', fontSize: 16, flexShrink: 1 }} numberOfLines={1}>{pick.display_name}</Text>
                    <View style={styles.ratePill}><Ionicons name="star" size={11} color="#F5A623" /><Text style={styles.ratePillText}>{pick.rating_avg.toFixed(1)}</Text></View>
                  </Row>
                  <Text style={styles.instantText} numberOfLines={1}>{pick.skills.join(' · ')}</Text>
                  <Text style={styles.instantText} numberOfLines={1}>
                    <Text style={{ color: C.ink, fontWeight: '700' }}>{rupees(pick.chat_rate_paise)}</Text>{t('/min')} · <Text style={{ color: C.green, fontWeight: '600' }}>{t('Available now')}</Text>
                  </Text>
                </View>
              </Pressable>
              <Row gap={8} style={!wide && { flexBasis: '100%' }}>
                <View style={!wide && { flex: 1 }}>
                  <Button small kind="dark" icon="call" title={t('Call')} onPress={() => { if (ad) adClick(ad, 'home'); startConsult(pick, 'call', topic); }} />
                </View>
                <View style={!wide && { flex: 1.4 }}>
                  <Button small icon="chatbubble" title={t('Chat now')} onPress={() => { if (ad) adClick(ad, 'home'); startConsult(pick, 'chat', topic); }} />
                </View>
              </Row>
            </Row>
          ) : (
            <Row gap={10} style={styles.matchRow}>
              <Ionicons name="moon-outline" size={18} color={C.muted} />
              <Text style={{ color: C.muted, flex: 1, fontSize: 13 }}>{t('No expert is online for this right now. Browse all experts or try another topic.')}</Text>
            </Row>
          )}
        </View>
      )}

      <Columns weights={[2, 3]}>
        {/* Wallet */}
        <View style={styles.wallet}>
          <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap', rowGap: 8 }}>
            <Text style={styles.walletLabel}>{t('Wallet balance')}</Text>
            <View style={styles.securePill}><Ionicons name="shield-checkmark-outline" size={12} color={C.goldLight} /><Text style={styles.secureText}>{t('Secure payments')}</Text></View>
          </Row>
          <Row gap={10} style={{ alignItems: 'baseline', flexWrap: 'wrap' }}>
            <Text style={styles.walletValue}>{rupees(user?.wallet_paise || 0)}</Text>
            <Text style={styles.walletSub}>{t('available for calls and chats')}</Text>
          </Row>
          {bonus ? (
            <Text style={styles.walletSub}>{t('Get {p}% extra on recharges of {min} or more', { p: bonus.percent, min: rupees(bonus.min_paise) })}</Text>
          ) : null}
          <View style={styles.walletRule} />
          <Row gap={10}>
            <Pressable onPress={() => router.push('/wallet')} style={({ pressed }) => [styles.addBtn, pressed && { opacity: 0.85 }]}>
              <Ionicons name="add-circle-outline" size={18} color={C.ink} />
              <Text style={{ color: C.ink, fontWeight: '700', fontSize: 15 }}>{t('Add money')}</Text>
            </Pressable>
            <Pressable onPress={() => router.push('/wallet')} accessibilityLabel={t('Transactions')} style={({ pressed }) => [styles.txBtn, pressed && { opacity: 0.7 }]}>
              <Ionicons name="receipt-outline" size={19} color={C.goldLight} />
            </Pressable>
          </Row>
        </View>
        {/* Free astrology tools */}
        <Card style={styles.toolsCard}>
          <Row gap={8} style={{ paddingHorizontal: 12 }}>
            <Ionicons name="grid-outline" size={16} color={C.royal} />
            <Text style={styles.toolsHead}>{t('Free astrology tools')}</Text>
          </Row>
          <View style={styles.tools} onLayout={(e) => setToolsWidth(e.nativeEvent.layout.width)}>
            {TOOLS.map((tool) => (
              <View key={tool.key} style={[styles.toolCell, { width: toolsWidth >= 640 ? '16.66%' : '33.33%' }]}>
                <Pressable onPress={() => router.push(tool.href as any)} style={({ pressed }) => [styles.tool, pressed && { opacity: 0.6 }]}>
                  <View style={[styles.toolIcon, { backgroundColor: tint(tool.color) }]}><Ionicons name={tool.icon} size={22} color={tool.color} /></View>
                  <Text style={styles.toolText} numberOfLines={1}>{t(tool.title)}</Text>
                  <Text style={styles.toolSub} numberOfLines={2}>{t(TOOL_SUB[tool.key] || '')}</Text>
                </Pressable>
              </View>
            ))}
          </View>
        </Card>
      </Columns>

      {/* Today's Panchang: a dark strip */}
      {today && (
        <Pressable onPress={() => router.push('/panchang')} style={({ pressed }) => [styles.panchang, pressed && { opacity: 0.92 }]}>
          <View style={styles.moon}><Ionicons name="moon" size={20} color={C.goldLight} /></View>
          <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
            <Text style={styles.panchangTitle} numberOfLines={wide ? 1 : 2}>
              {t(today.tithi.paksha)} {t(today.tithi.name)} · {t(today.nakshatra.name)} {t('Nakshatra')}
            </Text>
            <Text style={styles.panchangSub} numberOfLines={wide ? 1 : 2}>
              {t('Rahu kaal')} {clock(today.rahu_kaal.start)} – {clock(today.rahu_kaal.end)} · {t('Abhijit')} {clock(today.abhijit.start)} – {clock(today.abhijit.end)} · {t('Sunrise')} {clock(today.sunrise)}
            </Text>
          </View>
          {wide ? <Text style={styles.panchangLink}>{t("Today's Panchang")} ›</Text> : <Ionicons name="chevron-forward" size={18} color={C.goldLight} />}
        </Pressable>
      )}

      {/* Sponsored: paid placements, always labelled, rotated at random among paying astrologers. */}
      {sponsored.length > 0 && (
        <View style={{ gap: 12 }}>
          <Row style={{ justifyContent: 'space-between' }}>
            <Row gap={8}><Text style={styles.adHead}>{t('Featured astrologers')}</Text><SponsoredTag /></Row>
            <Text style={styles.seeAll} onPress={() => router.push('/astrologers')}>{wide ? `${t('See all experts')} →` : t('See all')}</Text>
          </Row>
          <Grid cols={2}>{sponsored.map((a) => <AstroCard key={a.id} a={a} />)}</Grid>
        </View>
      )}

      {/* Online now: the fastest way to connect, so it sits at the top */}
      <Section title={online.length ? t('{n} experts online now', { n: online.length }) : t('Online now')} action={t('See all')}
        onAction={() => router.push({ pathname: '/astrologers', params: { online: '1' } })} />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: wide ? 0 : -18, flexGrow: 0 }}
        contentContainerStyle={{ gap: 12, paddingHorizontal: wide ? 0 : 18, paddingVertical: 6 }}>
        {(online.length ? online : astros).slice(0, 10).map((a) => <AstroCard key={a.id} a={a} compact />)}
      </ScrollView>

      {/* Daily horoscope */}
      {scope ? (
        <Card>
          <Row style={{ justifyContent: 'space-between' }}>
            <Row gap={10}>
              <View style={[styles.topicIcon, { backgroundColor: C.royalSoft }]}><Ionicons name="sunny" size={20} color={C.royal} /></View>
              <View>
                <H2>{t('Today for {sign}', { sign: scope.sign })}</H2>
                <Text style={{ color: C.muted, fontSize: 13 }}>{scope.english} · {t(scope.element)}</Text>
              </View>
            </Row>
          </Row>
          <P>{scope.text}</P>
          <Text style={{ color: C.royal, fontWeight: '600', fontSize: 15 }} onPress={() => router.push('/horoscope')}>{t('All 12 signs')} ›</Text>
          <Row gap={16} style={{ flexWrap: 'wrap' }}>
            <Text style={{ color: C.muted, fontSize: 13 }}>{t('Lucky colour')}: <Text style={{ color: C.ink, fontWeight: '700' }}>{scope.lucky_colour}</Text></Text>
            <Text style={{ color: C.muted, fontSize: 13 }}>{t('Lucky number')}: <Text style={{ color: C.ink, fontWeight: '700' }}>{scope.lucky_number}</Text></Text>
          </Row>
          <Row style={{ justifyContent: 'space-between' }}>
            <Text style={{ color: C.ink, fontSize: 15, flex: 1 }}>{t('Remind me every morning')}</Text>
            <Switch value={!!user?.daily_horoscope} onValueChange={setReminder} trackColor={{ true: C.royal, false: C.fill }} />
          </Row>
        </Card>
      ) : !user?.birth_date ? (
        <Card onPress={() => router.push('/birth-details')}>
          <Row gap={10}>
            <Ionicons name="sunny" size={20} color={C.royal} />
            <Text style={{ flex: 1, color: C.ink }}>{t('Add your date of birth to get your daily horoscope')}</Text>
            <Ionicons name="chevron-forward" size={18} color={C.faint} />
          </Row>
        </Card>
      ) : null}

      {/* Favourites */}
      {favs.length ? (
        <>
          <Section title={t('Your favourites')} />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: wide ? 0 : -18, flexGrow: 0 }}
            contentContainerStyle={{ gap: 12, paddingHorizontal: wide ? 0 : 18, paddingVertical: 6 }}>
            {favs.map((a) => <AstroCard key={a.id} a={a} compact />)}
          </ScrollView>
        </>
      ) : null}

      {/* Previously consulted */}
      {previous.length ? (
        <>
          <Section title={t('Previously consulted')} action={t('See all')} onAction={() => router.push('/history')} />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: wide ? 0 : -18, flexGrow: 0 }}
            contentContainerStyle={{ gap: 12, paddingHorizontal: wide ? 0 : 18, paddingVertical: 6 }}>
            {previous.map((a) => {
              const [status, color] = availability(a);
              const ready = a.is_online && !a.is_busy;
              return (
                <Card key={a.id} onPress={() => router.push(`/astrologer/${a.id}`)} style={styles.again}>
                  <Row gap={10}>
                    <Avatar uri={a.photo_url} name={a.display_name} size={46} online={a.is_online} busy={a.is_busy} />
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={{ fontWeight: '700', color: C.ink, fontSize: 15 }} numberOfLines={1}>{a.display_name}</Text>
                      <Row gap={6}>
                        <Stars value={a.rating_avg} size={11} />
                        <Text style={{ color: C.muted, fontSize: 12 }}>{t('{price}/min', { price: rupees(a.chat_rate_paise) })}</Text>
                      </Row>
                    </View>
                  </Row>
                  <Row style={{ justifyContent: 'space-between' }}>
                    <Badge text={t(status)} color={color} />
                    <Button small kind={ready ? 'gold' : 'glass'} icon="chatbubble" title={t('Chat again')}
                      onPress={ready ? () => startConsult(a, 'chat') : () => router.push(`/astrologer/${a.id}`)} />
                  </Row>
                </Card>
              );
            })}
          </ScrollView>
        </>
      ) : null}

      {/* Top rated */}
      <Section title={t('Top rated')} />
      <Grid cols={2}>
        {[...astros].sort((a, b) => b.rating_avg - a.rating_avg).slice(0, 4).map((a) => <AstroCard key={a.id} a={a} />)}
      </Grid>

      <Row style={{ justifyContent: 'center', gap: 6, marginTop: 4 }}>
        <Ionicons name="shield-checkmark" size={15} color={C.muted} />
        <Text style={{ color: C.muted, fontSize: 13, textAlign: 'center' }}>{t('Verified astrologers · Clear per-minute price · Automatic refunds · Your details stay private')}</Text>
      </Row>
    </Screen>
  );
}

const styles = StyleSheet.create({
  txBtn: { width: 46, height: 46, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: 'rgba(242,208,138,0.35)' },
  walletRule: { height: StyleSheet.hairlineWidth, backgroundColor: 'rgba(255,255,255,0.18)', marginVertical: 4 },
  walletSub: { color: 'rgba(255,255,255,0.78)', fontSize: 13 },
  secureText: { color: C.goldLight, fontSize: 11, fontWeight: '700' },
  securePill: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, borderWidth: 1, borderColor: 'rgba(242,208,138,0.4)' },
  seeAll: { color: C.royal, fontWeight: '600', fontSize: 14 },
  exploreText: { color: C.white, fontWeight: '600', fontSize: 15 },
  exploreBtn: { backgroundColor: C.royal, paddingHorizontal: 18, height: 42, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  readyText: { color: C.ink, fontSize: 13, fontWeight: '500' },
  readyPill: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999, backgroundColor: C.white, borderWidth: 1, borderColor: C.edge, flexShrink: 0 },
  kicker: { fontSize: 12, color: C.muted, fontWeight: '600', letterSpacing: 1.4, textTransform: 'uppercase' },
  brandTile: { width: 56, height: 56, borderRadius: 16, backgroundColor: C.white, borderWidth: 1, borderColor: C.goldLine, alignItems: 'center', justifyContent: 'center' },
  ratePillText: { fontSize: 12, fontWeight: '700', color: C.gold },
  ratePill: { flexDirection: 'row', alignItems: 'center', gap: 3, paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6, backgroundColor: C.goldSoft },
  rule: { height: StyleSheet.hairlineWidth, backgroundColor: C.line },
  greenDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#34C759' },
  onlineText: { color: C.green, fontSize: 13, fontWeight: '600' },
  onlinePill: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, backgroundColor: C.greenSoft, borderWidth: 1, borderColor: 'rgba(36,138,61,0.25)' },
  panchangLink: { color: C.goldLight, fontWeight: '600', fontSize: 14 },
  panchangSub: { color: 'rgba(255,255,255,0.7)', fontSize: 13 },
  panchangTitle: { color: C.white, fontWeight: '700', fontSize: 16 },
  moon: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: 'rgba(242,208,138,0.35)', backgroundColor: 'rgba(242,208,138,0.08)' },
  toolsHead: { color: C.ink, fontSize: 13, fontWeight: '700', letterSpacing: 1.2, textTransform: 'uppercase' },
  toolSub: { color: C.faint, fontSize: 11, textAlign: 'center' },
  toolCell: { paddingHorizontal: 4 },
  toolsCard: { paddingVertical: 16, paddingHorizontal: 4, gap: 14 },
  tools: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 10 },
  tool: { alignItems: 'center', gap: 4, paddingVertical: 12, paddingHorizontal: 4, borderRadius: radius.md, borderWidth: 1, borderColor: C.edge, backgroundColor: C.white, minHeight: 118 },
  toolIcon: { width: 46, height: 46, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: C.fill, marginBottom: 2 },
  toolText: { color: C.ink, fontSize: 14, fontWeight: '600' },
  panchang: { flexDirection: 'row', alignItems: 'center', gap: 14, backgroundColor: C.night, borderRadius: radius.lg, paddingVertical: 16, paddingHorizontal: 18 },
  // The one accented card on the page: white, with a gold hairline instead of a colour fill.
  instant: { padding: 18, borderRadius: radius.lg, gap: 14, backgroundColor: C.white, borderWidth: 1, borderColor: C.edge },
  bolt: { width: 40, height: 40, borderRadius: 12, backgroundColor: C.goldSoft, alignItems: 'center', justifyContent: 'center' },
  instantTitle: { color: C.ink, fontWeight: '700', fontSize: 19, letterSpacing: -0.2 },
  instantText: { color: C.muted, fontSize: 13 },
  instantMeta: { color: C.muted, fontSize: 13 },
  instantChips: { flexGrow: 0, marginHorizontal: -18 },
  instantChipsInner: { gap: 8, paddingHorizontal: 18 },
  instantChip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, backgroundColor: C.bg, borderWidth: 1, borderColor: C.edge },
  instantChipOn: { backgroundColor: C.royal, borderColor: C.royal },
  instantChipText: { color: C.ink, fontWeight: '500', fontSize: 13 },
  matchRow: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#FFFBF2', borderRadius: radius.md, padding: 14, borderWidth: 1, borderColor: C.goldLine },
  emblem: { width: 40, height: 40 },
  matchRowAd: { borderColor: 'rgba(164,112,31,0.45)' },
  adTag: { position: 'absolute', top: -6, left: -6, zIndex: 1 },
  again: { width: 250, gap: 12 },
  greet: { fontSize: 13, color: C.muted, fontWeight: '500' },
  name: { fontSize: 32, fontWeight: '700', color: C.ink, letterSpacing: -0.6 },
  search: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingLeft: 18, paddingRight: 6, height: 56, borderRadius: radius.lg, backgroundColor: C.white, borderWidth: 1, borderColor: C.edge },
  // Wallet balance: brand red with gold figures.
  adHead: { fontSize: 20, fontWeight: '700', color: C.ink, letterSpacing: -0.3 },
  wallet: { borderRadius: radius.lg, padding: 22, gap: 10, backgroundColor: C.royal, justifyContent: 'space-between' },
  walletLabel: { color: 'rgba(255,255,255,0.85)', fontSize: 13, fontWeight: '600', letterSpacing: 1.4, textTransform: 'uppercase' },
  walletValue: { color: C.goldLight, fontSize: 38, fontWeight: '800', letterSpacing: -0.8, fontVariant: ['tabular-nums', 'lining-nums'] },
  addBtn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, backgroundColor: C.goldLight, height: 46, borderRadius: radius.md },
  liveDot: { width: 10, height: 10, borderRadius: 5 },
  offer: { backgroundColor: C.white, borderRadius: radius.lg, padding: 14, borderWidth: 1, borderColor: 'rgba(36,138,61,0.28)', borderLeftWidth: 4, borderLeftColor: C.green },
  offerIcon: { width: 42, height: 42, borderRadius: 21, backgroundColor: C.green, alignItems: 'center', justifyContent: 'center' },
  topics: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 12 },
  topic: { width: '31%', alignItems: 'center', gap: 6, paddingVertical: 12, borderRadius: radius.md, backgroundColor: C.white, borderWidth: 1, borderColor: C.edge },
  topicIcon: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center' },
  topicText: { color: C.ink, fontSize: 13, fontWeight: '600' },
  action: { paddingVertical: 14, paddingHorizontal: 12, gap: 4, borderRadius: radius.lg, minHeight: 124 },
  actionIcon: { width: 42, height: 42, borderRadius: 13, alignItems: 'center', justifyContent: 'center', marginBottom: 4 },
  actionTitle: { fontSize: 16, fontWeight: '700', color: C.ink, letterSpacing: -0.2 },
  actionSub: { fontSize: 12, color: C.muted, lineHeight: 15 },
});

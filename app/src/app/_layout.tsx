// Each weight is imported from its own folder: importing the package index would bundle every
// weight and italic of both families (32 files, ~3 MB) into the app for the seven it uses.
import { type ErrorBoundaryProps, Stack, router, useSegments } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { Platform, Pressable, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { DialogHost } from '@/components/dialog-host';
import { ReauthSheet } from '@/components/reauth-sheet';
import { StartHost } from '@/components/start-host';
import { Backdrop, Button, Empty, Ionicons, Loading } from '@/components/ui';
import { C, F } from '@/constants/theme';
import { AuthProvider, useAuth } from '@/lib/auth';
import { installCrashReporting, reportCrash } from '@/lib/crash';
import { mark } from '@/lib/startup';
import { LanguageProvider, useT } from '@/lib/i18n';
import { INTRO_SEEN, readPref } from '@/lib/prefs';

SplashScreen.preventAutoHideAsync();
installCrashReporting();
mark('js');

/**
 * Shown when a page fails to render. On the web the usual cause is a tab that was open across a
 * deploy and now asks for a bundle that no longer exists. Try one reload, then offer recovery.
 */
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  const stale = Platform.OS === 'web' && /AsyncRequire|Loading chunk|dynamically imported module|Failed to fetch/i.test(String(error?.message || error));
  useEffect(() => {
    if (!stale) reportCrash(error, false, 'ErrorBoundary');
  }, [error, stale]);
  useEffect(() => {
    if (!stale) return;
    const key = 'ap24_reloaded_for';
    const marker = `${location.pathname}|${String(error?.message).slice(0, 40)}`;
    try {
      if (sessionStorage.getItem(key) === marker) return; // already reloaded once for this; don't loop
      sessionStorage.setItem(key, marker);
    } catch {
      // Without storage we cannot prove this is the first attempt. Avoid a reload loop.
      return;
    }
    location.reload();
  }, [stale, error]);
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 12 }}>
      <Backdrop />
      <Empty icon="refresh-outline" title="Couldn't load this page"
        text={stale ? 'Check your connection, then reload to get the latest version.' : 'Please try again.'} />
      <Button title={stale ? 'Reload app' : 'Try again'} icon="refresh"
        onPress={stale ? () => location.reload() : retry} />
    </View>
  );
}

const PUBLIC = ['login', 'admin-login', 'legal', 'intro']; // Terms and the welcome slides are readable before signing up
const SHARED = ['consult', 'support', 'legal'];
const ADMIN_PAGES = ['admin', 'admin-user', 'admin-expert', 'admin-activity', 'admin-horoscopes', 'admin-payments', 'admin-analytics', 'admin-security', 'admin-revenue', 'admin-safety'];
// The customer's birth chart (chart/[id]) is for the astrologer only: customers and admins never see it.
const ASTRO_PAGES = ['astro', 'astro-edit', 'astro-reviews', 'astro-ads', 'chart'];
const HOME = { customer: '/', astrologer: '/astro', admin: '/admin' } as const;

/** Back button for a page opened directly (web link or refresh) where there is no history to go back to. */
function HomeBack() {
  const { user } = useAuth();
  return (
    <Pressable onPress={() => router.replace(user ? HOME[user.role] : '/login')} hitSlop={10} accessibilityLabel="Back"
      style={{ width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: C.white, borderWidth: 1, borderColor: C.edge, marginLeft: 4 }}>
      <Ionicons name="chevron-back" size={22} color={C.gold} />
    </Pressable>
  );
}

/** Signed in, but the server couldn't be reached at launch: say so instead of showing the sign-in screen. */
function Offline() {
  const { retry, signOut } = useAuth();
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 12 }}>
      <Backdrop />
      <Empty icon="cloud-offline-outline" title={t('Can’t connect right now')} text={t('Check your internet connection and try again. You are still signed in.')} />
      <Button title={t('Try again')} icon="refresh" loading={busy} onPress={async () => { setBusy(true); await retry(); setBusy(false); }} />
      <Button kind="ghost" small title={t('Sign out')} onPress={signOut} />
    </View>
  );
}

function Gate() {
  const { user, ready: authReady, offline } = useAuth();
  const { t } = useT();
  const segments = useSegments();
  const fontsReady = true; // the system font is built in; nothing to download
  // The welcome slides are shown once, on the phone only, before the first sign-in.
  const [introSeen, setIntroSeen] = useState<boolean | null>(Platform.OS === 'web' ? true : null);
  useEffect(() => { if (Platform.OS !== 'web') readPref(INTRO_SEEN).then((v) => setIntroSeen(!!v)); }, []);
  const ready = authReady && fontsReady && introSeen !== null;
  useEffect(() => { if (fontsReady) mark('fonts'); }, [fontsReady]);
  useEffect(() => { if (authReady) mark('auth'); }, [authReady]);

  useEffect(() => {
    if (!ready) return;
    mark('ready');
    SplashScreen.hideAsync();
    const first = segments[0] ?? '';
    if (offline) return;
    if (!user) {
      if (!PUBLIC.includes(first)) router.replace(introSeen ? '/login' : '/intro');
      return;
    }
    // A new customer must give their birth details before using the app (the Terms stay readable).
    if (user.role === 'customer' && !user.birth_date) {
      if (first !== 'birth-details' && first !== 'legal') router.replace('/birth-details');
      return;
    }
    if (SHARED.includes(first)) return;
    const inArea = user.role === 'astrologer' ? ASTRO_PAGES.includes(first) : user.role === 'admin' ? ADMIN_PAGES.includes(first)
      : ![...ASTRO_PAGES, ...ADMIN_PAGES, ...PUBLIC].includes(first);
    if (!inArea) router.replace(HOME[user.role]);
  }, [user, ready, segments, offline, introSeen]);

  if (!ready) return <Loading />;
  if (offline && !user) return <Offline />;
  return (
    <Stack
      screenOptions={({ navigation }) => ({
        headerStyle: { backgroundColor: C.bgTop },
        headerTintColor: C.gold,
        headerTitleStyle: { fontFamily: F.display[600], fontWeight: '700', color: C.ink, fontSize: 20 },
        headerShadowVisible: false,
        headerBackButtonDisplayMode: 'minimal',
        contentStyle: { backgroundColor: C.bg },
        ...(navigation.canGoBack() ? {} : { headerLeft: () => <HomeBack /> }),
      })}>
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="astro" options={{ headerShown: false }} />
      <Stack.Screen name="admin" options={{ headerShown: false }} />
      <Stack.Screen name="login" options={{ headerShown: false }} />
      <Stack.Screen name="intro" options={{ headerShown: false }} />
      <Stack.Screen name="invite" options={{ title: t('Invite friends') }} />
      <Stack.Screen name="admin-login" options={{ title: 'Admin sign in' }} />
      <Stack.Screen name="astrologer/[id]" options={{ title: '', headerTransparent: true, headerStyle: { backgroundColor: 'transparent' } }} />
      <Stack.Screen name="consult/[id]" options={{ title: t('Consultation') }} />
      <Stack.Screen name="chart/[id]" options={{ headerShown: false }} />
      <Stack.Screen name="birth-details" options={{ title: t('Birth details') }} />
      <Stack.Screen name="support" options={{ title: t('Help & support') }} />
      <Stack.Screen name="legal" options={{ title: t('Privacy & terms') }} />
      <Stack.Screen name="kundli" options={{ title: t('Your Kundli') }} />
      <Stack.Screen name="panchang" options={{ title: t('Panchang') }} />
      <Stack.Screen name="horoscope" options={{ title: t('Daily horoscope') }} />
      <Stack.Screen name="matching" options={{ title: t('Kundli matching') }} />
      <Stack.Screen name="tarot" options={{ title: t('Tarot card of the day') }} />
      <Stack.Screen name="numerology" options={{ title: t('Numerology') }} />
      <Stack.Screen name="astro-edit/[section]" options={{ title: '' }} />
      <Stack.Screen name="astro-reviews" options={{ title: 'Your reviews' }} />
      <Stack.Screen name="astro-ads" options={{ title: 'Ads & promotion' }} />
      <Stack.Screen name="admin-user/[id]" options={{ title: 'Customer' }} />
      <Stack.Screen name="admin-expert/[id]" options={{ title: 'Expert' }} />
      <Stack.Screen name="admin-activity" options={{ title: 'Activity log' }} />
      <Stack.Screen name="admin-payments" options={{ title: 'Payment history' }} />
      <Stack.Screen name="admin-analytics" options={{ title: 'Analytics' }} />
      <Stack.Screen name="admin-revenue" options={{ title: 'Revenue & GST' }} />
      <Stack.Screen name="admin-safety" options={{ title: 'Safety: SOS & complaints' }} />
      <Stack.Screen name="admin-security" options={{ title: 'Security centre' }} />
      <Stack.Screen name="admin-horoscopes" options={{ title: 'Daily horoscopes' }} />
      <Stack.Screen name="family" options={{ title: t('Family profiles') }} />
      <Stack.Screen name="remedies" options={{ title: t('My remedies') }} />
    </Stack>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <LanguageProvider>
      <AuthProvider>
        <StatusBar style="dark" />
        <Gate />
        <StartHost />
        <ReauthSheet />
        {Platform.OS === 'web' && <DialogHost />}
      </AuthProvider>
      </LanguageProvider>
    </SafeAreaProvider>
  );
}

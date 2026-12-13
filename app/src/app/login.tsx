import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import {
  ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, View,
} from 'react-native';
import { Text, TextInput } from '@/components/text';
import { SafeAreaView } from 'react-native-safe-area-context';

import { GoogleButton } from '@/components/google-button';
import { Backdrop, Brand, Button, Checkbox, Chip, Field, FieldError, Glass, IconName, Ionicons, notify, Row, Segmented } from '@/components/ui';
import { C, radius } from '@/constants/theme';
import { api, rupees } from '@/lib/api';
import { useAppInfo } from '@/lib/app-info';
import { Astrologer } from '@/lib/types';
import { useAuth } from '@/lib/auth';
import { LANGUAGES as APP_LANGUAGES, useT } from '@/lib/i18n';
import { useWide } from '@/lib/layout';
import { useSensitiveScreen } from '@/lib/protect';

type Role = 'customer' | 'astrologer';
type Mode = 'login' | 'register';

const LANGUAGES = ['Hindi', 'English', 'Tamil', 'Telugu', 'Kannada', 'Malayalam', 'Marathi', 'Bengali', 'Gujarati', 'Punjabi'];

const FEATURES: [IconName, string, string][] = [
  ['shield-checkmark', 'Verified astrologers', 'Every expert is ID-checked and approved by our team before going live.'],
  ['wallet', 'Pay per minute', 'Recharge your wallet once and pay only for the minutes you use.'],
  ['lock-closed', 'Private chat and calls', 'Your Kundli and birth details are shared only with the astrologer you consult.'],
];

// Short reasons to trust the app, under the sign-in card on phones. Each one is true of the product today.
const TRUST: [IconName, string, string, string][] = [
  ['lock-closed', '100% Private', 'Numbers never shared', '#1F8A4C'],
  ['shield-checkmark', 'Verified', 'Every expert ID-checked', C.gold],
  ['time', 'Pay per minute', 'No lock-ins', '#C2362B'],
];

const BIO_MIN = 30;
const REQUIRED_MSG = 'Please complete all the required fields.';

const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

export default function Login() {
  const { signIn } = useAuth();
  const { t, lang, setLang } = useT();
  const info = useAppInfo();
  // Live figures for the trust line, from the public astrologer list. Nothing is shown that the data doesn't support.
  const [stats, setStats] = useState<{ rating: number; sessions: number; online: number } | null>(null);
  useEffect(() => {
    api<Astrologer[]>('/astrologers').then((list) => {
      const rated = list.filter((a) => a.rating_count > 0);
      const votes = rated.reduce((n, a) => n + a.rating_count, 0);
      const rating = votes ? rated.reduce((n, a) => n + a.rating_avg * a.rating_count, 0) / votes : 0;
      const sessions = list.reduce((n, a) => n + (a.total_consultations || 0), 0);
      const online = list.filter((a) => a.is_online).length;
      if (rating || sessions || online) setStats({ rating, sessions, online });
    }).catch(() => {});
  }, []);
  const offer = info?.free_first_minutes
    ? t('First consultation: {n} minutes free', { n: info.free_first_minutes })
    : info?.signup_bonus_paise ? t('New accounts get {amount} free wallet credit', { amount: rupees(info.signup_bonus_paise) }) : '';
  const wide = useWide();
  const [mode, setMode] = useState<Mode>('login');
  const [role, setRole] = useState<Role>('customer');
  const [step, setStep] = useState<'contact' | 'code'>('contact');
  const [contact, setContact] = useState('');
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [experience, setExperience] = useState('');
  const [skills, setSkills] = useState<string[]>([]);
  const [languages, setLanguages] = useState<string[]>([]);
  const [bio, setBio] = useState('');
  const [allSkills, setAllSkills] = useState<string[]>([]);
  const [devCode, setDevCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [tried, setTried] = useState(false);
  const [agree, setAgree] = useState(false);
  useSensitiveScreen('login-code', step === 'code');
  const [help, setHelp] = useState<{ support_email?: string; support_phone?: string }>({});
  useEffect(() => { api<{ support_email?: string; support_phone?: string }>('/app-info').then(setHelp).catch(() => {}); }, []);
  const showHelp = () => notify(t('Need help signing in?'), [
    t('Use the mobile number or email you registered with. The 6-digit code usually arrives within a minute; tap Resend if it does not.'),
    help.support_email || help.support_phone
      ? t('Still stuck? Contact us at {contact}.', { contact: [help.support_email, help.support_phone].filter(Boolean).join(' or ') })
      : t('Still stuck? Raise a ticket from Help & support once you are signed in.'),
  ].join('\n\n'));
  // Show the +91 prefix while the person is typing a phone number, not an email.
  const looksPhone = !/[a-z@]/i.test(contact) && !contact.trim().startsWith('+');

  useEffect(() => {
    // Quick logins exist only on a development server; production returns 404 and the panel stays hidden.
    api<string[]>('/astrologers/skills').then(setAllSkills).catch(() => {});
  }, []);

  const registering = mode === 'register';
  const astroSignup = registering && role === 'astrologer';
  // Registration shows what is missing once the person tries to continue; sign-in just needs a contact.
  const problems: Record<string, string> = {};
  if (registering && name.trim().length < 2) problems.name = t('Enter your full name');
  if (contact.trim().length < 5) problems.contact = t('Enter your mobile number or email');
  if (astroSignup) {
    if (!experience) problems.experience = 'Enter your years of experience';
    if (!skills.length) problems.skills = 'Pick at least one speciality';
    if (!languages.length) problems.languages = 'Pick at least one language';
    if (bio.trim().length < BIO_MIN) problems.bio = `Write at least ${BIO_MIN} characters (${bio.trim().length}/${BIO_MIN})`;
  }
  if (registering && !agree) problems.agree = t('Please accept the Terms and confirm you are 18 or older');
  const show = (k: string) => (tried ? problems[k] : undefined);
  const canContinue = registering ? true : !problems.contact;
  // The "complete all fields" banner goes away by itself once nothing is missing.
  const shownError = error === REQUIRED_MSG && !Object.keys(problems).length ? '' : error;

  const switchMode = (m: Mode) => { setMode(m); setStep('contact'); setError(''); setTried(false); };

  const requestCode = async () => {
    setError('');
    if (Object.keys(problems).length) {
      setTried(true);
      setError(registering ? REQUIRED_MSG : problems.contact);
      return;
    }
    setBusy(true);
    try {
      const r = await api<{ contact: string; dev_code?: string }>('/auth/request-otp', { body: { contact, purpose: mode } });
      setContact(r.contact);
      setDevCode(r.dev_code || '');
      setCode('');
      setStep('code');
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const verify = async () => {
    setError('');
    setBusy(true);
    try {
      const body: Record<string, unknown> = { contact, code, role, name: name.trim(), accept_terms: registering && agree };
      if (astroSignup) Object.assign(body, { experience_years: Number(experience) || 0, skills, languages, bio: bio.trim() });
      const r = await api('/auth/verify-otp', { body });
      await signIn(r.token, r.user);
      if (r.user.role === 'customer' && !r.user.birth_date) router.replace('/birth-details');
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  // Google gives us a verified email; the server matches or creates the account from it.
  const googleSignIn = async (idToken: string) => {
    setError('');
    if (registering) {
      // Same checks as code sign-up, except the contact field: Google supplies the email.
      const rest = Object.keys(problems).filter((k) => k !== 'contact');
      if (rest.length) { setTried(true); setError(REQUIRED_MSG); return; }
    }
    const body: Record<string, unknown> = { id_token: idToken, role, name: name.trim(), accept_terms: registering && agree };
    if (astroSignup) Object.assign(body, { experience_years: Number(experience) || 0, skills, languages, bio: bio.trim() });
    const r = await api('/auth/google', { body });
    await signIn(r.token, r.user);
    if (r.user.role === 'customer' && !r.user.birth_date) router.replace('/birth-details');
  };

  // Help and language: in the hero on phones, a full-width bar above both columns on wide screens.
  const topBar = (
    <Row gap={10} style={!wide && { flex: 1, justifyContent: 'space-between' }}>
                <Pressable onPress={showHelp} accessibilityRole="button" hitSlop={6} style={({ pressed }) => [styles.helpBtn, pressed && { opacity: 0.7 }]}>
                  <View style={styles.helpDot} />
                  <Ionicons name="help-buoy-outline" size={17} color={C.gold} />
                  <Text style={styles.helpText}>{t('24/7 Help')}</Text>
                </Pressable>
                <View style={styles.langBar}>
                  {APP_LANGUAGES.map(([code, label]) => (
                    <Pressable key={code} onPress={() => setLang(code)} hitSlop={4}
                      style={[styles.lang, lang === code && styles.langOn]} accessibilityRole="button" accessibilityState={{ selected: lang === code }}>
                      <Text style={[styles.langText, lang === code && { color: C.white }]}>{label}</Text>
                    </Pressable>
                  ))}
                </View>
                </Row>
  );

  return (
    <View style={{ flex: 1 }}>
      <Backdrop />
      <SafeAreaView style={{ flex: 1 }}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
          <ScrollView contentContainerStyle={[styles.wrap, wide && styles.wrapWide]} keyboardShouldPersistTaps="handled">
            {wide && (
              <Row style={styles.topBarWide}>
                <Brand large />
                {topBar}
              </Row>
            )}
            <View style={[{ gap: 14 }, wide && styles.hero]}>
              {!wide && topBar}
              {/* Wide screens show the brand in the top bar, so the hero starts with the headline and stays on one left edge. */}
              {!wide && <Brand full />}
              <Text display={false} style={[styles.title, wide && styles.titleWide]}>{t('Clarity for every chapter of life.')}</Text>
              <Text style={[styles.sub, wide && styles.subWide]}>
                {wide ? t('Chat or call verified Vedic astrologers, tarot readers and numerologists. Pay only for the minutes you consult.')
                  : t('Chat or call verified astrologers. Pay only for the minutes you use.')}
              </Text>
              {wide && (
                <View style={{ gap: 14, marginTop: 18 }}>
                  {FEATURES.map(([icon, title, text]) => (
                    <Row key={title} gap={14} style={{ alignItems: 'flex-start' }}>
                      <View style={styles.featureIcon}><Ionicons name={`${icon}-outline` as IconName} size={21} color={C.royal} /></View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.featureTitle}>{t(title)}</Text>
                        <Text style={styles.featureText}>{t(text)}</Text>
                      </View>
                    </Row>
                  ))}
                  {stats ? (
                    <Row gap={10} style={styles.stats}>
                      {stats.rating ? (
                        <Row gap={6}>
                          <Row gap={1}>{[0, 1, 2, 3, 4].map((i) => <Ionicons key={i} name="star" size={14} color="#F5A623" />)}</Row>
                          <Text style={styles.statText}><Text style={styles.statStrong}>{stats.rating.toFixed(1)}</Text> / 5 {t('average rating')}</Text>
                        </Row>
                      ) : null}
                      {stats.sessions ? <Text style={styles.statText}><Text style={styles.statStrong}>{stats.sessions.toLocaleString('en-IN')}</Text> {t('consultations completed')}</Text> : null}
                      {stats.online ? (
                        <Row gap={6}><View style={styles.helpDot} /><Text style={[styles.statText, { color: C.green }]}>{t('{n} astrologers online now', { n: stats.online })}</Text></Row>
                      ) : null}
                    </Row>
                  ) : null}
                </View>
              )}
            </View>

            <View style={[{ gap: 24 }, wide && styles.panel]}>
              <Glass style={styles.sheet}>
                {step === 'contact' ? (
                  <>
                    <Segmented<Role> value={role} onChange={setRole} options={[['customer', t('Customer')], ['astrologer', t('Astrologer')]]} />
                    <View style={{ gap: 4 }}>
                      <Text style={styles.h}>{registering ? t('Create your account') : t('Welcome back')}</Text>
                      <Text style={styles.hSub}>{registering ? t('We will send a one-time code to verify your number or email.') : t('Enter your mobile number to sign in with a one-time SMS code (OTP).')}</Text>
                    </View>

                    {registering && <Field label={t('Full name')} required error={show('name')} value={name} onChangeText={setName} placeholder={t('Your name')} autoCapitalize="words" />}
                    <View style={{ gap: 7 }}>
                      <Text style={styles.fieldLabel}>{t('Mobile number or email')}{registering ? <Text style={styles.req}> *</Text> : null}</Text>
                      <View style={[styles.contactBox, !!show('contact') && { borderColor: C.red }]}>
                        {looksPhone && (
                          <View style={styles.prefix}>
                            <Text style={styles.flag}>🇮🇳</Text>
                            <Text style={styles.prefixText}>+91</Text>
                          </View>
                        )}
                        <TextInput value={contact} onChangeText={setContact} placeholder="98765 43210" placeholderTextColor={C.faint}
                          keyboardType="email-address" autoCapitalize="none" autoCorrect={false} style={styles.contactInput}
                          onSubmitEditing={canContinue ? requestCode : undefined} returnKeyType="next" accessibilityLabel={t('Mobile number or email')} />
                      </View>
                      {show('contact') ? <FieldError text={show('contact')!} /> : null}
                    </View>

                    {astroSignup && (
                      <>
                        <Field label="Years of experience" required error={show('experience')} value={experience} keyboardType="number-pad" placeholder="e.g. 8"
                          onChangeText={(t) => setExperience(t.replace(/\D/g, '').slice(0, 2))} />
                        <View style={{ gap: 8 }}>
                          <Text style={styles.label}>Specialities<Text style={styles.req}> *</Text></Text>
                          <View style={styles.chips}>
                            {allSkills.map((s) => <Chip key={s} label={s} active={skills.includes(s)} onPress={() => setSkills((l) => toggle(l, s))} />)}
                          </View>
                          {show('skills') ? <FieldError text={show('skills')!} /> : null}
                        </View>
                        <View style={{ gap: 8 }}>
                          <Text style={styles.label}>Languages you consult in<Text style={styles.req}> *</Text></Text>
                          <View style={styles.chips}>
                            {LANGUAGES.map((s) => <Chip key={s} label={s} active={languages.includes(s)} onPress={() => setLanguages((l) => toggle(l, s))} />)}
                          </View>
                          {show('languages') ? <FieldError text={show('languages')!} /> : null}
                        </View>
                        <Field label="About you" required error={show('bio')} value={bio} onChangeText={setBio} multiline maxLength={1000}
                          hint={bio.trim().length >= BIO_MIN ? 'Customers read this on your profile.' : `${bio.trim().length}/${BIO_MIN} characters minimum. Customers read this on your profile.`}
                          placeholder="Your approach, training and what clients come to you for" />
                        <Row gap={8} style={styles.note}>
                          <Ionicons name="information-circle" size={16} color={C.royal} />
                          <Text style={{ color: C.royal, flex: 1, fontSize: 13 }}>
                            All fields marked * are required. After sign-up, upload your KYC and bank details. Our team approves your profile before you go live.
                          </Text>
                        </Row>
                      </>
                    )}

                    {registering && (
                      <View style={{ gap: 6 }}>
                        <Checkbox checked={agree} onChange={setAgree} error={!!show('agree')}>
                          <Text style={styles.consent}>
                            {t('I am 18 or older and agree to the')} <Text style={styles.consentLink} onPress={() => router.push('/legal')}>{t('Terms and Privacy Policy')}</Text>.
                            {role === 'astrologer' ? ' I confirm the details I give are true and my own.' : ''}
                          </Text>
                        </Checkbox>
                        {show('agree') ? <FieldError text={show('agree')!} /> : null}
                      </View>
                    )}
                    <Pressable onPress={requestCode} disabled={!canContinue || busy} accessibilityRole="button"
                      style={({ pressed }) => [styles.cta, (!canContinue || busy) && { opacity: 0.55 }, pressed && { opacity: 0.85 }]}>
                      {busy ? <ActivityIndicator color={C.white} /> : (
                        <>
                          <Text style={styles.ctaText}>{registering ? t('Send verification code') : t('Continue')}</Text>
                          <Ionicons name="arrow-forward" size={19} color={C.white} />
                        </>
                      )}
                    </Pressable>
                    <GoogleButton onToken={googleSignIn} onError={setError} disabled={busy} />
                    <Pressable onPress={() => switchMode(registering ? 'login' : 'register')} hitSlop={8}>
                      <Text style={styles.switch}>
                        {registering ? t('Already have an account?') + ' ' : t('New here?') + ' '}
                        <Text style={styles.link}>{registering ? t('Sign in') : t('Create an account')}</Text>
                      </Text>
                    </Pressable>
                    {role === 'customer' && offer ? (
                      <Row gap={8} style={styles.offer}>
                        <Ionicons name="gift-outline" size={16} color={C.gold} />
                        <Text style={styles.offerText}>{offer}</Text>
                      </Row>
                    ) : null}
                  </>
                ) : (
                  <>
                    <Pressable onPress={() => setStep('contact')} style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }} hitSlop={8}>
                      <Ionicons name="chevron-back" size={18} color={C.gold} />
                      <Text style={styles.link}>{contact}</Text>
                    </Pressable>
                    <Text style={styles.h}>{t('Enter the 6-digit code')}</Text>
                    {devCode ? (
                      <Row gap={8} style={styles.dev}>
                        <Ionicons name="code-slash" size={15} color={C.gold} />
                        <Text style={{ color: C.gold, fontWeight: '600' }}>Test mode code: {devCode}</Text>
                      </Row>
                    ) : null}
                    <TextInput value={code} onChangeText={(t) => setCode(t.replace(/\D/g, ''))} keyboardType="number-pad" maxLength={6}
                      placeholder="000000" placeholderTextColor={C.faint} autoFocus style={styles.otp}
                      onSubmitEditing={verify} textContentType="oneTimeCode" autoComplete="one-time-code" />
                    <Button title={registering ? t('Verify and create account') : t('Verify and sign in')} onPress={verify} loading={busy} disabled={code.length < 6} />
                    <Pressable onPress={requestCode} hitSlop={8}><Text style={[styles.link, { textAlign: 'center' }]}>{t('Resend code')}</Text></Pressable>
                    <Row gap={8} style={styles.warn}>
                      <Ionicons name="shield-checkmark" size={15} color={C.red} />
                      <Text style={{ color: C.red, flex: 1, fontSize: 13, lineHeight: 17 }}>
                        {t('Never share this code. AstroPower24 staff and astrologers will never ask for it, by phone, chat or message.')}
                      </Text>
                    </Row>
                  </>
                )}
                {shownError ? (
                  <Row gap={6} style={styles.error}>
                    <Ionicons name="alert-circle" size={16} color={C.red} />
                    <Text style={{ color: C.red, flex: 1 }}>{shownError === REQUIRED_MSG ? t(REQUIRED_MSG) : shownError}</Text>
                  </Row>
                ) : null}
              </Glass>

              {!wide && step === 'contact' && (
                <View style={styles.trustRow}>
                  {TRUST.map(([icon, title, sub, color]) => (
                    <View key={title} style={styles.trust}>
                      <View style={[styles.trustIcon, { backgroundColor: color + '14' }]}><Ionicons name={icon} size={16} color={color} /></View>
                      <Text style={styles.trustTitle} numberOfLines={1}>{t(title)}</Text>
                      <Text style={styles.trustSub} numberOfLines={2}>{t(sub)}</Text>
                    </View>
                  ))}
                </View>
              )}


              <View style={styles.footer}>
                {/* Staff sign in at /admin-login directly; it is not linked from the customer app. */}
                <Text style={styles.legal}>© AstroPower24 · {t('For adults 18+. Guidance is for personal insight, not medical, legal or financial advice.')}</Text>
                <Row gap={10}>
                  <Text style={styles.legalLink} onPress={() => router.push('/legal')}>{t('Terms of Service')}</Text>
                  <Text style={styles.legal}>·</Text>
                  <Text style={styles.legalLink} onPress={() => router.push('/legal')}>{t('Privacy Policy')}</Text>
                </Row>
              </View>
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapWide: { maxWidth: 1240, flexDirection: 'row', alignItems: 'center', gap: 80, paddingHorizontal: 48, paddingTop: 110, paddingBottom: 48 },
  topBarWide: { position: 'absolute', top: 28, left: 48, right: 48, justifyContent: 'space-between' },
  hero: { flex: 1, minWidth: 0 },
  panel: { width: 440 },
  titleWide: { fontSize: 56, lineHeight: 62, fontWeight: '600', letterSpacing: -1.6, textAlign: 'left', marginBottom: 4 },
  subWide: { fontSize: 18, lineHeight: 26, textAlign: 'left', maxWidth: 520, marginBottom: 6 },
  featureIcon: { width: 48, height: 48, borderRadius: 14, backgroundColor: C.white, borderWidth: 1, borderColor: C.edge, alignItems: 'center', justifyContent: 'center' },
  featureTitle: { fontSize: 16, fontWeight: '600', color: C.ink },
  featureText: { fontSize: 15, color: C.muted, lineHeight: 20, marginTop: 2 },
  wrap: { flexGrow: 1, width: '100%', maxWidth: 460, alignSelf: 'center', justifyContent: 'center', padding: 22, gap: 24 },
  title: { fontSize: 32, fontWeight: '600', color: C.ink, letterSpacing: -0.9, lineHeight: 38, textAlign: 'center' },
  sub: { color: C.muted, fontSize: 16, lineHeight: 22, textAlign: 'center' },
  sheet: { padding: 24, gap: 18 },
  h: { fontSize: 26, fontWeight: '600', color: C.ink, letterSpacing: -0.5 },
  label: { fontSize: 15, fontWeight: '600', color: C.ink },
  req: { color: C.red, fontWeight: '700' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  note: { backgroundColor: C.royalSoft, padding: 12, borderRadius: radius.sm, alignItems: 'flex-start' },
  otp: { position: 'relative', fontSize: 28, letterSpacing: 12, textAlign: 'center', fontWeight: '600', color: C.ink, paddingVertical: 14,
    backgroundColor: C.white, borderRadius: radius.sm, borderWidth: 1, borderColor: C.line },
  dev: { backgroundColor: C.goldSoft, padding: 12, borderRadius: radius.sm },
  link: { color: C.gold, fontWeight: '600', fontSize: 15 },
  switch: { color: C.muted, fontSize: 15, textAlign: 'center' },
  error: { backgroundColor: 'rgba(217,58,43,0.08)', padding: 12, borderRadius: radius.sm },
  legal: { color: C.muted, fontSize: 12, textAlign: 'center' },
  legalLink: { color: C.muted, fontSize: 12, textDecorationLine: 'underline' },
  helpDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#34C759' },
  stats: { flexWrap: 'wrap', columnGap: 22, rowGap: 8, marginTop: 18, paddingTop: 16, borderTopWidth: 1, borderTopColor: C.line },
  statText: { fontSize: 14, color: C.muted },
  statStrong: { color: C.ink, fontWeight: '700' },
  offer: { justifyContent: 'center', paddingVertical: 11, paddingHorizontal: 14, borderRadius: radius.md, backgroundColor: C.goldSoft, borderWidth: 1, borderColor: C.goldLine },
  offerText: { color: C.gold, fontWeight: '600', fontSize: 14, flexShrink: 1, textAlign: 'center' },
  helpBtn: { flexDirection: 'row', alignItems: 'center', gap: 7, backgroundColor: C.white, borderWidth: 1, borderColor: C.edge, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8 },
  helpText: { fontSize: 14, fontWeight: '500', color: C.ink },
  langBar: { flexDirection: 'row', backgroundColor: '#3A0A0E', borderRadius: 999, padding: 3 },
  lang: { paddingHorizontal: 13, paddingVertical: 6, borderRadius: 999 },
  langOn: { backgroundColor: 'rgba(255,255,255,0.18)' },
  langText: { color: 'rgba(255,255,255,0.85)', fontWeight: '600', fontSize: 13 },
  hSub: { fontSize: 14, color: C.muted, lineHeight: 20 },
  fieldLabel: { fontSize: 12, fontWeight: '700', color: C.ink, letterSpacing: 1, textTransform: 'uppercase' },
  contactBox: { flexDirection: 'row', alignItems: 'center', backgroundColor: C.white, borderWidth: 1, borderColor: C.line, borderRadius: radius.md, minHeight: 54 },
  prefix: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingLeft: 14, paddingRight: 12, borderRightWidth: 1, borderRightColor: C.line, alignSelf: 'stretch' },
  flag: { fontSize: 18 },
  prefixText: { fontSize: 16, fontWeight: '500', color: C.ink },
  contactInput: { flex: 1, fontSize: 16, color: C.ink, paddingHorizontal: 14, paddingVertical: 14 },
  cta: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, backgroundColor: C.gold, borderRadius: radius.md, minHeight: 54 },
  ctaText: { fontSize: 17, fontWeight: '700', color: C.white },
  trustRow: { flexDirection: 'row', gap: 8 },
  trust: { flex: 1, minWidth: 0, alignItems: 'center', gap: 4, backgroundColor: C.white, borderWidth: 1, borderColor: C.edge, borderRadius: radius.md, paddingVertical: 14, paddingHorizontal: 6 },
  trustIcon: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', marginBottom: 2 },
  trustTitle: { fontSize: 13, fontWeight: '700', color: C.ink, textAlign: 'center' },
  trustSub: { fontSize: 11, color: C.muted, textAlign: 'center' },
  footer: { gap: 12, alignItems: 'center', borderTopWidth: 1, borderTopColor: C.line, paddingTop: 18 },
  warn: { alignItems: 'flex-start', backgroundColor: 'rgba(217,58,43,0.07)', padding: 12, borderRadius: 12 },
  consent: { color: C.ink, fontSize: 13, lineHeight: 19 },
  consentLink: { color: C.gold, fontWeight: '600' },
  admin: { color: C.faint, fontSize: 13 },
});

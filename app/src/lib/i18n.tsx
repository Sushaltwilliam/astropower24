/**
 * App language (English / हिन्दी) for the customer screens.
 *
 * Strings are written in English in the code and looked up here: `t('Wallet balance')`.
 * Placeholders use braces: `t('{n} min free', { n: 5 })`. Anything without a Hindi
 * translation falls back to English, so a missing entry never breaks a screen.
 * Astrologer and admin screens stay in English.
 */
import * as SecureStore from 'expo-secure-store';
import { createContext, ReactNode, useCallback, useContext, useEffect, useState } from 'react';
import { Platform } from 'react-native';

import { HI } from './i18n-hi';

export type Lang = 'en' | 'hi';
export const LANGUAGES: [Lang, string][] = [['en', 'English'], ['hi', 'हिन्दी']];
const KEY = 'ap24_lang';

type Vars = Record<string, string | number>;
const fill = (s: string, vars?: Vars) => (vars ? s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : s);

interface Ctx { lang: Lang; setLang: (l: Lang) => void; t: (s: string, vars?: Vars) => string }
const LangCtx = createContext<Ctx>({ lang: 'en', setLang: () => {}, t: fill });

async function readLang(): Promise<string | null> {
  try {
    return Platform.OS === 'web' ? localStorage.getItem(KEY) : await SecureStore.getItemAsync(KEY);
  } catch {
    return null;
  }
}

async function writeLang(l: Lang) {
  try {
    if (Platform.OS === 'web') localStorage.setItem(KEY, l);
    else await SecureStore.setItemAsync(KEY, l);
  } catch {}
}

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>('en');
  useEffect(() => { readLang().then((l) => l === 'hi' && setLangState('hi')); }, []);
  const setLang = useCallback((l: Lang) => { setLangState(l); writeLang(l); }, []);
  const t = useCallback((s: string, vars?: Vars) => fill(lang === 'hi' ? HI[s] ?? s : s, vars), [lang]);
  return <LangCtx.Provider value={{ lang, setLang, t }}>{children}</LangCtx.Provider>;
}

export const useT = () => useContext(LangCtx);

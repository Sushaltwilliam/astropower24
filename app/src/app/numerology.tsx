import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from '@/components/text';

import { Button, Card, Chip, Columns, Field, H2, Label, P, Row, Screen, Stat, Stats } from '@/components/ui';
import { C, radius } from '@/constants/theme';
import { birthNumber, formatDateInput, fromIsoDate, lifePath, NUMBER_MEANING, personalYear, toIsoDate, YEAR_MEANING } from '@/lib/astro';
import { useAuth } from '@/lib/auth';
import { useT } from '@/lib/i18n';

/** Numerology from the date of birth: life path, birth number and the personal year. */
export default function Numerology() {
  const { t } = useT();
  const { user } = useAuth();
  const [input, setInput] = useState(fromIsoDate(user?.birth_date));
  const iso = toIsoDate(input);
  const path = iso ? lifePath(iso) : null;
  const meaning = path ? NUMBER_MEANING[path] : null;
  const year = iso ? personalYear(iso) : null;

  return (
    <Screen tabs={false} edges={[]}>
      <Field label={t('Date of birth')} value={input} placeholder="DD/MM/YYYY" keyboardType="number-pad" onChangeText={(v) => setInput(formatDateInput(v))} />
      {path && meaning && iso ? (
        <Columns>
          <View style={{ gap: 16 }}>
            <View style={styles.hero}>
              <Text style={styles.eyebrow}>{t('Life path number')}</Text>
              <Text display style={styles.number}>{path}</Text>
              <Text style={styles.title}>{t(meaning.title)}</Text>
              <Text style={styles.planet}>{t('Ruled by {planet}', { planet: t(meaning.planet) })}</Text>
            </View>
            <Card>
              <P>{t(meaning.text)}</P>
              <Row gap={8} style={{ flexWrap: 'wrap' }}>{meaning.strengths.map((s) => <Chip key={s} label={t(s)} />)}</Row>
            </Card>
          </View>
          <View style={{ gap: 16 }}>
            <Stats>
              <Stat label={t('Birth number')} value={String(birthNumber(iso))} />
              <Stat dark label={t('Personal year {year}', { year: new Date().getFullYear() })} value={String(year)} />
            </Stats>
            {year && YEAR_MEANING[year] && (
              <Card>
                <H2>{t('Your {year}', { year: new Date().getFullYear() })}</H2>
                <P>{t(YEAR_MEANING[year])}</P>
              </Card>
            )}
            <Card>
              <H2>{t('Go deeper')}</H2>
              <P muted>{t('A numerologist can read your name number, lucky dates and the right spelling for a name or business.')}</P>
              <Button kind="outline" icon="chatbubbles" title={t('Ask a numerologist')} onPress={() => router.push({ pathname: '/astrologers', params: { skill: 'Numerology' } })} />
            </Card>
          </View>
        </Columns>
      ) : (
        <Label>{t('Enter a full date of birth to see the numbers.')}</Label>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  hero: { padding: 22, borderRadius: radius.lg, alignItems: 'center', gap: 4, backgroundColor: C.royal },
  eyebrow: { color: 'rgba(255,255,255,0.72)', fontSize: 13, fontWeight: '500' },
  number: { color: C.goldLight, fontSize: 72, fontWeight: '700', lineHeight: 84 },
  title: { color: '#FFFFFF', fontSize: 20, fontWeight: '700' },
  planet: { color: 'rgba(255,255,255,0.85)', fontSize: 15 },
});

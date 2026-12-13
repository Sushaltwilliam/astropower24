import { View } from 'react-native';

import { Text } from '@/components/text';
import { Card, H2, Ionicons, IconName, Row } from '@/components/ui';
import { C } from '@/constants/theme';
import { useAppInfo } from '@/lib/app-info';
import { useT } from '@/lib/i18n';

const RULES: [IconName, string][] = [
  ['key', 'We never ask for your login code, password, card number or UPI PIN, on any channel.'],
  ['wallet', 'Pay only inside the app. Astrologers never need your bank details, UPI ID or phone number.'],
  ['globe', 'Our only website is astropower24.com. Don’t sign in through links in SMS, WhatsApp or social media.'],
  ['flag', 'If someone asks you to pay outside the app or share a code, raise a ticket above.'],
];

/** Anti-fraud guidance: what AstroPower24 will never ask for, and how official contact looks. */
export function StaySafe() {
  const info = useAppInfo();
  const { t } = useT();
  const official = [info?.support_email, info?.support_phone].filter(Boolean).join(' · ');
  return (
    <Card>
      <Row gap={8}><Ionicons name="shield-checkmark" size={20} color={C.green} /><H2>{t('Stay safe from fraud')}</H2></Row>
      {RULES.map(([icon, text]) => (
        <Row key={text} gap={10} style={{ alignItems: 'flex-start' }}>
          <View style={{ width: 28, height: 28, borderRadius: 14, backgroundColor: C.greenSoft, alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name={icon} size={14} color={C.green} />
          </View>
          <Text style={{ flex: 1, color: C.ink, fontSize: 15, lineHeight: 20 }}>{t(text)}</Text>
        </Row>
      ))}
      {official ? <Text style={{ color: C.muted, fontSize: 13 }}>{t('Official support')}: {official}</Text> : null}
    </Card>
  );
}

import { useState } from 'react';
import { View } from 'react-native';
import { Text } from '@/components/text';

import { Card, Columns, H2, Ionicons, IconName, Label, P, Row, Screen, Segmented } from '@/components/ui';
import { C } from '@/constants/theme';
import { useAppInfo } from '@/lib/app-info';

type Tab = 'privacy' | 'customers' | 'astrologers';

const CONTENT: Record<Tab, [IconName, string, string[]][]> = {
  privacy: [
    ['person-circle', 'What we collect', [
      'Your name, mobile number or email, and the birth details you choose to add.',
      'Your chats, call times, wallet recharges and reviews, so we can bill correctly and resolve issues.',
    ]],
    ['eye-off', 'Who can see it', [
      'Only the astrologer you consult sees your birth details, and only during that consultation.',
      'Phone calls are number-masked: neither side sees the other’s phone number.',
      'Astrologers’ ID documents and bank details are seen only by our verification team, are encrypted, and every view is logged.',
      'Phone numbers, emails, UPI IDs and links are hidden in chat, so no one can move you off the platform.',
    ]],
    ['card', 'Payments', [
      'Payments are processed by Razorpay. We never see or store your card or UPI details.',
    ]],
    ['trash', 'Your choices', [
      'You can update your details at any time.',
      'Me → Delete my account erases your name, contact, birth details and messages. Payment records are kept for the period the law requires.',
      'Me → Sign out of all devices ends every session if a phone is lost.',
    ]],
  ],
  customers: [
    ['wallet', 'Wallet and billing', [
      'Recharge your wallet in advance. GST is shown before you pay.',
      'Consultations are billed per started minute at the astrologer’s listed rate.',
      'A session ends automatically when your balance runs out.',
    ]],
    ['return-down-back', 'Refunds', [
      'If a session had a problem, report it from the session summary. Approved refunds go back to your wallet.',
    ]],
    ['information-circle', 'About guidance', [
      'AstroPower24 is for adults aged 18 and over.',
      'Astrology guidance is for personal insight. It is not a substitute for medical, legal or financial advice.',
      'Never pay an astrologer outside the app, and report anyone who asks you to.',
    ]],
  ],
  astrologers: [
    ['shield-checkmark', 'Verification', [
      'You must complete identity verification and add a bank account in your own name before going live.',
    ]],
    ['pie-chart', 'Commission and payouts', [
      'The platform commission is deducted from each session; the rest is added to your earnings.',
      'Request a payout once you reach the minimum; approved payouts go to your bank account.',
    ]],
    ['chatbubbles', 'Conduct', [
      'Keep conversations respectful and on the platform. Never ask customers for payment or contact details directly.',
    ]],
  ],
};

export default function Legal() {
  const [tab, setTab] = useState<Tab>('privacy');
  const info = useAppInfo();

  const sections = CONTENT[tab];
  return (
    <Screen tabs={false} edges={[]}>
      <Segmented<Tab> value={tab} onChange={setTab} options={[['privacy', 'Privacy'], ['customers', 'Customers'], ['astrologers', 'Astrologers']]} />
      <Columns>
        {[sections.slice(0, Math.ceil(sections.length / 2)), sections.slice(Math.ceil(sections.length / 2))].map((col, ci) => (
          <View key={ci} style={{ gap: 16 }}>
            {col.map(([icon, title, points]) => (
              <Card key={title}>
                <Row gap={10}>
                  <View style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: C.royalSoft, alignItems: 'center', justifyContent: 'center' }}>
                    <Ionicons name={icon} size={17} color={C.royal} />
                  </View>
                  <H2>{title}</H2>
                </Row>
                {points.map((p) => (
                  <Row key={p} gap={10} style={{ alignItems: 'flex-start' }}>
                    <View style={{ width: 5, height: 5, borderRadius: 3, backgroundColor: C.gold, marginTop: 9 }} />
                    <P style={{ flex: 1 }}>{p}</P>
                  </Row>
                ))}
              </Card>
            ))}
          </View>
        ))}
      </Columns>
      <Card>
        <H2>Contact us</H2>
        {info?.support_email || info?.support_phone ? (
          <>
            {info.support_email ? <Row gap={8}><Ionicons name="mail" size={16} color={C.gold} /><Text selectable style={{ color: C.ink }}>{info.support_email}</Text></Row> : null}
            {info.support_phone ? <Row gap={8}><Ionicons name="call" size={16} color={C.gold} /><Text selectable style={{ color: C.ink }}>{info.support_phone}</Text></Row> : null}
          </>
        ) : <P muted>Raise a ticket from Help & support and our team will reply.</P>}
      </Card>
      <Label>Last updated 27 October 2026. Summary for review; the final policy text should be approved by your legal adviser before launch.</Label>
    </Screen>
  );
}

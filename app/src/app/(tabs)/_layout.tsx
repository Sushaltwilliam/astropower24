import { GlassTabs, SideInfo } from '@/components/glass-tabs';
import { cached, rupees } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useT } from '@/lib/i18n';
import { Astrologer, Consultation } from '@/lib/types';

/** Desktop sidebar extras: experts live now, the wallet balance, and a dot while a session is open. */
function useCustomerSideInfo(): SideInfo {
  const { t } = useT();
  const { user } = useAuth();
  const live = (cached<Astrologer[]>('/astrologers') || []).filter((a) => a.is_online).length;
  const open = (cached<Consultation[]>('/consultations') || []).some((c) => ['requested', 'connecting', 'active'].includes(c.status));
  return {
    astrologers: live ? { text: t('{n} live', { n: live }), live: true } : {},
    wallet: { text: rupees(user?.wallet_paise || 0) },
    history: { dot: open },
  };
}

export default function CustomerTabs() {
  const { t } = useT();
  const { user } = useAuth();
  // An expert or admin lands here for an instant before the root layout moves them on: draw nothing, load nothing.
  if (user && user.role !== 'customer') return null;
  // [route, sidebar label, icon, shorter phone tab label]
  return (
    <GlassTabs area="Customer" useSideInfo={useCustomerSideInfo} tabs={[
      ['index', t('Home'), 'home'],
      ['astrologers', t('Astrologers'), 'people', t('Experts')],
      ['wallet', t('Wallet'), 'wallet'],
      ['history', t('Consultations'), 'chatbubbles', t('Chats')],
      ['profile', t('My profile'), 'person-circle', t('Me')],
    ]} />
  );
}

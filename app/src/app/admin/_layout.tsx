import { GlassTabs } from '@/components/glass-tabs';

export default function AdminTabs() {
  return (
    <GlassTabs area="Master admin" tabs={[
      ['index', 'Overview', 'stats-chart', 'Home'],
      ['astrologers', 'Experts', 'ribbon'],
      ['sessions', 'Sessions', 'chatbubbles', 'Live'],
      ['users', 'Users', 'people'],
      ['finance', 'Finance', 'cash'],
      ['support', 'Support', 'help-buoy'],
      ['settings', 'Settings', 'settings', 'Setup'],
    ]} />
  );
}

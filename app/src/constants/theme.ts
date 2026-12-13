import { Platform } from 'react-native';

/**
 * Light theme: a flat warm-ivory page, white surfaces with crisp hairline edges, no shadows or blur,
 * the phone's system font (SF Pro on iPhone), and the brand's red and gold: deep red for strong surfaces
 * and selected states, gold for accents and money.
 */
export const C = {
  bg: '#F7F2EB',
  bgTop: '#FBF7F1',
  ink: '#1C1714',        // warm near-black
  muted: '#6F655B',
  faint: '#A69C91',
  line: 'rgba(60,45,25,0.10)',
  edge: 'rgba(60,45,25,0.09)',   // 1px outline of cards and fields: what makes surfaces read crisp
  gold: '#A4701F',
  goldLight: '#F2D08A',
  goldSoft: 'rgba(164,112,31,0.12)',
  goldLine: 'rgba(164,112,31,0.28)',  // hairline gold accents
  royal: '#7A0E15',      // deep brand red: hero cards, selected chips, the wallet card
  maroon: '#920A11',      // logo red
  brandGold: '#C9A13B',   // logo "24"
  royalSoft: 'rgba(146,10,17,0.08)',
  fill: 'rgba(110,95,70,0.08)',        // input / segmented background
  night: '#16120D',
  green: '#248A3D',
  greenSoft: 'rgba(36,138,61,0.12)',
  orange: '#C26A00',
  red: '#D93A2B',
  white: '#FFFFFF',
  // kept for older imports
  ivory: '#F7F3EC',
  cream: 'rgba(118,118,128,0.08)',
  card: 'rgba(255,255,255,0.62)',
  nightSoft: '#2A231A',
};

/**
 * Typeface: the phone's own system font everywhere (SF Pro on iPhone, Roboto on Android, the same faces in browsers),
 * so words and numbers always match and nothing has to download. Weight comes from `fontWeight`;
 * `@/components/text` makes headlines heavier.
 */
export const SYSTEM_FONT = Platform.select({
  ios: 'System',
  android: 'sans-serif',
  default: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
}) as string;
export const F = {
  sans: { 400: SYSTEM_FONT, 500: SYSTEM_FONT, 600: SYSTEM_FONT, 700: SYSTEM_FONT },
  display: { 400: SYSTEM_FONT, 500: SYSTEM_FONT, 600: SYSTEM_FONT, 700: SYSTEM_FONT },
} as const;
/**
 * The type scale. Every font size in the app is one of these steps, so the same role always looks the same:
 * caption 11 (uppercase labels, badges) · small 12 · meta 13 (secondary lines) · body 15 · input 16 · title 17
 * (row and card titles) · h2 20 (section titles) · h3 24 · h1 28 (page titles, serif) · hero 34 (serif) and the
 * big serif numerals 40 / 52 / 72. Sizes from 28 up are set in Fraunces automatically (see components/text).
 */
export const T = { caption: 11, small: 12, meta: 13, body: 15, input: 16, title: 17, h2: 20, h3: 24, h1: 28, hero: 34, numeral: 40 } as const;
export const DISPLAY_FROM = 28;
export const font = F.sans[400];
/** @deprecated kept so older screens keep compiling. */
export const serif = F.display[600];

export const radius = { sm: 12, md: 16, lg: 22, pill: 999 };
export const MaxWidth = 720;
export const TAB_BAR_SPACE = 84; // room for the docked tab bar

// Surfaces are flat: a white card with a hairline edge on an ivory page needs no shadow. Kept as an
// empty style so older call sites keep compiling.
export const shadow = {} as object;

export const STATUS_COLOR: Record<string, string> = {
  requested: C.orange, active: C.green, ended: C.gold, rejected: C.red, missed: C.muted, cancelled: C.muted,
  pending: C.orange, approved: C.green, suspended: C.red, paid: C.green, open: C.orange, resolved: C.green,
};

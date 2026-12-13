import { IconName } from '@/components/ui';

/** The twelve Vedic signs, in the zodiac's order. `key` matches the server's sign names. */
export interface Sign { key: string; en: string; glyph: string; element: 'Fire' | 'Earth' | 'Air' | 'Water'; ruler: string; dates: string }
export const ZODIAC: Sign[] = [
  { key: 'Mesha', en: 'Aries', glyph: '♈︎', element: 'Fire', ruler: 'Mars', dates: '14 Apr – 14 May' },
  { key: 'Vrishabha', en: 'Taurus', glyph: '♉︎', element: 'Earth', ruler: 'Venus', dates: '15 May – 14 Jun' },
  { key: 'Mithuna', en: 'Gemini', glyph: '♊︎', element: 'Air', ruler: 'Mercury', dates: '15 Jun – 15 Jul' },
  { key: 'Karka', en: 'Cancer', glyph: '♋︎', element: 'Water', ruler: 'Moon', dates: '16 Jul – 16 Aug' },
  { key: 'Simha', en: 'Leo', glyph: '♌︎', element: 'Fire', ruler: 'Sun', dates: '17 Aug – 16 Sep' },
  { key: 'Kanya', en: 'Virgo', glyph: '♍︎', element: 'Earth', ruler: 'Mercury', dates: '17 Sep – 16 Oct' },
  { key: 'Tula', en: 'Libra', glyph: '♎︎', element: 'Air', ruler: 'Venus', dates: '17 Oct – 15 Nov' },
  { key: 'Vrishchika', en: 'Scorpio', glyph: '♏︎', element: 'Water', ruler: 'Mars', dates: '16 Nov – 15 Dec' },
  { key: 'Dhanu', en: 'Sagittarius', glyph: '♐︎', element: 'Fire', ruler: 'Jupiter', dates: '16 Dec – 13 Jan' },
  { key: 'Makara', en: 'Capricorn', glyph: '♑︎', element: 'Earth', ruler: 'Saturn', dates: '14 Jan – 12 Feb' },
  { key: 'Kumbha', en: 'Aquarius', glyph: '♒︎', element: 'Air', ruler: 'Saturn', dates: '13 Feb – 13 Mar' },
  { key: 'Meena', en: 'Pisces', glyph: '♓︎', element: 'Water', ruler: 'Jupiter', dates: '14 Mar – 13 Apr' },
];
export const ELEMENT_COLOR: Record<Sign['element'], string> = { Fire: '#D9622B', Earth: '#5E8C3A', Air: '#3D7FC4', Water: '#2E7F86' };
export const signByKey = (key: string) => ZODIAC.find((s) => s.key === key || s.en === key);

/** Vedic sun sign from a date of birth (Lahiri-based date ranges, same as the server). */
export function vedicSunSign(isoDate: string): Sign {
  const [, m, d] = isoDate.split('-').map(Number);
  const key = m * 100 + d;
  const starts = [[1, 14, 'Makara'], [2, 13, 'Kumbha'], [3, 14, 'Meena'], [4, 14, 'Mesha'], [5, 15, 'Vrishabha'], [6, 15, 'Mithuna'],
    [7, 16, 'Karka'], [8, 17, 'Simha'], [9, 17, 'Kanya'], [10, 17, 'Tula'], [11, 16, 'Vrishchika'], [12, 16, 'Dhanu']] as const;
  let sign = 'Dhanu';
  for (const [sm, sd, name] of starts) if (key >= sm * 100 + sd) sign = name;
  return signByKey(sign)!;
}

/** The free tools on the home screen, in display order. */
export const TOOLS: { key: string; title: string; icon: IconName; color: string; href: string }[] = [
  { key: 'kundli', title: 'Kundli', icon: 'planet', color: '#920A11', href: '/kundli' },
  { key: 'horoscope', title: 'Horoscope', icon: 'sunny', color: '#C26A00', href: '/horoscope' },
  { key: 'matching', title: 'Matching', icon: 'heart-circle', color: '#C2477A', href: '/matching' },
  { key: 'panchang', title: 'Panchang', icon: 'calendar', color: '#248A3D', href: '/panchang' },
  { key: 'tarot', title: 'Tarot', icon: 'albums', color: '#7A0E15', href: '/tarot' },
  { key: 'numerology', title: 'Numerology', icon: 'keypad', color: '#A4701F', href: '/numerology' },
];

// ---- Numerology ----
function digitSum(n: number): number {
  while (n > 9 && n !== 11 && n !== 22 && n !== 33) n = String(n).split('').reduce((a, c) => a + Number(c), 0);
  return n;
}
/** Life path: every digit of the full date of birth, reduced to one digit (11, 22 and 33 are kept as master numbers). */
export function lifePath(isoDate: string): number {
  const [y, m, d] = isoDate.split('-').map(Number);
  return digitSum(digitSum(y) + digitSum(m) + digitSum(d));
}
/** Birth day number (the day of the month, reduced) and the personal year running now. */
export const birthNumber = (isoDate: string) => digitSum(Number(isoDate.split('-')[2]));
export function personalYear(isoDate: string, year = new Date().getFullYear()): number {
  const [, m, d] = isoDate.split('-').map(Number);
  const n = digitSum(digitSum(m) + digitSum(d) + digitSum(year));
  return n > 9 ? digitSum(Number(String(n).split('').reduce((a, c) => a + Number(c), 0))) : n;
}
export const NUMBER_MEANING: Record<number, { title: string; planet: string; text: string; strengths: string[] }> = {
  1: { title: 'The Leader', planet: 'Sun', text: 'You are at your best when you begin things. Independence and a clear goal bring out your energy.', strengths: ['Initiative', 'Courage', 'Self-belief'] },
  2: { title: 'The Peacemaker', planet: 'Moon', text: 'You read people well and bring calm to a room. Partnerships and patience are where you shine.', strengths: ['Empathy', 'Diplomacy', 'Intuition'] },
  3: { title: 'The Communicator', planet: 'Jupiter', text: 'Ideas and words come easily to you. Teaching, writing and anything creative suits you.', strengths: ['Expression', 'Optimism', 'Creativity'] },
  4: { title: 'The Builder', planet: 'Rahu', text: 'You make plans real, one solid step at a time. People rely on your discipline and honesty.', strengths: ['Discipline', 'Loyalty', 'Practicality'] },
  5: { title: 'The Explorer', planet: 'Mercury', text: 'Change and new experiences keep you alive. You learn fast and adapt faster.', strengths: ['Curiosity', 'Adaptability', 'Quick thinking'] },
  6: { title: 'The Nurturer', planet: 'Venus', text: 'Home, family and beauty matter deeply to you. You take responsibility for the people you love.', strengths: ['Care', 'Harmony', 'Responsibility'] },
  7: { title: 'The Seeker', planet: 'Ketu', text: 'You look beneath the surface for meaning. Study, reflection and spiritual practice suit you.', strengths: ['Insight', 'Depth', 'Wisdom'] },
  8: { title: 'The Achiever', planet: 'Saturn', text: 'You are made for long, steady effort that pays off. Authority and responsibility grow with time.', strengths: ['Ambition', 'Endurance', 'Judgement'] },
  9: { title: 'The Humanitarian', planet: 'Mars', text: 'You care about the bigger picture and give generously. Courage and compassion define you.', strengths: ['Generosity', 'Passion', 'Idealism'] },
  11: { title: 'The Visionary', planet: 'Moon and Sun', text: 'A master number: strong intuition and the ability to inspire others, with a need for inner balance.', strengths: ['Inspiration', 'Sensitivity', 'Vision'] },
  22: { title: 'The Master Builder', planet: 'Rahu and Moon', text: 'A master number: big dreams with the practical sense to build them for many people.', strengths: ['Vision', 'Organisation', 'Purpose'] },
  33: { title: 'The Master Teacher', planet: 'Jupiter', text: 'A master number: devotion to guiding and healing others, at its best with clear boundaries.', strengths: ['Compassion', 'Guidance', 'Service'] },
};
export const YEAR_MEANING: Record<number, string> = {
  1: 'A year of fresh starts: begin the thing you have been postponing.', 2: 'A year for patience and partnerships; slow and steady wins.',
  3: 'A social, creative year: share your ideas and enjoy people.', 4: 'A year to build foundations: routines, savings and steady work.',
  5: 'A year of change and travel; stay flexible.', 6: 'A year centred on home, family and commitments.',
  7: 'A reflective year: learn, rest and look inward.', 8: 'A year of results: effort turns into recognition and money.',
  9: 'A year of completion: finish, forgive and clear space for what comes next.',
};

// ---- Tarot: the 22 Major Arcana, card of the day ----
export const MAJOR_ARCANA: { name: string; keywords: string; message: string; icon: IconName; hue: string }[] = [
  { name: 'The Fool', keywords: 'Beginnings · Trust · Freedom', message: 'Say yes to something new today. You do not need every answer before the first step.', icon: 'walk', hue: '#E8A33D' },
  { name: 'The Magician', keywords: 'Skill · Focus · Action', message: 'You already have what you need. Bring your attention to one task and make it happen.', icon: 'color-wand', hue: '#C2477A' },
  { name: 'The High Priestess', keywords: 'Intuition · Silence · Inner knowing', message: 'Listen to the quiet voice inside. The answer is clearer when you stop pushing for it.', icon: 'moon', hue: '#3D5AA8' },
  { name: 'The Empress', keywords: 'Abundance · Care · Growth', message: 'Nurture what you love: a person, a project or yourself. Growth follows care.', icon: 'flower', hue: '#5E8C3A' },
  { name: 'The Emperor', keywords: 'Structure · Authority · Stability', message: 'Order brings peace today. Set a boundary or a plan and keep to it.', icon: 'shield', hue: '#A4372A' },
  { name: 'The Hierophant', keywords: 'Tradition · Guidance · Learning', message: 'Seek advice from someone experienced. Time-tested ways serve you well now.', icon: 'library', hue: '#8A6A2E' },
  { name: 'The Lovers', keywords: 'Union · Choice · Harmony', message: 'A heartfelt choice is in front of you. Choose what matches your values.', icon: 'heart', hue: '#D04A6E' },
  { name: 'The Chariot', keywords: 'Willpower · Direction · Victory', message: 'Hold your direction firmly. Determination carries you past today’s obstacles.', icon: 'rocket', hue: '#3D7FC4' },
  { name: 'Strength', keywords: 'Courage · Patience · Gentleness', message: 'Real strength is calm. Meet a difficult moment with patience instead of force.', icon: 'paw', hue: '#D9622B' },
  { name: 'The Hermit', keywords: 'Reflection · Solitude · Wisdom', message: 'Step back and think before you act. A little time alone brings clarity.', icon: 'flashlight', hue: '#5A5A7A' },
  { name: 'Wheel of Fortune', keywords: 'Cycles · Change · Luck', message: 'Things are turning. Stay open; a change you did not plan can work in your favour.', icon: 'sync-circle', hue: '#B5781C' },
  { name: 'Justice', keywords: 'Fairness · Truth · Balance', message: 'Be honest and fair, with others and with yourself. Clear decisions bring peace.', icon: 'scale', hue: '#4A6B8A' },
  { name: 'The Hanged Man', keywords: 'Pause · Surrender · New view', message: 'Waiting is not wasting. Look at the situation from a different angle.', icon: 'hourglass', hue: '#2E8A7A' },
  { name: 'Death', keywords: 'Endings · Transformation · Renewal', message: 'Let something old end gracefully. Room is being made for something better.', icon: 'leaf', hue: '#4A4A5A' },
  { name: 'Temperance', keywords: 'Balance · Moderation · Healing', message: 'The middle path is the wise one today. Blend effort with rest.', icon: 'water', hue: '#3D9AB0' },
  { name: 'The Devil', keywords: 'Attachment · Habits · Release', message: 'Notice what holds you back. Naming a habit is the first step to freeing yourself.', icon: 'link', hue: '#7A2C2C' },
  { name: 'The Tower', keywords: 'Sudden change · Truth · Breakthrough', message: 'A surprise may shake things up. What falls was not built to last; rebuild stronger.', icon: 'flash', hue: '#C24A2A' },
  { name: 'The Star', keywords: 'Hope · Healing · Inspiration', message: 'Hope returns. Trust that things are healing and keep your faith in the future.', icon: 'star', hue: '#4A7FD4' },
  { name: 'The Moon', keywords: 'Dreams · Uncertainty · Intuition', message: 'Not everything is clear yet. Move gently and let your intuition guide you.', icon: 'moon-outline', hue: '#5B4A9C' },
  { name: 'The Sun', keywords: 'Joy · Success · Warmth', message: 'A bright, positive day. Share your happiness; it multiplies.', icon: 'sunny', hue: '#E89A1C' },
  { name: 'Judgement', keywords: 'Awakening · Calling · Second chances', message: 'An inner call is getting louder. Answer it; it is a chance to begin again.', icon: 'megaphone', hue: '#8A4AB0' },
  { name: 'The World', keywords: 'Completion · Fulfilment · Wholeness', message: 'A cycle completes. Celebrate how far you have come before the next journey.', icon: 'earth', hue: '#2E8A5A' },
];
/** The same card all day for the same person; a new one each day. */
export function cardOfTheDay(seed: string | number, day = new Date()): number {
  const key = `${seed}:${day.getFullYear()}-${day.getMonth() + 1}-${day.getDate()}`;
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  return Math.abs(h) % MAJOR_ARCANA.length;
}

// ---- Dates typed as DD/MM/YYYY ----
export function formatDateInput(raw: string): string {
  const d = raw.replace(/\D/g, '').slice(0, 8);
  return [d.slice(0, 2), d.slice(2, 4), d.slice(4, 8)].filter(Boolean).join('/');
}
export function toIsoDate(ddmmyyyy: string): string | null {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(ddmmyyyy);
  if (!m) return null;
  const [, dd, mm, yyyy] = m;
  const dt = new Date(Number(yyyy), Number(mm) - 1, Number(dd));
  if (dt.getDate() !== Number(dd) || dt.getMonth() !== Number(mm) - 1 || Number(yyyy) < 1900 || dt > new Date()) return null;
  return `${yyyy}-${mm}-${dd}`;
}
export const fromIsoDate = (iso?: string | null) => (iso ? iso.split('-').reverse().join('/') : '');
export function formatTimeInput(raw: string): string {
  const d = raw.replace(/\D/g, '').slice(0, 4);
  return d.length > 2 ? `${d.slice(0, 2)}:${d.slice(2)}` : d;
}
export const validTime = (t: string) => t === '' || (/^\d{2}:\d{2}$/.test(t) && Number(t.slice(0, 2)) < 24 && Number(t.slice(3)) < 60);
export const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

import { useState } from 'react';
import { View } from 'react-native';
import Svg, { Circle, G, Line, Polygon, Rect, Text as SvgText, TSpan } from 'react-native-svg';

import { C, F } from '@/constants/theme';

export interface ChartCell { sign: number; planets: string[] }
export interface DivisionalChart { ascendant: number; cells: ChartCell[] }
export interface WheelPoint { abbr: string; tropical: number; retro: boolean }
export type ChartStyle = 'north' | 'south' | 'wheel';

const SIGN_SHORT = ['Ari', 'Tau', 'Gem', 'Can', 'Leo', 'Vir', 'Lib', 'Sco', 'Sag', 'Cap', 'Aqu', 'Pis'];
const GLYPH = ['♈︎', '♉︎', '♊︎', '♋︎', '♌︎', '♍︎', '♎︎', '♏︎', '♐︎', '♑︎', '♒︎', '♓︎'];
const LINE = 'rgba(164,112,31,0.55)';
const FRAME = 'rgba(164,112,31,0.75)';
const PAPER = '#FBF8F2';
const RED = C.maroon;
const SANS = F.sans[600]; // the system font, like the rest of the app

/** Planet labels split into short lines so they fit the small triangle houses. */
function lines(planets: string[], perLine: number) {
  const out: string[][] = [];
  for (let i = 0; i < planets.length; i += perLine) out.push(planets.slice(i, i + perLine));
  return out;
}

/** Rows of planet labels, centred on (x, y); the "(R)" of a retrograde planet is drawn in red. */
function Stack({ x, y, rows, size }: { x: number; y: number; rows: string[][]; size: number }) {
  const lh = size * 1.25;
  const top = y - ((rows.length - 1) * lh) / 2 + size * 0.35;
  return <>{rows.map((row, i) => {
    const y0 = top + i * lh;
    const common = { x, y: y0, fontSize: size, fontFamily: SANS, fontWeight: '600' as const, fill: C.ink, textAnchor: 'middle' as const };
    // Plain rows are one string, so every platform keeps the spaces between planets.
    if (!row.some((p) => p.endsWith('(R)'))) return <SvgText key={i} {...common}>{row.join(' ')}</SvgText>;
    // Rows with a retrograde planet colour its "(R)" red; the gap between planets is an explicit offset,
    // because Android drops plain spaces between separate text pieces.
    return (
      <SvgText key={i} {...common}>
        {row.flatMap((p, j) => {
          const retro = p.endsWith('(R)');
          const gap = j > 0 ? size * 0.3 : 0;
          return [
            <TSpan key={`${j}a`} dx={gap}>{retro ? p.slice(0, -3) : p}</TSpan>,
            retro ? <TSpan key={`${j}b`} fill={RED}>(R)</TSpan> : null,
          ].filter(Boolean) as React.ReactElement[];
        })}
      </SvgText>
    );
  })}</>;
}

/** The double frame every chart sits in. */
function Frame({ s }: { s: number }) {
  return (
    <>
      <Rect x={1} y={1} width={s - 2} height={s - 2} fill={PAPER} stroke={FRAME} strokeWidth={1.5} />
      <Rect x={4} y={4} width={s - 8} height={s - 8} fill="none" stroke={LINE} strokeWidth={0.8} />
    </>
  );
}

// North Indian chart: houses are fixed, signs move. Centre of each house and the spot for its sign number, as a share of the side.
const NORTH_HOUSES: { c: [number, number]; n: [number, number]; tri: boolean }[] = [
  { c: [0.5, 0.25], n: [0.5, 0.43], tri: false }, { c: [0.25, 0.085], n: [0.25, 0.2], tri: true },
  { c: [0.085, 0.25], n: [0.2, 0.25], tri: true }, { c: [0.25, 0.5], n: [0.43, 0.5], tri: false },
  { c: [0.085, 0.75], n: [0.2, 0.75], tri: true }, { c: [0.25, 0.915], n: [0.25, 0.8], tri: true },
  { c: [0.5, 0.75], n: [0.5, 0.57], tri: false }, { c: [0.75, 0.915], n: [0.75, 0.8], tri: true },
  { c: [0.915, 0.75], n: [0.8, 0.75], tri: true }, { c: [0.75, 0.5], n: [0.57, 0.5], tri: false },
  { c: [0.915, 0.25], n: [0.8, 0.25], tri: true }, { c: [0.75, 0.085], n: [0.75, 0.2], tri: true },
];

function North({ chart, size }: { chart: DivisionalChart; size: number }) {
  const s = size;
  const fs = Math.max(9, s / 28);
  const m = 4; // lines start inside the inner frame
  return (
    <Svg width={s} height={s}>
      <Frame s={s} />
      <Line x1={m} y1={m} x2={s - m} y2={s - m} stroke={LINE} strokeWidth={1} />
      <Line x1={s - m} y1={m} x2={m} y2={s - m} stroke={LINE} strokeWidth={1} />
      <Polygon points={`${s / 2},${m} ${s - m},${s / 2} ${s / 2},${s - m} ${m},${s / 2}`} fill="none" stroke={LINE} strokeWidth={1} />
      {NORTH_HOUSES.map((h, i) => {
        const sign = (chart.ascendant + i) % 12;
        const cell = chart.cells[sign];
        return (
          <G key={i}>
            <SvgText x={h.n[0] * s} y={h.n[1] * s + fs * 0.35} fontSize={fs * 0.85} fontFamily={SANS} fill={C.faint} textAnchor="middle">{sign + 1}</SvgText>
            {i === 0 && <SvgText x={0.5 * s} y={0.11 * s} fontSize={fs * 0.9} fontFamily={SANS} fontWeight="700" fill={RED} textAnchor="middle">Asc</SvgText>}
            {/* Small charts have narrow side houses: one planet per line there so labels stay inside. */}
            <Stack x={h.c[0] * s} y={(i === 0 ? 0.28 : h.c[1]) * s} rows={lines(cell.planets, h.tri ? (s < 260 ? 1 : 2) : 3)} size={fs} />
          </G>
        );
      })}
    </Svg>
  );
}

// South Indian chart: signs are fixed in a 4×4 ring starting with Pisces in the top-left corner.
const SOUTH_SLOTS: [number, number][] = [
  [1, 0], [2, 0], [3, 0], [3, 1], [3, 2], [3, 3], [2, 3], [1, 3], [0, 3], [0, 2], [0, 1], [0, 0],
]; // [col, row] for Mesha..Meena

function South({ chart, size, title }: { chart: DivisionalChart; size: number; title: string }) {
  const s = size;
  const m = 4;
  const q = (s - 2 * m) / 4;
  const fs = Math.max(9, s / 28);
  return (
    <Svg width={s} height={s}>
      <Frame s={s} />
      {[1, 2, 3].map((k) => (
        <G key={k}>
          <Line x1={m + k * q} y1={m} x2={m + k * q} y2={k === 2 ? m + q : s - m} stroke={LINE} strokeWidth={1} />
          {k === 2 && <Line x1={m + k * q} y1={m + 3 * q} x2={m + k * q} y2={s - m} stroke={LINE} strokeWidth={1} />}
          <Line x1={m} y1={m + k * q} x2={k === 2 ? m + q : s - m} y2={m + k * q} stroke={LINE} strokeWidth={1} />
          {k === 2 && <Line x1={m + 3 * q} y1={m + k * q} x2={s - m} y2={m + k * q} stroke={LINE} strokeWidth={1} />}
        </G>
      ))}
      <Rect x={m + q} y={m + q} width={2 * q} height={2 * q} fill={C.bg} stroke={LINE} strokeWidth={1} />
      <SvgText x={s / 2} y={s / 2 + fs * 0.35} fontSize={fs * 1.1} fontFamily={SANS} fontWeight="600" fill={C.muted} textAnchor="middle">{title}</SvgText>
      {SOUTH_SLOTS.map(([col, row], sign) => {
        const cell = chart.cells[sign];
        const x = m + col * q;
        const y = m + row * q;
        const asc = sign === chart.ascendant;
        return (
          <G key={sign}>
            {asc && <Line x1={x} y1={y + q * 0.28} x2={x + q * 0.28} y2={y} stroke={RED} strokeWidth={1.5} />}
            <SvgText x={x + q - 4} y={y + fs} fontSize={fs * 0.8} fontFamily={SANS} fill={C.faint} textAnchor="end">{SIGN_SHORT[sign]}</SvgText>
            {asc && <SvgText x={x + q / 2} y={y + q - 6} fontSize={fs * 0.9} fontFamily={SANS} fontWeight="700" fill={RED} textAnchor="middle">Asc</SvgText>}
            <Stack x={x + q / 2} y={y + q / 2 + 2} rows={lines(cell.planets, 2)} size={fs} />
          </G>
        );
      })}
    </Svg>
  );
}

/**
 * Western wheel: tropical zodiac, Ascendant on the left (9 o'clock), signs running anticlockwise.
 * A point at longitude L sits at angle 180° + (L − Asc) measured anticlockwise from the right.
 */
function Wheel({ points, asc, size }: { points: WheelPoint[]; asc: number; size: number }) {
  const s = size;
  const c = s / 2;
  const R = c - 6;          // outer edge
  const rSign = R - s * 0.085; // inner edge of the sign ring
  const fs = Math.max(9, s / 28);
  const at = (lon: number, r: number): [number, number] => {
    const a = ((180 + (lon - asc)) * Math.PI) / 180;
    return [c + r * Math.cos(a), c - r * Math.sin(a)];
  };
  // Spread planets that sit close together onto inner rings so labels do not overlap.
  const sorted = [...points].sort((a, b) => a.tropical - b.tropical);
  const rings: number[] = [];
  sorted.forEach((p, i) => {
    let ring = 0;
    for (let j = i - 1; j >= 0 && j >= i - 3; j--) {
      const gap = Math.abs(((p.tropical - sorted[j].tropical + 540) % 360) - 180);
      if (gap < 9) ring = Math.max(ring, rings[j] + 1);
    }
    rings.push(ring);
  });
  const placed = sorted.map((p, i) => ({ ...p, ring: rings[i] }));
  return (
    <Svg width={s} height={s}>
      <Rect x={1} y={1} width={s - 2} height={s - 2} rx={14} fill={PAPER} stroke={LINE} strokeWidth={1} />
      <Circle cx={c} cy={c} r={R} fill={C.white} stroke={FRAME} strokeWidth={1.5} />
      <Circle cx={c} cy={c} r={rSign} fill={PAPER} stroke={LINE} strokeWidth={1} />
      <Circle cx={c} cy={c} r={rSign * 0.32} fill={C.white} stroke={LINE} strokeWidth={0.8} />
      {Array.from({ length: 12 }, (_, k) => {
        const [x1, y1] = at(k * 30, rSign);
        const [x2, y2] = at(k * 30, R);
        const [gx, gy] = at(k * 30 + 15, (R + rSign) / 2);
        return (
          <G key={k}>
            <Line x1={x1} y1={y1} x2={x2} y2={y2} stroke={LINE} strokeWidth={1} />
            <SvgText x={gx} y={gy + fs * 0.4} fontSize={fs * 1.1} fill={C.gold} textAnchor="middle">{GLYPH[k]}</SvgText>
          </G>
        );
      })}
      {/* Horizon: Ascendant on the left, Descendant on the right. */}
      {(() => {
        const [ax, ay] = at(asc, R);
        const [dx, dy] = at(asc + 180, R);
        return (
          <>
            <Line x1={ax} y1={ay} x2={dx} y2={dy} stroke={RED} strokeWidth={1} strokeDasharray="4 3" />
            <SvgText x={ax + 8} y={ay - 6} fontSize={fs * 0.85} fontFamily={SANS} fontWeight="700" fill={RED}>Asc</SvgText>
          </>
        );
      })()}
      {placed.map((p) => {
        const [tx, ty] = at(p.tropical, rSign - 6);
        const [lx, ly] = at(p.tropical, rSign * (0.78 - p.ring * 0.15));
        return (
          <G key={p.abbr}>
            <Line x1={tx} y1={ty} x2={lx} y2={ly} stroke={LINE} strokeWidth={0.6} />
            <Circle cx={tx} cy={ty} r={2} fill={C.royal} />
            <SvgText x={lx} y={ly + fs * 0.35} fontSize={fs} fontFamily={SANS} fontWeight="600" fill={C.ink} textAnchor="middle">
              {p.abbr}{p.retro && p.abbr !== 'Ra' && p.abbr !== 'Ke' ? <TSpan fill={RED}>R</TSpan> : ''}
            </SvgText>
          </G>
        );
      })}
    </Svg>
  );
}

/** A D-1 or D-9 chart (or the Western wheel) that sizes itself to the width it is given. */
export function KundliChart({ chart, style, title, wheel }: {
  chart: DivisionalChart; style: ChartStyle; title: string; wheel?: { points: WheelPoint[]; asc: number };
}) {
  const [w, setW] = useState(0);
  const size = Math.min(w, 420);
  return (
    <View onLayout={(e) => setW(Math.floor(e.nativeEvent.layout.width))} style={{ width: '100%', alignItems: 'center' }}>
      {size > 0 && (style === 'wheel' && wheel ? <Wheel points={wheel.points} asc={wheel.asc} size={size} />
        : style === 'south' ? <South chart={chart} size={size} title={title} /> : <North chart={chart} size={size} />)}
    </View>
  );
}

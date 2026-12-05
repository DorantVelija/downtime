// Same palette as the web app in dark mode.
export const C = {
  bg: '#0c0c0d',
  card: '#171717',
  card2: '#262626',
  sunk: 'rgba(38,38,38,0.6)',
  line: 'rgba(255,255,255,0.08)',
  text: '#f5f5f5',
  muted: '#a3a3a3',
  faint: '#737373',
  green: '#22c55e',
  emerald: '#34d399',
  emeraldBg: 'rgba(6,78,59,0.35)',
  amber: '#fbbf24',
  amberBg: 'rgba(120,53,15,0.35)',
  red: '#f87171',
  redBg: 'rgba(127,29,29,0.35)',
  blue: '#60a5fa',
  blueBg: 'rgba(30,58,138,0.4)',
  indigo: '#818cf8',
  indigoBg: 'rgba(49,46,129,0.45)',
  orange: '#fb923c',
  white: '#ffffff',
};

export function levelColor(level: number): string {
  if (level >= 60) return '#22c55e';
  if (level >= 35) return '#f59e0b';
  return '#ef4444';
}

export function levelLabel(level: number): string {
  return level >= 60 ? 'Charged' : level >= 35 ? 'Running low' : 'Depleted';
}

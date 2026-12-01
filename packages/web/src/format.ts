export { formatRemaining } from '@www/site/time';

const PLAYER_COLORS = [
  '#e6553a',
  '#4da6ff',
  '#66cc66',
  '#e6c84d',
  '#b980ff',
  '#ff9e4d',
  '#4dd2c4',
  '#ff80b3',
  '#a3e64d',
  '#7f8cff',
  '#d9a066',
  '#66e0ff',
];

export const playerColor = (slot: number): string => PLAYER_COLORS[slot % PLAYER_COLORS.length];

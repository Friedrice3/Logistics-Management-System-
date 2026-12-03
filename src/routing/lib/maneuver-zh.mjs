import { formatDistance } from './format.mjs';

const TURN_PHRASE = {
  left: '左轉',
  right: '右轉',
  'slight left': '靠左前行',
  'slight right': '靠右前行',
  'sharp left': '急左轉',
  'sharp right': '急右轉',
  uturn: '掉頭',
  straight: '直行',
  '': '繼續行駛',
  undefined: '繼續行駛',
};

const turnPhrase = (modifier) => TURN_PHRASE[modifier ?? ''] ?? '繼續行駛';

function roadLabel(name) {
  const text = String(name ?? '').trim();
  if (!text) return null;
  return text.length > 42 ? `${text.slice(0, 42)}…` : text;
}

/** 將 OSRM 的 maneuver 轉成中文導航指示。 */
export function stepToChinese(step) {
  const maneuver = step?.maneuver ?? {};
  const road = roadLabel(step?.name);
  const type = maneuver.type;

  switch (type) {
    case 'depart':
      return road ? `由 ${road} 出發` : '由起點出發';
    case 'arrive':
      return '到達目的地';
    case 'turn':
    case 'end of road':
      return road ? `${turnPhrase(maneuver.modifier)}入 ${road}` : turnPhrase(maneuver.modifier);
    case 'new name':
    case 'continue':
      return road ? `繼續沿 ${road} 前行` : '繼續前行';
    case 'merge':
      return road ? `匯入 ${road}` : '匯入車流';
    case 'on ramp':
      return road ? `經匝道駛上 ${road}` : '經匝道駛上快速道路';
    case 'off ramp':
      return road ? `駛離主路，往 ${road}` : '駛離主路';
    case 'fork':
      return `${maneuver.modifier?.includes('left') ? '靠左' : '靠右'}行（分岔路口）${road ? `，往 ${road}` : ''}`;
    case 'roundabout':
    case 'rotary':
      return `進入迴旋處，第 ${maneuver.exit ?? 1} 個出口駛出${road ? `，往 ${road}` : ''}`;
    case 'exit roundabout':
    case 'exit rotary':
      return road ? `駛出迴旋處，往 ${road}` : '駛出迴旋處';
    case 'roundabout turn':
      return `迴旋處${turnPhrase(maneuver.modifier)}${road ? `，往 ${road}` : ''}`;
    case 'notification':
      return road ? `注意路況：${road}` : '注意路況';
    default:
      return road ? `沿 ${road} 前行` : '繼續前行';
  }
}

/** 把 OSRM 的 leg.steps 轉為精簡的中文指示清單。 */
export function stepsToChinese(steps = []) {
  return steps
    .filter((step) => step?.maneuver?.type !== 'notification')
    .map((step, index) => ({
      index,
      instruction: stepToChinese(step),
      distanceM: step.distance ?? null,
      distanceText: formatDistance(step.distance),
      durationS: step.duration ?? null,
      road: roadLabel(step.name),
      maneuver: step.maneuver?.type ?? null,
      modifier: step.maneuver?.modifier ?? null,
      location: step.maneuver?.location
        ? { lat: step.maneuver.location[1], lng: step.maneuver.location[0] }
        : null,
    }));
}

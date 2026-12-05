/* 数据：10 支战队（简化队徽 = 配色 + 形状 + 缩写，可上传官方图替换） */
export const TEAMS = [
  { id:'mouz',    name:'MOUZ',          abbr:'MOUZ',    bg:'#C8102E', fg:'#FFFFFF', accent:'#123F8F', shape:'shield' },
  { id:'furia',   name:'FURIA Esports', abbr:'FURIA',   bg:'#151515', fg:'#FFFFFF', accent:'#8DC63F', shape:'hex'    },
  { id:'vitality',name:'Team Vitality', abbr:'VITALITY',bg:'#FFD400', fg:'#151515', accent:'#151515', shape:'circle' },
  { id:'spirit',  name:'Team Spirit',   abbr:'SPIRIT',  bg:'#1E3FAE', fg:'#FFD800', accent:'#FFD800', shape:'shield' },
  { id:'bb',      name:'BetBoom Team',  abbr:'BB',      bg:'#1240CE', fg:'#FFFFFF', accent:'#FFB800', shape:'circle' },
  { id:'falcons', name:'Team Falcons',  abbr:'FALCONS', bg:'#00843D', fg:'#FFFFFF', accent:'#FFD100', shape:'hex'    },
  { id:'navi',    name:'Natus Vincere', abbr:'NAVI',    bg:'#FFE500', fg:'#141414', accent:'#141414', shape:'shield' },
  { id:'mongolz', name:'The MongolZ',   abbr:'MONGOLZ', bg:'#1D2E6E', fg:'#FFFFFF', accent:'#E4322B', shape:'hex'    },
  { id:'g2',      name:'G2 Esports',    abbr:'G2',      bg:'#E4032E', fg:'#FFFFFF', accent:'#141414', shape:'shield' },
  { id:'tyloo',   name:'TYLOO',         abbr:'TYLOO',   bg:'#EA4A24', fg:'#FFFFFF', accent:'#5E1604', shape:'circle' },
];
export const teamById = id => TEAMS.find(t => t.id === id);

/* 成衣配色 */
export const GARMENT_COLORS = [
  ['#181A20', '黑'], ['#2B2F36', '炭灰'], ['#E9E7E0', '米白'], ['#8A8F98', '浅灰'],
  ['#1E2A44', '藏青'], ['#4A1420', '酒红'], ['#14342A', '墨绿'], ['#3B2A18', '咖'],
];

function fitFont(g, text, maxW, start) {
  let s = start;
  while (s > 18) {
    g.font = `900 ${s}px "Arial Black", Impact, sans-serif`;
    if (g.measureText(text).width <= maxW) break;
    s -= 3;
  }
  return s;
}

/* 简化队徽生成（缓存） */
const badgeCache = {};
export function badgeCanvas(team) {
  if (badgeCache[team.id]) return badgeCache[team.id];
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d');
  g.beginPath();
  if (team.shape === 'circle') {
    g.arc(128, 128, 116, 0, Math.PI * 2);
  } else if (team.shape === 'hex') {
    for (let i = 0; i < 6; i++) {
      const a = Math.PI / 6 + i * Math.PI / 3;
      const x = 128 + 118 * Math.cos(a), y = 128 + 118 * Math.sin(a);
      i ? g.lineTo(x, y) : g.moveTo(x, y);
    }
    g.closePath();
  } else { // shield
    g.moveTo(22, 30);
    g.quadraticCurveTo(128, 2, 234, 30);
    g.lineTo(226, 132);
    g.quadraticCurveTo(212, 202, 128, 244);
    g.quadraticCurveTo(44, 202, 30, 132);
    g.closePath();
  }
  g.fillStyle = team.bg; g.fill();
  g.lineWidth = 10; g.strokeStyle = team.accent; g.stroke();
  g.save(); g.clip();
  g.globalAlpha = .3; g.fillStyle = team.accent;
  g.fillRect(0, 188, 256, 68);
  g.restore();
  const fs = fitFont(g, team.abbr, 170, team.abbr.length <= 3 ? 92 : 62);
  g.font = `900 ${fs}px "Arial Black", Impact, sans-serif`;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillStyle = team.fg;
  g.fillText(team.abbr, 128, 116);
  badgeCache[team.id] = c;
  return c;
}

/* 简化队徽的 PNG（界面缩略图用，缓存） */
const badgeUrlCache = {};
export function badgeDataUrl(team) {
  return badgeUrlCache[team.id] || (badgeUrlCache[team.id] = badgeCanvas(team).toDataURL());
}

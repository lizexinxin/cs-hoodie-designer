/*
 * 战队数据：public/images/logo_team/ 里的每张图是一支战队，文件名（去掉扩展名）就是队名，也是 id。
 * 静态托管没有目录列表，清单 images/logo_team/manifest.json 由 vite.config.js 里的插件在 dev/build 时生成，
 * 页面打开时读一次（loadTeams）：往目录里放一张图、刷新页面，队徽库里就多一支战队。
 */
import { assetUrl } from './assets.js';

let teams = [];   // loadTeams() 读到清单后才有：[{ id, name, file }]，顺序同清单（按文件名排序）

export const getTeams = () => teams;
export const teamById = id => teams.find(t => t.id === id);

/* 队徽原图（public/images/logo_team/ 里的文件）的 URL */
export const logoUrl = team => assetUrl('images', 'logo_team', team.file);

/** 读队徽库清单，读完 resolve 清单（读不到时是空数组，不 reject） */
export async function loadTeams() {
  try {
    const res = await fetch(assetUrl('images', 'logo_team', 'manifest.json'), { cache: 'no-store' });
    const files = res.ok ? await res.json() : [];
    if (Array.isArray(files)) {
      teams = files
        .filter(f => /\.(png|webp|jpe?g)$/i.test(f))
        .map(f => {
          const id = f.replace(/\.[^.]+$/, '');
          return { id, name: id, file: f };
        });
    }
  } catch (e) {
    // 清单读不到：队徽库当是空的，界面上会提示往目录里放图
  }
  return teams;
}

/* 最早这 10 支战队的 id 是小写缩写（mouz、navi……），读旧存档时换成现在的文件名 */
const LEGACY_IDS = {
  mouz: 'MOUZ', furia: 'FURIA', vitality: 'Vitality', spirit: 'Spirit', bb: 'BB',
  falcons: 'Falcons', navi: 'Natus Vincere', mongolz: 'TheMongolz', g2: 'G2', tyloo: 'TYLOO',
};
export const currentTeamId = id => LEGACY_IDS[id] || id;

/* 一键排版预设排的是这 10 支战队（版式是按 10 个徽章调的）；目录里没有的跳过 */
const PRESET_ROSTER = ['MOUZ', 'FURIA', 'Vitality', 'Spirit', 'BB', 'Falcons', 'Natus Vincere', 'TheMongolz', 'G2', 'TYLOO'];
export const presetTeams = () => PRESET_ROSTER.map(teamById).filter(Boolean);

/* 成衣配色 */
export const GARMENT_COLORS = [
  ['#181A20', '黑'], ['#2B2F36', '炭灰'], ['#E9E7E0', '米白'], ['#8A8F98', '浅灰'],
  ['#1E2A44', '藏青'], ['#4A1420', '酒红'], ['#14342A', '墨绿'], ['#3B2A18', '咖'],
];

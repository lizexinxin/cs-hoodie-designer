import { useApp } from '../state/store.js';

/* 队徽行的两个放置入口：放队徽图 / 放队名（队名就是图片的文件名，放上去是一段可编辑的文字） */
const ACTIONS = [['logo', '放图标'], ['teamName', '放队名']];

export default function TeamList() {
  const teams = useApp(s => s.teams);
  const loadState = useApp(s => s.loadState);
  const placing = useApp(s => s.placing);
  const setPlacing = useApp(s => s.setPlacing);
  const clearAll = useApp(s => s.clearAll);

  // 清单是个固定高度的窗口：一屏最多 10 行，多了在里面滚动（高度写在 styles.css 的 #teamList）
  return (
    <>
      <div id="teamList">
        {!teams.length && loadState !== 'loading' && (
          <div className="tips">队徽库里还没有战队：把 logo 图放进 public/images/logo_team/ 后刷新页面。</div>
        )}
        {teams.map(t => (
          <div className="team-row" key={t.id}>
            <img alt="" src={t.thumb} />
            <div className="tname" title={t.name}>{t.name}</div>
            {ACTIONS.map(([kind, label]) => {
              const active = placing?.kind === kind && placing.id === t.id;
              return (
                <button key={kind} className={'btn' + (active ? ' primary' : '')} data-act="place" data-kind={kind} data-team={t.id}
                  onClick={() => setPlacing({ kind, id: t.id })}>
                  {active ? '放置中' : label}
                </button>
              );
            })}
          </div>
        ))}
      </div>
      <div className="btnrow">
        <button className="btn" id="btnClearZones"
          onClick={() => { if (window.confirm('清空所有印花（徽章、图片和文字）？')) clearAll(); }}>
          清空全部图案
        </button>
      </div>
    </>
  );
}

import { useRef } from 'react';
import { TEAMS, badgeDataUrl } from '../core/teams.js';
import { useApp } from '../state/store.js';

export default function TeamList() {
  const uploads = useApp(s => s.uploads);
  const placingTeam = useApp(s => s.placingTeam);
  const setPlacing = useApp(s => s.setPlacing);
  const uploadImage = useApp(s => s.uploadImage);
  const clearAll = useApp(s => s.clearAll);

  // 「传图」共用一个隐藏的文件选择框，记下这次是给哪个战队传
  const fileRef = useRef(null);
  const uploadTarget = useRef(null);

  const pickFile = teamId => {
    uploadTarget.current = teamId;
    fileRef.current.click();
  };
  const onFile = e => {
    const file = e.target.files[0];
    if (file && uploadTarget.current) uploadImage(uploadTarget.current, file);
    e.target.value = '';   // 同一个文件再选一次也要触发 change
  };

  return (
    <>
      <div id="teamList">
        {TEAMS.map(t => {
          const placing = placingTeam === t.id;
          return (
            <div className="team-row" key={t.id}>
              <img alt="" src={(uploads[t.id] && uploads[t.id].data) || badgeDataUrl(t)} />
              <div className="tname">{t.name}<small>{t.id}</small></div>
              <button className={'btn' + (placing ? ' primary' : '')} data-act="place" data-team={t.id}
                onClick={() => setPlacing(placing ? null : t.id)}>
                {placing ? '点击卫衣…' : '放置'}
              </button>
              <button className="btn" title="上传该战队的官方 logo PNG（透明底最佳）" onClick={() => pickFile(t.id)}>
                传图
              </button>
            </div>
          );
        })}
      </div>
      <div className="btnrow">
        <button className="btn" id="btnClearZones"
          onClick={() => { if (window.confirm('清空所有印花（徽章和文字）？')) clearAll(); }}>
          清空全部图案
        </button>
      </div>
      <input ref={fileRef} type="file" accept="image/*" hidden onChange={onFile} />
    </>
  );
}

import { useShallow } from 'zustand/react/shallow';
import { useApp } from '../state/store.js';
import { ZONE_LABELS } from '../core/design.js';
import { teamById } from '../core/teams.js';
import { contrastFor } from '../engine/color.js';

export default function SelectionPanel() {
  // 元素属性是引擎原地修改的，这里按"面板要显示的值"订阅：哪个值变了才重渲染
  const sel = useApp(useShallow(s => {
    if (!s.selected) return null;
    const { zone, item } = s.selected;
    return {
      zone, item, type: item.type,
      scale: Math.round(item.scale * 100),
      rot: Math.round(item.rot),
      text: item.text, color: item.color, stroke: !!item.stroke, flip: !!item.flip,
      imageName: s.images[item.imgId]?.name,   // 选中的是自定义图片时它的名字
    };
  }));
  const garmentColor = useApp(s => s.color);
  const update = useApp(s => s.updateSelected);
  const reorder = useApp(s => s.reorder);
  const deleteSelected = useApp(s => s.deleteSelected);

  if (!sel) {
    return <div className="tips" id="selEmpty" style={{ marginTop: 6 }}>点击卫衣上的徽章/图片/文字即可选中，拖动可移动位置。</div>;
  }
  const zoneName = ZONE_LABELS[sel.zone];
  const isText = sel.type === 'text';
  const what = sel.type === 'logo' ? `徽章 · ${teamById(sel.item.teamId)?.name || sel.item.teamId}`
    : sel.type === 'image' ? `图片 · ${sel.imageName}`
    : '文字';

  return (
    <div id="selPanel">
      <div id="selType">{what} · {zoneName}</div>
      <div className="ctrl">
        <label>大小 <input type="range" id="selScale" min={30} max={300} value={sel.scale} onChange={e => update({ scale: e.target.value / 100 })} /></label>
        <label>旋转 <input type="range" id="selRot" min={-180} max={180} value={sel.rot} onChange={e => update({ rot: +e.target.value })} /></label>
      </div>
      {isText && (
        <div className="ctrl" id="textCtrls">
          <label>内容 <input type="text" id="selText" maxLength={40} value={sel.text} onChange={e => update({ text: e.target.value || ' ' })} /></label>
          <label>颜色 <input type="color" id="selColor" value={sel.color === 'auto' ? contrastFor(garmentColor) : sel.color} onChange={e => update({ color: e.target.value })} /></label>
          <label className="chk">
            <input type="checkbox" id="selStroke" checked={sel.stroke} onChange={e => update({ stroke: e.target.checked })} />
            自动描边（浅色衣服更清晰）
          </label>
        </div>
      )}
      {!isText && (
        <div className="ctrl" id="logoCtrls">
          <label className="chk">
            <input type="checkbox" id="selFlip" checked={sel.flip} onChange={e => update({ flip: e.target.checked })} />
            镜像翻转
          </label>
        </div>
      )}
      <div className="btnrow">
        <button className="btn" id="btnTop" onClick={() => reorder(Infinity)}>置顶</button>
        <button className="btn" id="btnUp" onClick={() => reorder(1)}>上移</button>
        <button className="btn" id="btnDown" onClick={() => reorder(-1)}>下移</button>
        <button className="btn danger" id="btnDel" onClick={deleteSelected}>删除</button>
      </div>
    </div>
  );
}

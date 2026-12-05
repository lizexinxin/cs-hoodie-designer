import { useEffect, useRef, useState } from 'react';
import { HoodieDesigner } from '../engine/designer.js';
import { teamById } from '../core/teams.js';
import { useApp } from '../state/store.js';

const VIEWS = [['front', '正面'], ['back', '背面'], ['left', '左袖'], ['right', '右袖']];

export default function Viewport() {
  const containerRef = useRef(null);
  const attach = useApp(s => s.attach);
  const detach = useApp(s => s.detach);

  useEffect(() => {
    const designer = new HoodieDesigner(containerRef.current);
    const unsubscribe = attach(designer);
    window.__dbg = designer.debug();   // 调试口（供自动化测试检查场景）
    designer.init();
    return () => {
      if (window.__dbg?.designer === designer) delete window.__dbg;
      unsubscribe();
      detach();
      designer.dispose();
    };
  }, [attach, detach]);

  const placingTeam = useApp(s => s.placingTeam);
  const placingName = placingTeam && teamById(placingTeam).name;

  // 画布由引擎创建并挂在这个节点上；下面的浮层才是 React 渲染的
  return (
    <div id="viewport" ref={containerRef} className={placingName ? 'placing' : undefined}>
      <div id="hint" className={placingName ? 'show' : undefined}>
        {placingName ? `在卫衣上点击放置 ${placingName}（Esc 取消）` : ''}
      </div>
      <ViewButtons />
      <LoadState />
      <Toast />
    </div>
  );
}

/* 模型加载中 / 没有可用模型时的提示，盖在视口正中；加载好就消失 */
function LoadState() {
  const loadState = useApp(s => s.loadState);
  const loadError = useApp(s => s.loadError);
  if (loadState === 'ready') return null;
  return <div id="loadState" className={loadState === 'error' ? 'error' : undefined}>{loadError || '模型加载中…'}</div>;
}

function ViewButtons() {
  const setView = useApp(s => s.setView);
  const autoRotate = useApp(s => s.autoRotate);
  const setAutoRotate = useApp(s => s.setAutoRotate);
  return (
    <div id="viewBtns">
      {VIEWS.map(([view, label]) => (
        <button key={view} data-view={view} onClick={() => setView(view)}>{label}</button>
      ))}
      <label>
        <input id="autoRot" type="checkbox" checked={autoRotate} onChange={e => setAutoRotate(e.target.checked)} />
        自动旋转
      </label>
    </div>
  );
}

function Toast() {
  const toast = useApp(s => s.toast);
  const [message, setMessage] = useState(null);
  useEffect(() => {
    if (!toast) return;
    setMessage(toast.message);
    const timer = setTimeout(() => setMessage(null), 2600);
    return () => clearTimeout(timer);
  }, [toast]);
  return <div id="toast" className={message ? 'show' : undefined}>{message}</div>;
}

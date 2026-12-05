import { create } from 'zustand';
import { DEFAULT_COLOR } from '../core/design.js';

/* 引擎状态里界面看得见的那一部分。design（各区元素）体量大、拖动时逐帧改，不进 React；
   需要时经 selected.item 直接读（见 SelectionPanel）。 */
const visibleState = d => ({
  loadState: d.loadState,
  loadError: d.loadError,
  color: d.design.color,
  selected: d.selected,
  placingTeam: d.placingTeam,
  autoRotate: d.autoRotate,
  uploads: d.uploads,
});

export const useApp = create((set, get) => ({
  designer: null,
  loadState: 'loading',   // 'loading' 模型加载中 | 'ready' 可以设计 | 'error' 没有可用模型
  loadError: null,        // loadState 为 'error' 时的原因
  color: DEFAULT_COLOR,
  selected: null,
  placingTeam: null,
  autoRotate: true,
  uploads: {},
  toast: null,        // { id, message }

  /* 视口挂载引擎后调用：登记引擎，订阅它的变更并投影成 React state。返回取消订阅函数 */
  attach(designer) {
    set({ designer, ...visibleState(designer) });
    let toastId = 0;
    return designer.subscribe(ev => {
      if (ev.type === 'toast') set({ toast: { id: ++toastId, message: ev.message } });
      else set(visibleState(designer));
    });
  },
  detach() {
    set({ designer: null, selected: null, placingTeam: null });
  },

  /* 以下动作都转给引擎；引擎还没挂载（或已卸载）时忽略 */
  setColor: hex => get().designer?.setColor(hex),
  setPlacing: teamId => get().designer?.setPlacing(teamId),
  updateSelected: patch => get().designer?.updateSelected(patch),
  reorder: delta => get().designer?.reorder(delta),
  deleteSelected: () => get().designer?.deleteSelected(),
  addText: text => get().designer?.addText(text),
  applyPreset: key => get().designer?.applyPreset(key),
  clearAll: () => get().designer?.clearAll(),
  setView: name => get().designer?.setView(name),
  setAutoRotate: on => get().designer?.setAutoRotate(on),
  exportView: az => get().designer?.exportView(az),
  uploadImage: (teamId, file) => get().designer?.uploadImage(teamId, file),

  /* 纯界面提示，不经引擎 */
  showToast: message => set(s => ({ toast: { id: (s.toast?.id || 0) + 1, message } })),
}));

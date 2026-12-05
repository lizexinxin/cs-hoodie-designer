import { create } from 'zustand';
import { DEFAULT_COLOR } from '../core/design.js';

/* 引擎状态里界面看得见的那一部分。design（各区元素）体量大、拖动时逐帧改，不进 React；
   需要时经 selected.item 直接读（见 SelectionPanel）。 */
const visibleState = d => ({
  loadState: d.loadState,
  loadError: d.loadError,
  color: d.design.color,
  teams: d.teams,
  selected: d.selected,
  placing: d.placing,
  autoRotate: d.autoRotate,
  images: d.images,
});

export const useApp = create((set, get) => ({
  designer: null,
  loadState: 'loading',   // 'loading' 模型加载中 | 'ready' 可以设计 | 'error' 没有可用模型
  loadError: null,        // loadState 为 'error' 时的原因
  color: DEFAULT_COLOR,
  teams: [],              // 队徽库：[{ id, name, file, thumb }]
  selected: null,
  placing: null,          // 放置模式：{ kind: 'logo' | 'teamName' | 'image', id }
  autoRotate: true,
  images: {},             // 自定义图片库：图片 id → { name, data, img, thumb }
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
    set({ designer: null, selected: null, placing: null });
  },

  /* 以下动作都转给引擎；引擎还没挂载（或已卸载）时忽略 */
  setColor: hex => get().designer?.setColor(hex),
  setPlacing: what => get().designer?.setPlacing(what),
  updateSelected: patch => get().designer?.updateSelected(patch),
  reorder: delta => get().designer?.reorder(delta),
  deleteSelected: () => get().designer?.deleteSelected(),
  addText: text => get().designer?.addText(text),
  applyPreset: key => get().designer?.applyPreset(key),
  clearAll: () => get().designer?.clearAll(),
  setView: name => get().designer?.setView(name),
  setAutoRotate: on => get().designer?.setAutoRotate(on),
  exportView: az => get().designer?.exportView(az),
  addImages: files => Promise.all([...files].map(f => get().designer?.addImage(f))),
  removeImage: id => get().designer?.removeImage(id),

  /* 纯界面提示，不经引擎 */
  showToast: message => set(s => ({ toast: { id: (s.toast?.id || 0) + 1, message } })),
}));

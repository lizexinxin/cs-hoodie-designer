import { EXPORT_VIEWS } from '../engine/designer.js';
import { useApp } from '../state/store.js';

const EXPORTS = [
  ['front', '导出正面 PNG', 'btnExpF', true],
  ['back', '导出背面 PNG', 'btnExpB', true],
  ['left', '导出左侧', 'btnExpL', false],
  ['right', '导出右侧', 'btnExpR', false],
];

export default function ExportButtons() {
  const exportView = useApp(s => s.exportView);
  return (
    <div className="btnrow">
      {EXPORTS.map(([view, label, id, primary]) => (
        <button key={view} id={id} className={'btn' + (primary ? ' primary' : '')} onClick={() => exportView(EXPORT_VIEWS[view])}>
          {label}
        </button>
      ))}
    </div>
  );
}

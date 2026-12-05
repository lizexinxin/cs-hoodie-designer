import { PRESET_LIST } from '../core/presets.js';
import { useApp } from '../state/store.js';

export default function Presets() {
  const applyPreset = useApp(s => s.applyPreset);
  return (
    <div className="preset-grid">
      {PRESET_LIST.map(p => (
        <button key={p.key} className="btn" data-preset={p.key} onClick={() => applyPreset(p.key)}>
          <b>{p.key} · {p.name}</b>
          <small>{p.desc}</small>
        </button>
      ))}
    </div>
  );
}

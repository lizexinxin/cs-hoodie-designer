import { GARMENT_COLORS } from '../core/teams.js';
import { useApp } from '../state/store.js';

export default function Swatches() {
  const color = useApp(s => s.color);
  const setColor = useApp(s => s.setColor);
  return (
    <div className="swatches" id="swatches">
      {GARMENT_COLORS.map(([hex, name]) => (
        <div
          key={hex}
          className={'swatch' + (hex === color ? ' active' : '')}
          style={{ background: hex }}
          title={name}
          onClick={() => setColor(hex)}
        />
      ))}
      <input type="color" value={color} title="自定义颜色" onChange={e => setColor(e.target.value)} />
    </div>
  );
}

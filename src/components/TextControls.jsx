import { useState } from 'react';
import { useApp } from '../state/store.js';

const DEFAULT_TEXT = 'CS2 ALL-STARS';

export default function TextControls() {
  const [text, setText] = useState(DEFAULT_TEXT);
  const addText = useApp(s => s.addText);
  const showToast = useApp(s => s.showToast);

  // zoneKey 为空表示"加到选中处"，没有选中元素时提示一下
  const submit = zoneKey => {
    if (!zoneKey) {
      showToast('先选中一个位置：点击卫衣上任意徽章，或直接用「加到正面/背面」');
      return;
    }
    addText(text.trim() || 'CS2', zoneKey);
  };

  return (
    <>
      <div className="ctrl">
        <label>内容 <input type="text" id="customText" value={text} maxLength={30} onChange={e => setText(e.target.value)} /></label>
      </div>
      <div className="btnrow">
        <button className="btn" id="btnTextFront" onClick={() => submit('front')}>加到正面</button>
        <button className="btn" id="btnTextBack" onClick={() => submit('back')}>加到背面</button>
        <button className="btn" id="btnTextSel" onClick={() => submit(useApp.getState().selected?.zone ?? null)}>加到选中处</button>
      </div>
    </>
  );
}

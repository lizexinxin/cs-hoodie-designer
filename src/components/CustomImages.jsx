import { useRef } from 'react';
import { useApp } from '../state/store.js';

/* 自定义图片库：把自己的图片像队徽一样放到卫衣上。图片跟着设计存档存在浏览器本地 */
export default function CustomImages() {
  const images = useApp(s => s.images);
  const placing = useApp(s => s.placing);
  const addImages = useApp(s => s.addImages);
  const setPlacing = useApp(s => s.setPlacing);
  const removeImage = useApp(s => s.removeImage);
  const fileRef = useRef(null);

  // 删图会连带删掉卫衣上用到它的元素：有用到处时先确认
  const del = id => {
    const used = useApp.getState().designer?.imageUsage(id) || 0;
    if (!used || window.confirm(`卫衣上有 ${used} 处用到了这张图，会一起删除。确定删除？`)) removeImage(id);
  };

  const cards = Object.entries(images);
  return (
    <>
      <div className="btnrow">
        <button className="btn" id="btnAddImage" onClick={() => fileRef.current.click()}>添加图片</button>
      </div>
      <div className="tips">也可以把图片直接拖进右边的窗口：加进图片库，并放在松手的位置。</div>
      {cards.length > 0 && (
        <div id="imageGrid">
          {cards.map(([id, it]) => {
            const active = placing?.kind === 'image' && placing.id === id;
            return (
              <div className="img-card" key={id}>
                <img alt="" src={it.thumb} />
                <div className="iname" title={it.name}>{it.name}</div>
                <div className="btnrow">
                  <button className={'btn' + (active ? ' primary' : '')} data-act="place" data-kind="image" data-image={id}
                    onClick={() => setPlacing({ kind: 'image', id })}>
                    {active ? '放置中' : '放置'}
                  </button>
                  <button className="btn danger" onClick={() => del(id)}>删除</button>
                </div>
              </div>
            );
          })}
        </div>
      )}
      <input ref={fileRef} type="file" accept="image/*" multiple hidden
        onChange={e => { addImages(e.target.files); e.target.value = ''; }} />
    </>
  );
}

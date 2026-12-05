import Swatches from './Swatches.jsx';
import TeamList from './TeamList.jsx';
import SelectionPanel from './SelectionPanel.jsx';
import TextControls from './TextControls.jsx';
import Presets from './Presets.jsx';
import ExportButtons from './ExportButtons.jsx';

export default function Panel() {
  return (
    <aside id="panel">
      <h1>CS2 战队卫衣设计器</h1>
      <div className="sub">3D 实时预览 · 拖拽排版 · 导出高清 PNG</div>

      <h3>① 卫衣颜色</h3>
      <Swatches />

      <h3>② 队徽库（点击放置到卫衣）</h3>
      <TeamList />

      <h3>③ 选中元素</h3>
      <SelectionPanel />

      <h3>④ 自定义文字</h3>
      <TextControls />

      <h3>⑤ 一键排版预设</h3>
      <Presets />

      <h3>⑥ 导出</h3>
      <ExportButtons />
      <div className="tips" style={{ marginTop: 6 }}>
        设计会自动保存在浏览器本地；拖一张 PNG 图片进窗口 = 替换当前选中徽章的图。
      </div>

      <h3>⑦ 操作说明</h3>
      <div className="tips">
        拖动空白处 = 旋转视角 · 滚轮/双指 = 缩放<br />
        点击队徽行的「放置」→ 再点卫衣上的位置<br />
        点击已放置的徽章 = 选中（可拖动/缩放/旋转）<br />
        Delete 键删除选中元素 · Esc 取消/取消选中
      </div>
      <div className="legal">⚠️ 各战队 logo 为其商标，本工具仅供个人定制自穿参考，请勿商用。</div>
    </aside>
  );
}

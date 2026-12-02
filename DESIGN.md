# FRAME 商品图创作工作台

## 1. Visual Theme & Atmosphere
摄影棚风格的深色创作工具。关键词：石墨、留白、精确、胶片、自然光、柠檬黄。桌面左侧窄导航，中央 Chat 流与一个输入框。附图作为商品素材，不是页面参考。用户授权自由设计，采用 L1 精致静态交互，CSS only。

## 2. Color Palette & Roles
```css
:root { --bg:#141615; --surface:#1d201e; --surface-alt:#252925; --surface-hover:#2e332e; --border:#353b35; --border-hover:#70786a; --text:#f3f5ec; --text-secondary:#b3bbaf; --text-tertiary:#939d90; --accent:#d5f875; --accent-hover:#e2ff9a; --accent-ink:#1c2411; --bg-rgb:20,22,21; --accent-rgb:213,248,117; --success:#b5dc88; --error:#ffad9f; --warning:#f3cf88; --black-rgb:0,0,0; --white-rgb:255,255,255; --photo-bg:#c7c8bb; --photo-ink:#30362e; --photo-alt:#929b7e; --photo-back:#313c34; --natural:#e4c094; --cool:#c0d3e4; --art-line:#b6bea3; --nav-bg:#191c19; --overlay:rgba(0,0,0,.85); }
```
强调色用于主动作和选中状态。摄影素材独立配色。所有界面颜色引用变量。

## 3. Typography Rules
```css
@import url('https://fonts.googleapis.com/css2?family=Noto+Sans+SC:wght@400;500;600;700&family=DM+Sans:wght@400;500;600;700&display=swap');
body {font-family:'Noto Sans SC','PingFang SC','Microsoft YaHei','DM Sans',sans-serif;line-height:1.7;letter-spacing:.02em}
```
页面标题 44px/600，助手标题 18px/600，正文 16px/400，控件 14px/500，次要元数据 12px；摄影卡片上的英文装饰文案可更小。移动标题 32px。英文品牌 DM Sans 28px/600。标题无渐变、投影，不使用脚本字体或仿手写字体。

## 4. Component Stylings
```css
button,a,input,textarea,select {transition:background .18s,color .18s,border-color .18s,transform .18s}
button {background:var(--surface);color:var(--text);border:1px solid var(--border);border-radius:10px;min-height:44px}
button:hover,a:hover {background:var(--surface-hover)}
button:active {transform:translateY(1px)}
:focus-visible {outline:2px solid var(--accent);outline-offset:4px}
button:disabled {opacity:.45;cursor:not-allowed}
.primary {background:var(--accent);color:var(--accent-ink);border-color:var(--accent)}
.primary:hover {background:var(--accent-hover)}
.card {background:var(--surface);border:1px solid var(--border);border-radius:16px}
.card:hover {border-color:var(--border-hover)}
nav button[aria-current],button[aria-pressed=true] {color:var(--accent);background:rgba(var(--accent-rgb),.08)}
a {color:inherit;text-decoration:none} a:hover {color:var(--accent)}
.badge {border-radius:6px;background:var(--surface-alt);color:var(--text-secondary);padding:3px 8px}
textarea {background:transparent;color:var(--text);border:0;resize:none}
textarea:disabled,select:disabled {opacity:.45}
```
上传附件缩略图和压缩信息位于输入框内；参数使用原生 select 与分段按钮；进度显示真实后端事件，不用虚构百分比。图片卡片有预览和下载动作。错误内联显示，重试需用户点击。

## 5. Layout Principles
桌面侧栏 230px，工作区 max-width 1080px，Chat 流 max-width 900px；padding 40px；间距 8/12/16/24/32/48。首页欢迎语与摄影示例画幅，聊天开始后折叠欢迎区。输入区在对话流后方，页面原生滚动，避免遮挡进度和生成图片。图片墙 2 列，单图保留完整画面。

## 6. Depth & Elevation
导航与页面平铺；输入框和浮层采用 `0 12px 40px rgba(var(--black-rgb),.16)`；预览遮罩采用 `rgba(var(--black-rgb),.85)`。摄影样品允许旋转 3 度与轻微投影，结果图保持水平。

## 7. Animation & Interaction
L1：首次欢迎区渐入；上传、消息、图片墙轻微入场。无外部动画依赖，无强制滚动。
```css
@keyframes appear {from {opacity:0;transform:translateY(10px)} to {opacity:1;transform:none}}
@keyframes spin {to {transform:rotate(360deg)}}
.enter {animation:appear .4s ease both}
.spinner {animation:spin 1.2s linear infinite}
@media(prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important;scroll-behavior:auto!important}}
```
鼠标 hover、键盘焦点、触屏操作均可用；生成时锁定提交、显示经过时间与真实步骤；刷新恢复本机记录和任务。

## 8. Do's and Don'ts
Do：突出商品；中文优先；保留真实状态；提供下载；显示压缩大小；键盘可达。
Don't：不增加第二个文字输入框；不显示伪造生成结果；不嵌入 Dify iframe；不在前端放密钥；不做假进度；不使用 emoji 图标；不裁掉成品图；不加无关营销模块。

## 9. Responsive Behavior
桌面 >1100px 完整侧栏；平板 701–1100px 侧栏缩窄；手机 ≤700px 隐藏侧栏，顶部保留新创作按钮，单列图片墙，参数区换行。所有触摸动作 ≥44px。预览用原生 dialog，可用 Escape 退出。
```css
@media(max-width:700px){.sidebar{display:none}.workspace{margin-left:0}.gallery{grid-template-columns:1fr}.main{padding:20px}.hero h1{font-size:32px}.controls{flex-wrap:wrap}}
```

# Suno Audio DL

Chrome Manifest V3 开源扩展：一键下载 Suno 原始音频（M4A-Opus / WebM / MP3）与匹配歌词（`.lrc` / `.txt`），无需后端服务器或本地转码工具，支持开发者模式加载即用。

## v1.2.0 新特性

- **原生风格双按钮嵌入**：移除右下角悬浮胶囊，改为在 Suno 原生界面两个位置直接融入下载按钮：
  1. **歌曲详情操作栏**（`...` 更多按钮右侧）：与原生操作按钮同尺寸（40px）的半透明圆角胶囊 `[↓] 下载`。
  2. **底部全局播放栏**（`Queue` 队列按钮左侧）：与播放栏图标同尺寸（32×32px）的 `[↓]` 图标按钮，支持在任何 Suno 页面直接下载当前正在播放的歌曲。
- **音频 + 歌词同步下载**：默认同时保存同主文件名歌词文件（登录态优先导出时间轴 `.lrc`，匿名态自动回退完整分段 `.txt`，纯音乐自动跳过），且歌词通过 `chrome.downloads` 下发，避免浏览器弹出「允许多个文件下载」拦截。
- **极简弹窗界面**：只保留封面预览、歌名/作者/时长、主下载按钮与「同时下载歌词」开关（偏好持久化）；粘贴链接与备用捕获折叠到「更多选项」。
- **三级自适应防升级**：Tier 1（Mango 1.0.0 WebCrypto 直解）-> Tier 2（同源 Service Worker 透传委托）-> Tier 3（`Blob` / `MSE` / `Audio` / `WebAudio` 4 路明文媒体水槽捕获）。

## 安装方式（Chrome 开发者模式）

1. 从 [Releases](../../releases) 下载最新压缩包并解压到本地常驻目录。
2. 打开 Chrome 地址栏进入 `chrome://extensions/`。
3. 打开右上角 **开发者模式（Developer mode）**。
4. 点击 **加载已解压的扩展程序（Load unpacked）**，选择包含 `manifest.json` 的文件夹。

## 使用方式

- **歌曲操作栏 / 底部播放栏**：直接在播放页 `...` 右侧点 **下载**，或在任意页面底部播放栏 `Queue` 左侧点下载图标即可保存音频与歌词。
- **工具栏弹窗**：点击扩展图标查看当前歌曲预览并一键下载；展开「更多选项」可粘贴任意歌曲链接或保存播放时捕获的备用音频流。

## 目录结构

```text
suno-audio-dl/
├── manifest.json         # MV3 配置（MAIN + ISOLATED 双世界注入）
├── background.js         # 无状态后台下载（音频 / UTF-8 歌词 / 角标）
├── lib/
│   └── mango-core.js     # 音频容器识别、Mango 1.0.0 WebCrypto 解密与 LRC/TXT 歌词生成
├── content/
│   ├── page-hook.js      # MAIN world：三级回退、fetch 观测与 4 路明文捕获钩子
│   └── bridge.js         # ISOLATED world：消息桥接与 Suno 原生双位置按钮注入
├── popup/
│   ├── popup.html        # 极简控制台 UI
│   ├── popup.css
│   └── popup.js
└── icons/                # 16 / 48 / 128 尺寸 PNG 图标
```

## License

MIT
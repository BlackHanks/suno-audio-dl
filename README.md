# Suno Audio DL

Chrome Manifest V3 开源扩展：一键下载 Suno 完整专辑单文件（`.m4a` 内嵌高清封面、歌名、歌手、年份、流派与歌词），无需后端服务器或本地转码工具，支持开发者模式加载即用。

## v1.3.0 新特性

- **单文件完整专辑打包（零依赖纯 JS MP4 Atom 封装）**：不再默认拆成音频 + `.txt` 两个文件；内置 `mp4-tagger.js` 在浏览器内直接将高清封面（`covr`）、歌名（`©nam`）、歌手（`©ART` / `aART`）、专辑（`©alb`）、年份（`©day`）、流派（`©gen`）与歌词（`©lyr`，登录态优先时间轴 LRC、匿名态完整分段歌词）写入 `.m4a` 容器并精确重算 `stco`/`co64` 偏移。
- **更加克制的原生圆形按钮**：
  1. **歌曲详情操作栏**（置于 `...` 更多按钮左侧）：与 `点赞 / 分享 / 更多` 完全等大的 `40×40` 圆形半透明图标按钮，悬停时显示轻量提示，不破坏原有排版节奏。
  2. **底部全局播放栏**（置于 `Queue` 队列按钮左侧）：`32×32` 圆形图标按钮，在任何 Suno 页面都可直接下载底部正在播放的歌曲。
- **可选独立歌词导出**：如需为外部播放器单独保留 `.lrc` / `.txt`，可在弹窗底部「更多选项」中开启「额外导出独立歌词文件」（默认关闭）。
- **三级自适应防升级**：Tier 1（Mango 1.0.0 WebCrypto 直解）-> Tier 2（同源 Service Worker 透传委托）-> Tier 3（`Blob` / `MSE` / `Audio` / `WebAudio` 4 路明文媒体水槽捕获）。

## 安装方式（Chrome 开发者模式）

1. 从 [Releases](../../releases) 下载最新压缩包并解压到本地常驻目录。
2. 打开 Chrome 地址栏进入 `chrome://extensions/`。
3. 打开右上角 **开发者模式（Developer mode）**。
4. 点击 **加载已解压的扩展程序（Load unpacked）**，选择包含 `manifest.json` 的文件夹。

## 使用方式

- **歌曲操作栏 / 底部播放栏**：直接点击详情页 `...` 左侧的圆形下载按钮，或任意页面底部播放栏 `Queue` 左侧的下载图标，即可获得包含封面、标签与歌词的单个 `.m4a` 文件。
- **工具栏弹窗**：点击扩展图标查看当前歌曲预览并一键下载；展开「更多选项」可粘贴任意歌曲链接、切换独立歌词导出或保存播放缓存流。

## 目录结构

```text
suno-audio-dl/
├── manifest.json         # MV3 配置（MAIN + ISOLATED 双世界注入）
├── background.js         # 无状态后台下载（音频 / UTF-8 歌词 / 角标）
├── lib/
│   ├── mp4-tagger.js     # 纯 JS MP4/M4A 元数据、高清封面与歌词 Atom 封装器
│   └── mango-core.js     # 容器识别、Mango 1.0.0 解密与完整专辑打包管线
├── content/
│   ├── page-hook.js      # MAIN world：三级回退、fetch 观测与 4 路明文捕获钩子
│   └── bridge.js         # ISOLATED world：消息桥接与 Suno 原生圆形双按钮注入
├── popup/
│   ├── popup.html        # 极简控制台 UI
│   ├── popup.css
│   └── popup.js
└── icons/                # 16 / 48 / 128 尺寸 PNG 图标
```

## License

MIT
# Suno Audio DL

Chrome Manifest V3 开源扩展：直接获取并本地解密 Suno 原始音频（M4A-Opus / WebM / MP3），无需后端服务器或本地转码工具，支持开发者模式加载即用。

## 为什么传统嗅探插件失效？

Suno 目前对公开歌曲启用了基于 Service Worker + WebCrypto 的前端自研加密（Mango / Eden）：
- 页面元信息中的 `audio_url` 返回诱饵地址 `/api/forbidden`；
- CloudFront 下发的 `.m4a` 文件虽然标注为 `audio/mp4`，但实际字节从第 0 字节起全部加密（没有 `ftyp` / `moov` 头）；
- 网页播放时由 `/sw.js` 在内存内向 `/api/mango/rights` 申请密钥并流式解密。

## 三级自适应抗升级架构（面对全新未知算法怎么办？）

本扩展采用三层自动回退流水线，尽可能在不改代码的情况下抗住站点算法演进：

1. **Tier 1：协议直解（已知算法 `Mango 1.0.0`）**
   - 请求 `GET /api/clip/<id>` 拿真实媒体列表；
   - 若命中 `encoding: "1.0.0"`，调用 `POST /api/mango/rights` 领回 `{ key, iv, glt }`，按 `SHA-256(jwt || glt)` 派生 AES-GCM 密钥解包 `key`/`iv`，再以 AES-CTR-128 本地还原原始音频；
   - 支持匿名（公开歌曲）与页面内存态 `Authorization`（个人私有歌曲）。

2. **Tier 2：Service Worker 透传委托（同一版本协议小改或新密码学实现）**
   - 当 Tier 1 检测到未识别的 `encoding` 或校验失败时，自动改向站点同源 Service Worker 路由（`/_sw-mango/passthrough` 等）发起直取；
   - 即使 Suno 把 `/sw.js` 内部换成了全新算法，只要它的 Service Worker 仍提供明文流，扩展即可直接委托站点自身完成解密并校验证件头。

3. **Tier 3：浏览器明文媒体水槽捕获（完全算法无关）**
   - 只要页面最终要在浏览器里发出声音，绝大多数 Web 音频架构在进入解码器前都会经过浏览器标准媒体 API。扩展在 `MAIN` world 预先无侵入挂载 4 个明文端点：
     - `URL.createObjectURL(Blob)`（拦截音频 Blob）
     - `MediaSource.addSourceBuffer` / `SourceBuffer.appendBuffer`（重组 MSE 分片流）
     - `HTMLMediaElement.play`（跟踪同源非 Blob 明文音频流）
     - `BaseAudioContext.decodeAudioData`（在缓冲区 detach 前克隆原始音频数组）
   - 遇到完全陌生的全链路新算法时，只需点击网页播放一次，Tier 3 捕获池即可直接导出浏览器送入解码器的明文音频。

> 边界说明：如果未来平台彻底切换到硬件级 **EME / Widevine DRM**（密文直接由浏览器 CDM 硬件路径解码，JS/MSE 层完全不可见明文帧），或官方对每个播放节点做了服务端有损降质/水印重编码，则 JS 层无法还原原始无损流。

## 安装方式（Chrome 开发者模式）

1. 从 [Releases](../../releases) 下载最新压缩包并解压到本地目录（或直接 `git clone` 本仓库）。
2. 打开 Chrome 地址栏进入 `chrome://extensions/`。
3. 打开右上角 **开发者模式（Developer mode）**。
4. 点击 **加载已解压的扩展程序（Load unpacked）**，选择项目根目录（包含 `manifest.json` 的文件夹）。

## 使用方式

- **方式一（页面悬浮按钮）**：打开任意 `https://suno.com/song/<uuid>` 页面，点击右下角 **下载原声** 浮窗按钮，自动完成 Tier 1 -> Tier 2 -> Tier 3 检测与保存。
- **方式二（扩展弹窗）**：点击浏览器工具栏扩展图标，在当前页或任意页面粘贴 Suno 歌曲链接/UUID 点击 **一键下载原声**；如触发未知加密，点一次网页播放后在 **Tier 3 通用明文捕获池** 中直接点 **保存**。

## 目录结构

```text
suno-audio-dl/
├── manifest.json         # MV3 配置（MAIN + ISOLATED 双世界注入）
├── background.js         # 无状态后台下载与角标更新
├── lib/
│   └── mango-core.js     # 音频容器识别、元数据解析与 Mango 1.0.0 WebCrypto 解密核心
├── content/
│   ├── page-hook.js      # MAIN world：Tier 1/2/3 自动回退、fetch 观测与 4 路明文捕获钩子
│   └── bridge.js         # ISOLATED world：消息桥接与 Shadow DOM 悬浮按钮
├── popup/
│   ├── popup.html        # 扩展控制台 UI
│   ├── popup.css
│   └── popup.js
└── icons/                # 16 / 48 / 128 尺寸 PNG 图标
```

## License

MIT

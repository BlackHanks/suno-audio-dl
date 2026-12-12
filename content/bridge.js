(function () {
  'use strict';

  const CHANNEL = 'SUNO_DL';
  const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
  const pending = new Map();
  let reqCounter = 0;

  let hostEl = null;
  let btnEl = null;
  let mainEl = null;
  let subEl = null;
  let busy = false;
  let lastUrl = location.href;
  let cachedIncludeLyrics = true;

  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    const msg = event.data;
    if (!msg || msg.channel !== CHANNEL || msg.direction !== 'from-page') return;

    if (msg.requestId && pending.has(msg.requestId)) {
      const resolver = pending.get(msg.requestId);
      pending.delete(msg.requestId);
      resolver(msg);
      return;
    }

    if (msg.event === 'STATE_CHANGED') {
      scheduleUiSync();
    }
  });

  if (chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName === 'local' && changes.includeLyrics) {
        cachedIncludeLyrics = changes.includeLyrics.newValue !== false;
        if (!busy && subEl) {
          subEl.textContent = cachedIncludeLyrics ? '含歌词 · 一键保存' : '仅音频 · 一键保存';
        }
      }
    });
  }

  async function syncPrefs() {
    try {
      if (chrome.storage && chrome.storage.local) {
        const res = await chrome.storage.local.get({ includeLyrics: true });
        cachedIncludeLyrics = res.includeLyrics !== false;
      }
    } catch {}
  }

  function callPage(action, payload = {}, timeoutMs = 45000) {
    return new Promise((resolve) => {
      const requestId = `req-${++reqCounter}-${Date.now()}`;
      const timer = setTimeout(() => {
        if (pending.has(requestId)) {
          pending.delete(requestId);
          resolve({ ok: false, error: '页面响应超时，请重试' });
        }
      }, timeoutMs);

      pending.set(requestId, (resp) => {
        clearTimeout(timer);
        resolve(resp);
      });

      window.postMessage(
        {
          channel: CHANNEL,
          direction: 'to-page',
          requestId,
          action,
          ...payload
        },
        '*'
      );
    });
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    (async () => {
      try {
        if (!message || !message.type) {
          sendResponse({ ok: false, error: 'Invalid message' });
          return;
        }
        switch (message.type) {
          case 'GET_PAGE_STATE':
            sendResponse(await callPage('GET_STATE', {}, 4000));
            break;
          case 'GET_CLIP_PREVIEW':
            sendResponse(await callPage('GET_CLIP_PREVIEW', { clipId: message.clipId }, 6000));
            break;
          case 'AUTO_DOWNLOAD':
            sendResponse(await callPage('AUTO_DOWNLOAD', { clipId: message.clipId, options: message.options || {} }, 60000));
            break;
          case 'SAVE_CAPTURE':
            sendResponse(await callPage('SAVE_CAPTURE', { captureId: message.captureId, options: message.options || {} }, 20000));
            break;
          case 'CLEAR_CAPTURES':
            sendResponse(await callPage('CLEAR_CAPTURES', {}, 4000));
            break;
          default:
            sendResponse({ ok: false, error: `Unknown message type: ${message.type}` });
        }
      } catch (err) {
        sendResponse({ ok: false, error: err && err.message ? err.message : String(err) });
      }
    })();
    return true;
  });

  function ensureFloatingWidget() {
    if (hostEl && document.contains(hostEl)) return;
    hostEl = document.createElement('div');
    hostEl.id = 'suno-audio-dl-host';
    const shadow = hostEl.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = `
      :host {
        position: fixed;
        right: 22px;
        bottom: 84px;
        z-index: 2147483640;
        font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
      }
      .pill {
        display: flex;
        align-items: center;
        gap: 10px;
        background: rgba(20, 20, 24, 0.94);
        color: #f4f4f6;
        border: 1px solid rgba(245, 158, 11, 0.45);
        border-radius: 999px;
        padding: 9px 15px;
        box-shadow: 0 10px 28px rgba(0, 0, 0, 0.45);
        cursor: pointer;
        backdrop-filter: blur(8px);
        transition: transform 0.15s ease, border-color 0.15s ease, background 0.15s ease;
        user-select: none;
      }
      .pill:hover {
        transform: translateY(-1px);
        border-color: #f59e0b;
        background: rgba(28, 28, 34, 0.98);
      }
      .pill[data-busy="true"] {
        opacity: 0.78;
        cursor: wait;
      }
      .dot {
        width: 9px;
        height: 9px;
        border-radius: 50%;
        background: #f59e0b;
        flex-shrink: 0;
      }
      .label-wrap {
        display: flex;
        flex-direction: column;
        line-height: 1.2;
      }
      .main {
        font-size: 13px;
        font-weight: 600;
        letter-spacing: 0.2px;
      }
      .sub {
        font-size: 10px;
        color: #9ca3af;
        margin-top: 2px;
      }
    `;

    btnEl = document.createElement('button');
    btnEl.type = 'button';
    btnEl.className = 'pill';
    btnEl.innerHTML = `<span class="dot"></span><span class="label-wrap"><span class="main">下载音频</span><span class="sub">含歌词 · 一键保存</span></span>`;
    mainEl = btnEl.querySelector('.main');
    subEl = btnEl.querySelector('.sub');
    btnEl.addEventListener('click', handleFloatingClick);

    shadow.appendChild(style);
    shadow.appendChild(btnEl);
    (document.body || document.documentElement).appendChild(hostEl);
    subEl.textContent = cachedIncludeLyrics ? '含歌词 · 一键保存' : '仅音频 · 一键保存';
  }

  async function handleFloatingClick() {
    if (busy || !btnEl) return;
    const match = location.pathname.match(UUID_RE);
    const clipId = match ? match[0].toLowerCase() : null;
    if (!clipId) return;

    await syncPrefs();
    const includeLyrics = cachedIncludeLyrics;

    busy = true;
    btnEl.dataset.busy = 'true';
    mainEl.textContent = '正在下载...';
    subEl.textContent = includeLyrics ? '准备音频与歌词' : '准备音频文件';

    const res = await callPage('AUTO_DOWNLOAD', { clipId, options: { includeLyrics } }, 60000);
    busy = false;
    btnEl.dataset.busy = 'false';

    if (res && res.ok) {
      let lyricsSaved = false;
      if (res.lyricsFile) {
        const lyrRes = await chrome.runtime.sendMessage({
          type: 'DOWNLOAD_TEXT_FILE',
          filename: res.lyricsFile.filename,
          text: res.lyricsFile.text
        });
        lyricsSaved = Boolean(lyrRes && lyrRes.ok);
      }

      mainEl.textContent = '已保存';
      if (lyricsSaved) {
        subEl.textContent = `音频 + ${res.lyricsFile.ext.toUpperCase()} 歌词`;
      } else if (includeLyrics && !res.lyricsFile) {
        subEl.textContent = '已保存音频（无歌词）';
      } else {
        subEl.textContent = `${(res.size / (1024 * 1024)).toFixed(2)} MB`;
      }
      await chrome.runtime.sendMessage({ type: 'FLASH_BADGE', text: 'OK' });
    } else if (res && res.needPlaybackForTier3) {
      mainEl.textContent = '请先点播放';
      subEl.textContent = '播放后再次点击即可保存';
    } else {
      mainEl.textContent = '下载失败';
      subEl.textContent = (res && res.error ? res.error : '未知错误').slice(0, 28);
    }
  }

  let rafScheduled = false;
  function scheduleUiSync() {
    if (rafScheduled) return;
    rafScheduled = true;
    requestAnimationFrame(() => {
      rafScheduled = false;
      const isSongPage = /\/song\/[0-9a-f-]{36}/i.test(location.pathname);
      if (!isSongPage) {
        if (hostEl) hostEl.style.display = 'none';
        return;
      }
      ensureFloatingWidget();
      hostEl.style.display = 'block';
      if (location.href !== lastUrl) {
        lastUrl = location.href;
        if (btnEl && !busy) {
          mainEl.textContent = '下载音频';
          subEl.textContent = cachedIncludeLyrics ? '含歌词 · 一键保存' : '仅音频 · 一键保存';
        }
      }
    });
  }

  async function boot() {
    await syncPrefs();
    scheduleUiSync();
  }

  boot();
})();

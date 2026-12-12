(function () {
  'use strict';

  const CHANNEL = 'SUNO_DL';
  const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
  const pending = new Map();
  let reqCounter = 0;

  let hostEl = null;
  let btnEl = null;
  let subEl = null;
  let busy = false;
  let lastUrl = location.href;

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

  function callPage(action, payload = {}, timeoutMs = 45000) {
    return new Promise((resolve) => {
      const requestId = `req-${++reqCounter}-${Date.now()}`;
      const timer = setTimeout(() => {
        if (pending.has(requestId)) {
          pending.delete(requestId);
          resolve({ ok: false, error: '页面脚本响应超时，请刷新页面后重试' });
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
          case 'AUTO_DOWNLOAD':
            sendResponse(await callPage('AUTO_DOWNLOAD', { clipId: message.clipId }, 60000));
            break;
          case 'SAVE_CAPTURE':
            sendResponse(await callPage('SAVE_CAPTURE', { captureId: message.captureId }, 20000));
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
    btnEl.innerHTML = `<span class="dot"></span><span class="label-wrap"><span class="main">下载原声</span><span class="sub">Mango 自动解密</span></span>`;
    subEl = btnEl.querySelector('.sub');
    btnEl.addEventListener('click', handleFloatingClick);

    shadow.appendChild(style);
    shadow.appendChild(btnEl);
    (document.body || document.documentElement).appendChild(hostEl);
  }

  async function handleFloatingClick() {
    if (busy || !btnEl) return;
    const match = location.pathname.match(UUID_RE);
    const clipId = match ? match[0].toLowerCase() : null;
    if (!clipId) return;

    busy = true;
    btnEl.dataset.busy = 'true';
    const mainSpan = btnEl.querySelector('.main');
    mainSpan.textContent = '解密下载中...';
    subEl.textContent = 'Tier 1/2/3 自动探测';

    const res = await callPage('AUTO_DOWNLOAD', { clipId }, 60000);
    busy = false;
    btnEl.dataset.busy = 'false';

    if (res && res.ok) {
      mainSpan.textContent = '已保存原声';
      subEl.textContent = `${res.tier} · ${(res.size / (1024 * 1024)).toFixed(2)} MB`;
      chrome.runtime.sendMessage({ type: 'FLASH_BADGE', text: 'OK' });
    } else if (res && res.needPlaybackForTier3) {
      mainSpan.textContent = '请点播放后再点我';
      subEl.textContent = 'Tier 3 将自动捕获明文流';
    } else {
      mainSpan.textContent = '下载失败';
      subEl.textContent = (res && res.error ? res.error : '未知错误').slice(0, 32);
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
          btnEl.querySelector('.main').textContent = '下载原声';
          subEl.textContent = 'Mango 自动解密';
        }
      }
    });
  }

  scheduleUiSync();
})();

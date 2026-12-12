(function () {
  'use strict';

  const CHANNEL = 'SUNO_DL';
  const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
  const STYLE_ID = 'suno-dl-native-style';
  const ACTION_BTN_ATTR = 'song-action';
  const PLAYBAR_BTN_ATTR = 'playbar';

  const pending = new Map();
  let reqCounter = 0;
  let cachedExportSidecar = false;
  let rafScheduled = false;

  const SVG_NS = 'http://www.w3.org/2000/svg';

  function createSvgIcon(kind, size) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.9');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');

    if (kind === 'spinner') {
      svg.classList.add('suno-dl-spinner');
      const path = document.createElementNS(SVG_NS, 'path');
      path.setAttribute('d', 'M21 12a9 9 0 1 1-6.219-8.56');
      svg.appendChild(path);
      return svg;
    }

    if (kind === 'check') {
      const path = document.createElementNS(SVG_NS, 'path');
      path.setAttribute('d', 'M5 13l4 4L19 7');
      svg.appendChild(path);
      return svg;
    }

    if (kind === 'warn') {
      const circle = document.createElementNS(SVG_NS, 'circle');
      circle.setAttribute('cx', '12');
      circle.setAttribute('cy', '12');
      circle.setAttribute('r', '9');
      const line1 = document.createElementNS(SVG_NS, 'line');
      line1.setAttribute('x1', '12');
      line1.setAttribute('y1', '8');
      line1.setAttribute('x2', '12');
      line1.setAttribute('y2', '12');
      const line2 = document.createElementNS(SVG_NS, 'line');
      line2.setAttribute('x1', '12');
      line2.setAttribute('y1', '16');
      line2.setAttribute('x2', '12.01');
      line2.setAttribute('y2', '16');
      svg.appendChild(circle);
      svg.appendChild(line1);
      svg.appendChild(line2);
      return svg;
    }

    const p1 = document.createElementNS(SVG_NS, 'path');
    p1.setAttribute('d', 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4');
    const p2 = document.createElementNS(SVG_NS, 'polyline');
    p2.setAttribute('points', '7 10 12 15 17 10');
    const p3 = document.createElementNS(SVG_NS, 'line');
    p3.setAttribute('x1', '12');
    p3.setAttribute('y1', '15');
    p3.setAttribute('x2', '12');
    p3.setAttribute('y2', '3');
    svg.appendChild(p1);
    svg.appendChild(p2);
    svg.appendChild(p3);
    return svg;
  }

  function ensureNativeStyles() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = `
      .suno-dl-action-btn {
        position: relative;
        width: 40px;
        height: 40px;
        padding: 0;
        border-radius: 9999px;
        border: none;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        background: rgba(255, 255, 255, 0.10);
        color: rgba(255, 255, 255, 0.90);
        cursor: pointer;
        transition: background-color 0.15s ease, color 0.15s ease, transform 0.12s ease;
      }
      .suno-dl-action-btn:hover:not(:disabled) {
        background: rgba(255, 255, 255, 0.18);
        color: #ffffff;
      }
      .suno-dl-action-btn:active:not(:disabled) {
        transform: scale(0.95);
      }
      .suno-dl-action-btn[data-state="busy"] {
        opacity: 0.72;
        cursor: wait;
      }
      .suno-dl-action-btn[data-state="done"] {
        color: #4ade80;
      }
      .suno-dl-action-btn[data-state="warn"] {
        color: #fbbf24;
      }
      .suno-dl-action-btn[data-tip]::after {
        content: attr(data-tip);
        position: absolute;
        left: 50%;
        bottom: calc(100% + 8px);
        transform: translateX(-50%) translateY(3px);
        background: #18181f;
        color: #f4f4f6;
        border: 1px solid rgba(255, 255, 255, 0.12);
        border-radius: 7px;
        padding: 4px 9px;
        font-size: 12px;
        font-weight: 500;
        line-height: 1.3;
        white-space: nowrap;
        pointer-events: none;
        opacity: 0;
        transition: opacity 0.14s ease, transform 0.14s ease;
        box-shadow: 0 6px 18px rgba(0, 0, 0, 0.45);
        z-index: 20;
      }
      .suno-dl-action-btn[data-tip]:hover::after,
      .suno-dl-action-btn[data-state="done"][data-tip]::after,
      .suno-dl-action-btn[data-state="warn"][data-tip]::after {
        opacity: 1;
        transform: translateX(-50%) translateY(0);
      }

      .suno-dl-playbar-btn {
        width: 32px;
        height: 32px;
        padding: 0;
        border-radius: 9999px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        background: transparent;
        color: rgba(255, 255, 255, 0.72);
        border: none;
        cursor: pointer;
        transition: background-color 0.15s ease, color 0.15s ease;
      }
      .suno-dl-playbar-btn:hover:not(:disabled) {
        background: rgba(255, 255, 255, 0.10);
        color: #ffffff;
      }
      .suno-dl-playbar-btn[data-state="busy"] {
        color: #ffffff;
        cursor: wait;
      }
      .suno-dl-playbar-btn[data-state="done"] {
        color: #4ade80;
      }
      .suno-dl-playbar-btn[data-state="warn"] {
        color: #fbbf24;
      }

      @keyframes suno-dl-spin {
        to {
          transform: rotate(360deg);
        }
      }
      .suno-dl-spinner {
        animation: suno-dl-spin 0.8s linear infinite;
      }
    `;
    (document.head || document.documentElement).appendChild(style);
  }

  function renderButtonState(btn, variant, state, customTip) {
    btn.dataset.state = state;
    btn.disabled = state === 'busy';

    const iconSize = 18;
    const defaultTip = variant === 'action' ? '下载完整专辑' : '下载当前播放歌曲（含封面与歌词）';

    btn.replaceChildren();
    if (state === 'busy') {
      btn.appendChild(createSvgIcon('spinner', iconSize));
      if (variant === 'action') {
        btn.dataset.tip = '正在打包...';
      } else {
        btn.title = '正在打包...';
      }
      return;
    }

    if (state === 'done') {
      btn.appendChild(createSvgIcon('check', iconSize));
      const tip = customTip || '已保存（含封面与歌词）';
      if (variant === 'action') {
        btn.dataset.tip = tip;
      } else {
        btn.title = tip;
      }
      return;
    }

    if (state === 'warn') {
      btn.appendChild(createSvgIcon('warn', iconSize));
      const tip = customTip || '下载失败';
      if (variant === 'action') {
        btn.dataset.tip = tip;
      } else {
        btn.title = tip;
      }
      return;
    }

    btn.appendChild(createSvgIcon('download', iconSize));
    if (variant === 'action') {
      btn.dataset.tip = defaultTip;
    } else {
      btn.title = defaultTip;
    }
  }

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
      if (areaName === 'local' && changes.exportSidecarLyrics) {
        cachedExportSidecar = changes.exportSidecarLyrics.newValue === true;
      }
    });
  }

  async function syncPrefs() {
    try {
      if (chrome.storage && chrome.storage.local) {
        const res = await chrome.storage.local.get({ exportSidecarLyrics: false });
        cachedExportSidecar = res.exportSidecarLyrics === true;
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

  function findCommonParentAndChild(anchorA, anchorB) {
    if (!anchorA || !anchorB) return null;
    let cur = anchorA;
    for (let depth = 0; depth < 6 && cur && cur.parentElement; depth++) {
      const container = cur.parentElement;
      if (container.contains(anchorB)) {
        let childB = anchorB;
        while (childB && childB.parentElement !== container) {
          childB = childB.parentElement;
        }
        if (childB) {
          return { container, childA: cur, childB };
        }
      }
      cur = container;
    }
    return null;
  }

  function matchSiblingButtonStyle(targetBtn, referenceBtn) {
    try {
      const cs = getComputedStyle(referenceBtn);
      const w = parseFloat(cs.width);
      const h = parseFloat(cs.height);
      if (Number.isFinite(w) && w >= 32 && w <= 48) {
        targetBtn.style.width = `${Math.round(w)}px`;
      }
      if (Number.isFinite(h) && h >= 32 && h <= 48) {
        targetBtn.style.height = `${Math.round(h)}px`;
      }
      if (cs.backgroundColor && cs.backgroundColor !== 'rgba(0, 0, 0, 0)' && cs.backgroundColor !== 'transparent') {
        targetBtn.style.backgroundColor = cs.backgroundColor;
      }
      if (cs.borderRadius) {
        targetBtn.style.borderRadius = cs.borderRadius;
      }
    } catch {}
  }

  async function triggerDownloadForButton(btn, variant, clipId) {
    if (!btn || btn.dataset.state === 'busy') return;

    await syncPrefs();
    const exportSidecarLyrics = cachedExportSidecar;

    renderButtonState(btn, variant, 'busy');

    const res = await callPage('AUTO_DOWNLOAD', { clipId, options: { exportSidecarLyrics } }, 60000);

    if (res && res.ok) {
      if (res.lyricsFile) {
        try {
          await chrome.runtime.sendMessage({
            type: 'DOWNLOAD_TEXT_FILE',
            filename: res.lyricsFile.filename,
            text: res.lyricsFile.text
          });
        } catch {}
      }

      const emb = res.embedded || {};
      let tip = '已保存';
      if (emb.cover && emb.lyrics) tip = '已保存（含封面与歌词）';
      else if (emb.cover) tip = '已保存（含封面）';
      else if (emb.lyrics) tip = '已保存（含歌词）';

      renderButtonState(btn, variant, 'done', tip);
      try {
        await chrome.runtime.sendMessage({ type: 'FLASH_BADGE', text: 'OK' });
      } catch {}

      setTimeout(() => {
        if (document.contains(btn)) {
          renderButtonState(btn, variant, 'idle');
        }
      }, 2500);
      return;
    }

    if (res && res.needPlaybackForTier3) {
      renderButtonState(btn, variant, 'warn', '请先播放一次');
      setTimeout(() => {
        if (document.contains(btn)) {
          renderButtonState(btn, variant, 'idle');
        }
      }, 4000);
      return;
    }

    const errTip = res && res.error ? res.error.slice(0, 40) : '下载失败';
    renderButtonState(btn, variant, 'warn', errTip);
    setTimeout(() => {
      if (document.contains(btn)) {
        renderButtonState(btn, variant, 'idle');
      }
    }, 3000);
  }

  function syncSongActionButton() {
    const isSongPage = /\/song\/[0-9a-f-]{36}/i.test(location.pathname);
    const existing = document.querySelector(`[data-suno-dl-btn="${ACTION_BTN_ATTR}"]`);

    if (!isSongPage) {
      if (existing) existing.remove();
      return;
    }

    const shareBtn = document.querySelector('button[aria-label="Share"]');
    const addBtn = document.querySelector('button[aria-label="Add to playlist"]');
    if (!shareBtn || !addBtn) return;

    const addShareRelation = findCommonParentAndChild(shareBtn, addBtn);
    if (!addShareRelation) return;

    const moreBtn = addShareRelation.container.querySelector('button[aria-label^="More options for "]') || shareBtn;
    const relation = findCommonParentAndChild(shareBtn, moreBtn);
    if (!relation) return;

    const { container: actionRow, childB: moreDirectChild } = relation;
    if (actionRow.querySelector(`[data-suno-dl-btn="${ACTION_BTN_ATTR}"]`)) return;

    if (existing) existing.remove();

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'suno-dl-action-btn';
    btn.dataset.sunoDlBtn = ACTION_BTN_ATTR;
    btn.setAttribute('aria-label', '下载完整专辑');
    matchSiblingButtonStyle(btn, shareBtn);
    renderButtonState(btn, 'action', 'idle');

    btn.addEventListener('click', (event) => {
      event.stopPropagation();
      const match = location.pathname.match(UUID_RE);
      const clipId = match ? match[0].toLowerCase() : null;
      triggerDownloadForButton(btn, 'action', clipId);
    });

    moreDirectChild.insertAdjacentElement('beforebegin', btn);
  }

  function syncPlaybarButton() {
    const queueBtn = document.querySelector('button[aria-label="Queue"]');
    const playbarLikeBtn = document.querySelector('button[aria-label="Playbar: Like"]');
    if (!queueBtn || !playbarLikeBtn) return;

    const relation = findCommonParentAndChild(queueBtn, playbarLikeBtn);
    if (!relation) return;

    const { container: controlsRow, childA: queueDirectChild } = relation;
    if (controlsRow.querySelector(`[data-suno-dl-btn="${PLAYBAR_BTN_ATTR}"]`)) return;

    const stale = document.querySelector(`[data-suno-dl-btn="${PLAYBAR_BTN_ATTR}"]`);
    if (stale) stale.remove();

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'suno-dl-playbar-btn';
    btn.dataset.sunoDlBtn = PLAYBAR_BTN_ATTR;
    btn.setAttribute('aria-label', '下载当前播放歌曲');
    renderButtonState(btn, 'playbar', 'idle');

    btn.addEventListener('click', (event) => {
      event.stopPropagation();
      let clipId = null;
      const playbarTitleLink = document.querySelector('a[aria-label^="Playbar: Title for "]');
      if (playbarTitleLink && playbarTitleLink.href) {
        const m = playbarTitleLink.href.match(UUID_RE);
        if (m) clipId = m[0].toLowerCase();
      }
      if (!clipId) {
        const m = location.pathname.match(UUID_RE);
        if (m) clipId = m[0].toLowerCase();
      }
      triggerDownloadForButton(btn, 'playbar', clipId);
    });

    queueDirectChild.insertAdjacentElement('beforebegin', btn);
  }

  function scheduleUiSync() {
    if (rafScheduled) return;
    rafScheduled = true;
    requestAnimationFrame(() => {
      rafScheduled = false;
      ensureNativeStyles();
      syncSongActionButton();
      syncPlaybarButton();
    });
  }

  function observeDom() {
    const target = document.body || document.documentElement;
    if (!target) return;
    const observer = new MutationObserver(() => {
      scheduleUiSync();
    });
    observer.observe(target, { childList: true, subtree: true });
  }

  async function boot() {
    await syncPrefs();
    ensureNativeStyles();
    scheduleUiSync();
    observeDom();
  }

  boot();
})();

'use strict';

(function () {
  const core = globalThis.__SUNO_MANGO_CORE__;
  const modeChip = document.getElementById('modeChip');
  const authChip = document.getElementById('authChip');
  const songTitle = document.getElementById('songTitle');
  const songInput = document.getElementById('songInput');
  const downloadBtn = document.getElementById('downloadBtn');
  const statusBox = document.getElementById('statusBox');
  const clearCapturesBtn = document.getElementById('clearCapturesBtn');
  const captureList = document.getElementById('captureList');

  let activeTab = null;
  let isSunoTab = false;

  function setStatus(kind, text) {
    statusBox.dataset.kind = kind;
    statusBox.textContent = text;
  }

  function formatSize(bytes) {
    if (!bytes) return '0 B';
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error || new Error('FileReader failed'));
      reader.readAsDataURL(blob);
    });
  }

  function renderCaptures(captures) {
    captureList.innerHTML = '';
    if (!captures || captures.length === 0) {
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = '暂无已捕获音频流';
      captureList.appendChild(li);
      return;
    }

    for (const item of captures) {
      const li = document.createElement('li');
      li.className = 'capture-item';

      const meta = document.createElement('div');
      meta.className = 'capture-meta';

      const name = document.createElement('span');
      name.className = 'capture-name';
      name.textContent = item.title || item.clipId || item.id;

      const sub = document.createElement('span');
      sub.className = 'capture-sub';
      sub.textContent = `${item.sink.toUpperCase()} · ${item.ext.toUpperCase()} · ${formatSize(item.size)}`;

      meta.appendChild(name);
      meta.appendChild(sub);

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn-save-cap';
      btn.textContent = '保存';
      btn.addEventListener('click', async () => {
        await handleSaveCapture(item.id);
      });

      li.appendChild(meta);
      li.appendChild(btn);
      captureList.appendChild(li);
    }
  }

  async function sendToActiveTab(payload) {
    if (!activeTab || typeof activeTab.id !== 'number') {
      return { ok: false, error: '无可用标签页' };
    }
    try {
      return await chrome.tabs.sendMessage(activeTab.id, payload);
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : String(err) };
    }
  }

  async function init() {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    activeTab = tabs[0] || null;
    const tabUrl = activeTab && activeTab.url ? activeTab.url : '';
    isSunoTab = /^https:\/\/suno\.com\//i.test(tabUrl);

    if (isSunoTab) {
      modeChip.textContent = 'Suno 注入已就绪';
      modeChip.classList.add('is-live');
      const res = await sendToActiveTab({ type: 'GET_PAGE_STATE' });
      if (res && res.ok && res.state) {
        const st = res.state;
        authChip.textContent = st.hasAuth ? '已捕获登录态' : '匿名模式';
        if (st.clipId) {
          songInput.value = st.clipId;
          songTitle.textContent = st.title || `歌曲 ${st.clipId}`;
        } else {
          songTitle.textContent = 'Suno 页面（可点播放或粘贴歌曲链接）';
        }
        renderCaptures(st.captures);
        return;
      }
      modeChip.textContent = '请刷新 Suno 页面';
    } else {
      modeChip.textContent = '独立直解模式';
      songTitle.textContent = '非 Suno 页面 · 支持粘贴公开歌曲链接直下';
    }
  }

  async function handleDownload() {
    const clipId = core.extractClipId(songInput.value);
    if (!clipId && !isSunoTab) {
      setStatus('err', '请输入有效的 Suno 歌曲链接或 UUID');
      return;
    }

    downloadBtn.disabled = true;
    setStatus('warn', '正在执行 Tier 1/2/3 自动探测与解密...');

    try {
      if (isSunoTab) {
        const res = await sendToActiveTab({ type: 'AUTO_DOWNLOAD', clipId });
        if (res && res.ok) {
          setStatus('ok', `已保存 ${res.filename}（${res.tier} · ${formatSize(res.size)}）`);
          await chrome.runtime.sendMessage({ type: 'FLASH_BADGE', text: 'OK', tabId: activeTab.id });
        } else if (res && res.needPlaybackForTier3) {
          setStatus('warn', res.error);
        } else {
          setStatus('err', res && res.error ? res.error : '下载失败');
        }
        const st = await sendToActiveTab({ type: 'GET_PAGE_STATE' });
        if (st && st.ok && st.state) renderCaptures(st.state.captures);
      } else {
        const result = await core.downloadTier1Direct(clipId, null, (step) => {
          setStatus('warn', step);
        });
        const blob = new Blob([result.bytes], { type: result.mime });
        const dataUrl = await blobToDataUrl(blob);
        const dl = await chrome.runtime.sendMessage({
          type: 'DOWNLOAD_DATA_URL',
          dataUrl,
          filename: result.filename
        });
        if (!dl || !dl.ok) {
          throw new Error(dl && dl.error ? dl.error : 'chrome.downloads failed');
        }
        setStatus('ok', `已保存 ${result.filename}（${result.tier} · ${formatSize(result.bytes.byteLength)}）`);
      }
    } catch (err) {
      setStatus('err', err && err.message ? err.message : String(err));
    } finally {
      downloadBtn.disabled = false;
    }
  }

  async function handleSaveCapture(captureId) {
    setStatus('warn', '正在导出捕获缓冲...');
    const res = await sendToActiveTab({ type: 'SAVE_CAPTURE', captureId });
    if (res && res.ok) {
      setStatus('ok', `已保存 ${res.filename}（${res.tier} · ${formatSize(res.size)}）`);
    } else {
      setStatus('err', res && res.error ? res.error : '保存失败');
    }
  }

  async function handleClearCaptures() {
    if (!isSunoTab) return;
    const res = await sendToActiveTab({ type: 'CLEAR_CAPTURES' });
    if (res && res.ok && res.state) {
      renderCaptures(res.state.captures);
      setStatus('idle', '捕获池已清空');
    }
  }

  downloadBtn.addEventListener('click', handleDownload);
  clearCapturesBtn.addEventListener('click', handleClearCaptures);

  init();
})();

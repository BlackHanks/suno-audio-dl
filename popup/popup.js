'use strict';

(function () {
  const core = globalThis.__SUNO_MANGO_CORE__;
  const coverImg = document.getElementById('coverImg');
  const songTitle = document.getElementById('songTitle');
  const songMeta = document.getElementById('songMeta');
  const downloadBtn = document.getElementById('downloadBtn');
  const lyricsToggle = document.getElementById('lyricsToggle');
  const statusText = document.getElementById('statusText');
  const moreSection = document.getElementById('moreSection');
  const songInput = document.getElementById('songInput');
  const manualDownloadBtn = document.getElementById('manualDownloadBtn');
  const captureArea = document.getElementById('captureArea');
  const clearCapturesBtn = document.getElementById('clearCapturesBtn');
  const captureList = document.getElementById('captureList');

  let activeTab = null;
  let isSunoTab = false;
  let hasBridge = false;
  let detectedClipId = null;

  function setStatus(kind, text) {
    if (!text) {
      statusText.hidden = true;
      statusText.textContent = '';
      return;
    }
    statusText.hidden = false;
    statusText.dataset.kind = kind;
    statusText.textContent = text;
  }

  function syncPrimaryButtonText() {
    downloadBtn.textContent = lyricsToggle.checked ? '下载音频和歌词' : '下载音频';
  }

  function formatDuration(seconds) {
    if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) return '';
    const total = Math.round(seconds);
    const m = Math.floor(total / 60);
    const s = total % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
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

  function renderPreview(preview) {
    if (!preview) return;
    if (preview.title) {
      songTitle.textContent = preview.title;
    }
    const parts = [];
    if (preview.displayName) parts.push(preview.displayName);
    const dur = formatDuration(preview.duration);
    if (dur) parts.push(dur);
    parts.push(preview.hasLyrics ? '含歌词' : '纯音乐');
    songMeta.textContent = parts.join(' · ');

    if (preview.imageUrl) {
      coverImg.src = preview.imageUrl;
      coverImg.hidden = false;
    }
  }

  function renderCaptures(captures) {
    captureList.innerHTML = '';
    if (!captures || captures.length === 0) {
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = '暂无播放缓存';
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
      name.textContent = item.title || '音频流';

      const sub = document.createElement('span');
      sub.className = 'capture-sub';
      sub.textContent = `${(item.ext || 'm4a').toUpperCase()} · ${formatSize(item.size)}`;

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

  async function saveLyricsIfPresent(lyricsFile) {
    if (!lyricsFile || !lyricsFile.text) return false;
    const res = await chrome.runtime.sendMessage({
      type: 'DOWNLOAD_TEXT_FILE',
      filename: lyricsFile.filename,
      text: lyricsFile.text
    });
    return Boolean(res && res.ok);
  }

  async function runStandaloneDownload(clipId, includeLyrics) {
    const result = await core.downloadTier1Direct(clipId, null, (step) => {
      setStatus('warn', step);
    });
    renderPreview({
      title: result.meta.title,
      displayName: result.meta.displayName,
      imageUrl: result.meta.imageUrl,
      duration: result.meta.duration,
      hasLyrics: Boolean(result.meta.lyrics)
    });

    const blob = new Blob([result.bytes], { type: result.mime });
    const dataUrl = await blobToDataUrl(blob);
    const dl = await chrome.runtime.sendMessage({
      type: 'DOWNLOAD_DATA_URL',
      dataUrl,
      filename: result.filename
    });
    if (!dl || !dl.ok) {
      throw new Error(dl && dl.error ? dl.error : '下载保存失败');
    }

    let lyricsSaved = false;
    let hadLyrics = false;
    if (includeLyrics) {
      const lyr = await core.fetchSongLyrics(clipId, result.meta, null);
      if (lyr) {
        hadLyrics = true;
        lyricsSaved = await saveLyricsIfPresent({
          filename: `${result.baseName}.${lyr.ext}`,
          text: lyr.text,
          ext: lyr.ext
        });
      }
    }

    if (lyricsSaved) {
      setStatus('ok', `已保存 ${result.filename} 与同名字幕歌词`);
    } else if (includeLyrics && !hadLyrics) {
      setStatus('ok', `已保存 ${result.filename}（纯音乐，无歌词）`);
    } else {
      setStatus('ok', `已保存 ${result.filename}`);
    }
    if (activeTab && typeof activeTab.id === 'number') {
      await chrome.runtime.sendMessage({ type: 'FLASH_BADGE', text: 'OK', tabId: activeTab.id });
    }
  }

  async function executeDownload(targetClipId) {
    const includeLyrics = lyricsToggle.checked;
    const clipId = core.extractClipId(targetClipId) || detectedClipId;

    if (!clipId && !(isSunoTab && hasBridge)) {
      moreSection.open = true;
      setStatus('err', '请先打开 Suno 歌曲页，或在下方粘贴歌曲链接');
      return;
    }

    downloadBtn.disabled = true;
    manualDownloadBtn.disabled = true;
    setStatus('warn', includeLyrics ? '正在准备音频和歌词...' : '正在准备音频...');

    try {
      if (isSunoTab && hasBridge) {
        const res = await sendToActiveTab({
          type: 'AUTO_DOWNLOAD',
          clipId,
          options: { includeLyrics }
        });
        if (res && res.ok) {
          const lyricsSaved = await saveLyricsIfPresent(res.lyricsFile);
          if (lyricsSaved) {
            setStatus('ok', `已保存 ${res.filename} + ${res.lyricsFile.ext.toUpperCase()} 歌词`);
          } else if (includeLyrics && !res.lyricsFile) {
            setStatus('ok', `已保存 ${res.filename}（纯音乐，无歌词）`);
          } else {
            setStatus('ok', `已保存 ${res.filename}`);
          }
          await chrome.runtime.sendMessage({ type: 'FLASH_BADGE', text: 'OK', tabId: activeTab.id });
        } else if (res && res.needPlaybackForTier3) {
          moreSection.open = true;
          setStatus('warn', res.error);
        } else if (clipId) {
          await runStandaloneDownload(clipId, includeLyrics);
        } else {
          setStatus('err', res && res.error ? res.error : '下载失败');
        }

        const st = await sendToActiveTab({ type: 'GET_PAGE_STATE' });
        if (st && st.ok && st.state) renderCaptures(st.state.captures);
      } else {
        await runStandaloneDownload(clipId, includeLyrics);
      }
    } catch (err) {
      setStatus('err', err && err.message ? err.message : String(err));
    } finally {
      downloadBtn.disabled = false;
      manualDownloadBtn.disabled = false;
    }
  }

  async function handleSaveCapture(captureId) {
    const includeLyrics = lyricsToggle.checked;
    setStatus('warn', '正在保存缓存音频...');
    const res = await sendToActiveTab({
      type: 'SAVE_CAPTURE',
      captureId,
      options: { includeLyrics }
    });
    if (res && res.ok) {
      const lyricsSaved = await saveLyricsIfPresent(res.lyricsFile);
      setStatus('ok', lyricsSaved ? `已保存 ${res.filename} + 歌词` : `已保存 ${res.filename}`);
    } else {
      setStatus('err', res && res.error ? res.error : '保存失败');
    }
  }

  async function handleClearCaptures() {
    if (!hasBridge) return;
    const res = await sendToActiveTab({ type: 'CLEAR_CAPTURES' });
    if (res && res.ok && res.state) {
      renderCaptures(res.state.captures);
      setStatus('ok', '已清空播放缓存');
    }
  }

  async function init() {
    coverImg.addEventListener('error', () => {
      coverImg.hidden = true;
    });

    try {
      const prefs = await chrome.storage.local.get({ includeLyrics: true });
      lyricsToggle.checked = prefs.includeLyrics !== false;
    } catch {}
    syncPrimaryButtonText();

    lyricsToggle.addEventListener('change', async () => {
      syncPrimaryButtonText();
      try {
        await chrome.storage.local.set({ includeLyrics: lyricsToggle.checked });
      } catch {}
    });

    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    activeTab = tabs[0] || null;
    const tabUrl = activeTab && activeTab.url ? activeTab.url : '';
    isSunoTab = /^https:\/\/suno\.com\//i.test(tabUrl);
    detectedClipId = core.extractClipId(tabUrl);

    if (isSunoTab) {
      const res = await sendToActiveTab({ type: 'GET_PAGE_STATE' });
      if (res && res.ok && res.state) {
        hasBridge = true;
        const st = res.state;
        detectedClipId = st.clipId || detectedClipId;
        if (st.title) songTitle.textContent = st.title;
        renderCaptures(st.captures);

        if (detectedClipId) {
          songInput.value = detectedClipId;
          const prev = await sendToActiveTab({ type: 'GET_CLIP_PREVIEW', clipId: detectedClipId });
          if (prev && prev.ok && prev.preview) {
            renderPreview(prev.preview);
          } else {
            songMeta.textContent = '已识别当前页面歌曲';
          }
          return;
        }
      }
    }

    // Fallback when bridge isn't injected yet (old tab) or non-Suno tab
    if (!hasBridge) {
      captureArea.hidden = true;
    }

    if (detectedClipId) {
      songInput.value = detectedClipId;
      try {
        const meta = await core.fetchClipMetadata(detectedClipId, null);
        renderPreview({
          title: meta.title,
          displayName: meta.displayName,
          imageUrl: meta.imageUrl,
          duration: meta.duration,
          hasLyrics: Boolean(meta.lyrics)
        });
      } catch {
        songTitle.textContent = '当前 Suno 歌曲';
        songMeta.textContent = '点击按钮直接下载';
      }
    } else {
      moreSection.open = true;
      songTitle.textContent = '未检测到歌曲页';
      songMeta.textContent = '可在下方粘贴任意 Suno 歌曲链接';
    }
  }

  downloadBtn.addEventListener('click', () => executeDownload(detectedClipId || songInput.value));
  manualDownloadBtn.addEventListener('click', () => executeDownload(songInput.value));
  clearCapturesBtn.addEventListener('click', handleClearCaptures);

  init();
})();

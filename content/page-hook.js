(function () {
  'use strict';

  if (globalThis.__SUNO_DL_HOOKED__) return;
  globalThis.__SUNO_DL_HOOKED__ = true;

  const core = globalThis.__SUNO_MANGO_CORE__;
  if (!core) return;

  const CHANNEL = 'SUNO_DL';
  const MAX_CAPTURES = 8;
  const MAX_TOTAL_BYTES = 120 * 1024 * 1024;
  const MIN_AUDIO_BYTES = 32 * 1024;

  const internalDownloadBlobs = new WeakSet();
  const captures = [];
  const observedSwUrls = [];
  let captureSeq = 0;
  let cachedAuthHeader = null;
  let lastActiveClipId = null;
  let lastKnownTitle = '';

  function totalCapturedBytes() {
    let total = 0;
    for (const c of captures) {
      total += c.size || 0;
    }
    return total;
  }

  function pruneCaptures() {
    while (captures.length > MAX_CAPTURES || (captures.length > 1 && totalCapturedBytes() > MAX_TOTAL_BYTES)) {
      captures.shift();
    }
  }

  function addCapture(entry) {
    const id = `cap-${++captureSeq}`;
    const item = {
      id,
      sink: entry.sink,
      mime: entry.mime || 'audio/mp4',
      ext: entry.ext || 'm4a',
      size: entry.size || 0,
      clipId: entry.clipId || lastActiveClipId || core.extractClipId(location.href),
      title: entry.title || lastKnownTitle || '',
      createdAt: Date.now(),
      getBytes: entry.getBytes
    };
    captures.push(item);
    pruneCaptures();
    notifyPageState();
    return item;
  }

  function summarizeCaptures() {
    return captures
      .slice()
      .reverse()
      .map((c) => ({
        id: c.id,
        sink: c.sink,
        mime: c.mime,
        ext: c.ext,
        size: c.size,
        clipId: c.clipId,
        title: c.title,
        createdAt: c.createdAt
      }));
  }

  function getDomTitle() {
    try {
      const og = document.querySelector('meta[property="og:title"]');
      if (og && og.content && og.content !== 'Suno') return og.content;
      const cleanTitle = (document.title || '').replace(/\s*\|\s*Suno\s*$/i, '').trim();
      if (cleanTitle && cleanTitle !== 'Suno') return cleanTitle;
    } catch {}
    return '';
  }

  function getCurrentState() {
    const urlClipId = core.extractClipId(location.href);
    const clipId = urlClipId || lastActiveClipId || null;
    const domTitle = getDomTitle();
    return {
      url: location.href,
      isSongPage: Boolean(urlClipId),
      clipId,
      title: domTitle || lastKnownTitle || '',
      hasAuth: Boolean(cachedAuthHeader),
      hasSwController: Boolean(navigator.serviceWorker && navigator.serviceWorker.controller),
      captures: summarizeCaptures()
    };
  }

  function notifyPageState() {
    try {
      window.postMessage(
        {
          channel: CHANNEL,
          direction: 'from-page',
          event: 'STATE_CHANGED',
          state: getCurrentState()
        },
        '*'
      );
    } catch {}
  }

  function triggerBrowserSave(bytes, mime, filename) {
    const blob = new Blob([bytes], { type: mime || 'application/octet-stream' });
    internalDownloadBlobs.add(blob);
    const url = nativeCreateObjectURL.call(URL, blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.display = 'none';
    (document.body || document.documentElement).appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => {
      try {
        URL.revokeObjectURL(url);
      } catch {}
    }, 15000);
  }

  // =========================================================================
  // Passive Fetch + History Observers
  // =========================================================================
  const nativeFetch = window.fetch.bind(window);
  window.fetch = async function patchedFetch(input, init) {
    try {
      const reqUrl = typeof input === 'string' ? input : input && input.url ? input.url : '';
      let auth = null;

      if (init && init.headers) {
        if (init.headers instanceof Headers) {
          auth = init.headers.get('Authorization') || init.headers.get('authorization');
        } else if (Array.isArray(init.headers)) {
          for (const pair of init.headers) {
            if (pair && String(pair[0]).toLowerCase() === 'authorization') {
              auth = pair[1];
              break;
            }
          }
        } else if (typeof init.headers === 'object') {
          auth = init.headers.Authorization || init.headers.authorization || null;
        }
      } else if (input instanceof Request) {
        auth = input.headers.get('Authorization') || input.headers.get('authorization');
      }

      if (auth && reqUrl.includes('suno.com')) {
        cachedAuthHeader = String(auth);
      }

      if (reqUrl.includes('/api/clip/') || reqUrl.includes('/api/mango/rights') || reqUrl.includes('cloudfront.net/')) {
        const cid = core.extractClipId(reqUrl);
        if (cid) {
          lastActiveClipId = cid;
        }
      }

      if (reqUrl.includes('/_sw-mango/')) {
        if (!observedSwUrls.includes(reqUrl)) {
          observedSwUrls.push(reqUrl);
          if (observedSwUrls.length > 10) observedSwUrls.shift();
        }
      }
    } catch {}

    return nativeFetch(input, init);
  };

  for (const method of ['pushState', 'replaceState']) {
    const orig = history[method];
    if (typeof orig === 'function') {
      history[method] = function patchedHistory(...args) {
        const res = orig.apply(this, args);
        setTimeout(notifyPageState, 50);
        return res;
      };
    }
  }
  window.addEventListener('popstate', () => setTimeout(notifyPageState, 50));

  // =========================================================================
  // Tier 3 Hooks — Algorithm-Agnostic Plaintext Media Sink Capture
  // =========================================================================
  const nativeCreateObjectURL = URL.createObjectURL;
  URL.createObjectURL = function patchedCreateObjectURL(obj) {
    const url = nativeCreateObjectURL.apply(this, arguments);
    try {
      if (obj instanceof Blob && !internalDownloadBlobs.has(obj)) {
        const isAudioType = obj.type && (obj.type.startsWith('audio/') || obj.type === 'application/ogg');
        if (isAudioType || obj.size >= MIN_AUDIO_BYTES) {
          captureBlobAsync(obj, isAudioType);
        }
      }
    } catch {}
    return url;
  };

  async function captureBlobAsync(blob, isExplicitAudio) {
    try {
      const head = new Uint8Array(await blob.slice(0, 16).arrayBuffer());
      const probe = core.detectAudioContainer(head);
      if (!probe.valid && !isExplicitAudio) return;
      const ext = probe.ext || (blob.type && blob.type.includes('webm') ? 'webm' : 'm4a');
      const mime = probe.mime || blob.type || 'audio/mp4';
      addCapture({
        sink: 'blob',
        mime,
        ext,
        size: blob.size,
        getBytes: async () => new Uint8Array(await blob.arrayBuffer())
      });
    } catch {}
  }

  if (typeof MediaSource !== 'undefined' && MediaSource.prototype && MediaSource.prototype.addSourceBuffer) {
    const nativeAddSourceBuffer = MediaSource.prototype.addSourceBuffer;
    const sbMeta = new WeakMap();

    MediaSource.prototype.addSourceBuffer = function patchedAddSourceBuffer(mimeType) {
      const sb = nativeAddSourceBuffer.apply(this, arguments);
      try {
        const typeStr = String(mimeType || '').toLowerCase();
        if (typeStr.includes('audio') || typeStr.includes('mp4') || typeStr.includes('webm')) {
          sbMeta.set(sb, {
            mime: typeStr.split(';')[0] || 'audio/mp4',
            chunks: [],
            totalBytes: 0,
            captureEntry: null
          });
        }
      } catch {}
      return sb;
    };

    if (typeof SourceBuffer !== 'undefined' && SourceBuffer.prototype && SourceBuffer.prototype.appendBuffer) {
      const nativeAppendBuffer = SourceBuffer.prototype.appendBuffer;
      SourceBuffer.prototype.appendBuffer = function patchedAppendBuffer(data) {
        try {
          const rec = sbMeta.get(this);
          if (rec && data) {
            const view = ArrayBuffer.isView(data)
              ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
              : new Uint8Array(data);
            const copy = view.slice();
            rec.chunks.push(copy);
            rec.totalBytes += copy.byteLength;

            if (!rec.captureEntry && rec.totalBytes >= MIN_AUDIO_BYTES) {
              const probe = core.detectAudioContainer(rec.chunks[0]);
              const ext = probe.ext || (rec.mime.includes('webm') ? 'webm' : 'm4a');
              const mime = probe.mime || rec.mime || 'audio/mp4';
              rec.captureEntry = addCapture({
                sink: 'mse',
                mime,
                ext,
                size: rec.totalBytes,
                getBytes: async () => concatChunks(rec.chunks)
              });
            } else if (rec.captureEntry) {
              rec.captureEntry.size = rec.totalBytes;
            }
          }
        } catch {}
        return nativeAppendBuffer.apply(this, arguments);
      };
    }
  }

  function concatChunks(chunks) {
    let total = 0;
    for (const c of chunks) total += c.byteLength;
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) {
      merged.set(c, offset);
      offset += c.byteLength;
    }
    return merged;
  }

  if (typeof HTMLMediaElement !== 'undefined' && HTMLMediaElement.prototype && HTMLMediaElement.prototype.play) {
    const nativePlay = HTMLMediaElement.prototype.play;
    const seenMediaUrls = new Set();

    HTMLMediaElement.prototype.play = function patchedPlay() {
      try {
        const src = this.currentSrc || this.src || '';
        if (src && !src.startsWith('blob:') && !src.startsWith('data:') && !core.isForbiddenUrl(src) && !seenMediaUrls.has(src)) {
          seenMediaUrls.add(src);
          captureMediaUrlAsync(src);
        }
      } catch {}
      return nativePlay.apply(this, arguments);
    };
  }

  async function captureMediaUrlAsync(mediaUrl) {
    try {
      const resp = await nativeFetch(mediaUrl);
      if (!resp.ok) return;
      const buf = new Uint8Array(await resp.arrayBuffer());
      if (buf.byteLength < MIN_AUDIO_BYTES) return;
      const probe = core.detectAudioContainer(buf);
      if (!probe.valid) return;
      addCapture({
        sink: 'media-el',
        mime: probe.mime,
        ext: probe.ext,
        size: buf.byteLength,
        clipId: core.extractClipId(mediaUrl),
        getBytes: async () => buf
      });
    } catch {}
  }

  if (typeof BaseAudioContext !== 'undefined' && BaseAudioContext.prototype && BaseAudioContext.prototype.decodeAudioData) {
    const nativeDecodeAudioData = BaseAudioContext.prototype.decodeAudioData;
    BaseAudioContext.prototype.decodeAudioData = function patchedDecodeAudioData(audioData) {
      try {
        if (audioData && audioData.byteLength >= MIN_AUDIO_BYTES) {
          const clone = audioData.slice(0);
          const probe = core.detectAudioContainer(new Uint8Array(clone, 0, Math.min(16, clone.byteLength)));
          if (probe.valid) {
            addCapture({
              sink: 'webaudio',
              mime: probe.mime,
              ext: probe.ext,
              size: clone.byteLength,
              getBytes: async () => new Uint8Array(clone)
            });
          }
        }
      } catch {}
      return nativeDecodeAudioData.apply(this, arguments);
    };
  }

  // =========================================================================
  // Tier 2 — Service Worker Passthrough Delegation
  // =========================================================================
  async function downloadTier2SwPassthrough(clipId) {
    if (!navigator.serviceWorker || !navigator.serviceWorker.controller) {
      throw new Error('No active Suno Service Worker controller for Tier 2 passthrough');
    }

    const meta = await core.fetchClipMetadata(clipId, cachedAuthHeader);
    lastKnownTitle = meta.title || lastKnownTitle;
    const candidate = core.selectMediaCandidate(meta);

    const tryUrls = [
      `/_sw-mango/passthrough?contentId=${encodeURIComponent(clipId)}&src=${encodeURIComponent(candidate.url)}&contentType=clip`,
      `/_sw-mango/video?contentId=${encodeURIComponent(clipId)}&src=${encodeURIComponent(candidate.url)}&contentType=clip&version=${encodeURIComponent(candidate.encoding || '1.0.0')}`
    ];

    for (const u of observedSwUrls) {
      if (u.includes(clipId) && !tryUrls.includes(u)) {
        tryUrls.push(u);
      }
    }

    let lastErr = null;
    for (const swUrl of tryUrls) {
      try {
        const resp = await nativeFetch(swUrl);
        if (!resp.ok) {
          lastErr = new Error(`SW route returned HTTP ${resp.status}`);
          continue;
        }
        const bytes = new Uint8Array(await resp.arrayBuffer());
        const probe = core.detectAudioContainer(bytes);
        if (probe.valid && bytes.byteLength >= MIN_AUDIO_BYTES) {
          const baseName = core.sanitizeFilename(meta.title, clipId);
          return {
            bytes,
            ext: probe.ext,
            mime: probe.mime,
            baseName,
            filename: `${baseName}.${probe.ext}`,
            tier: 'tier2-sw-passthrough',
            title: meta.title || clipId,
            meta
          };
        }
      } catch (err) {
        lastErr = err;
      }
    }

    throw lastErr || new Error('Tier 2 SW passthrough produced no valid plaintext audio');
  }

  // =========================================================================
  // Auto-Fallback Pipeline (Tier 1 -> Tier 2 -> Tier 3)
  // =========================================================================
  async function runAutoDownload(requestedClipId, options = {}) {
    const exportSidecarLyrics = options.exportSidecarLyrics === true;
    const clipId = core.extractClipId(requestedClipId) || core.extractClipId(location.href) || lastActiveClipId;
    if (!clipId) {
      return { ok: false, error: '未检测到歌曲，请打开歌曲页或粘贴链接' };
    }

    let tier1Err = null;
    try {
      const res = await core.downloadTier1Direct(clipId, cachedAuthHeader);
      lastKnownTitle = res.title || lastKnownTitle;
      const packaged = await core.packageAlbumAudio(
        res.bytes,
        res.ext,
        clipId,
        res.meta,
        cachedAuthHeader,
        { exportSidecarLyrics }
      );
      triggerBrowserSave(packaged.bytes, res.mime, packaged.filename);
      return {
        ok: true,
        tier: res.tier,
        filename: packaged.filename,
        size: packaged.bytes.byteLength,
        title: res.title,
        embedded: packaged.embedded,
        lyricsFile: packaged.lyricsFile
      };
    } catch (err) {
      tier1Err = err;
    }

    let tier2Err = null;
    try {
      const res2 = await downloadTier2SwPassthrough(clipId);
      const packaged = await core.packageAlbumAudio(
        res2.bytes,
        res2.ext,
        clipId,
        res2.meta,
        cachedAuthHeader,
        { exportSidecarLyrics }
      );
      triggerBrowserSave(packaged.bytes, res2.mime, packaged.filename);
      return {
        ok: true,
        tier: res2.tier,
        filename: packaged.filename,
        size: packaged.bytes.byteLength,
        title: res2.title,
        embedded: packaged.embedded,
        lyricsFile: packaged.lyricsFile,
        fallbackFrom: tier1Err ? tier1Err.message : null
      };
    } catch (err) {
      tier2Err = err;
    }

    const matched =
      captures.slice().reverse().find((c) => c.clipId === clipId && c.size >= MIN_AUDIO_BYTES) ||
      captures.slice().reverse().find((c) => c.size >= MIN_AUDIO_BYTES);

    if (matched) {
      const bytes = await matched.getBytes();
      const probe = core.detectAudioContainer(bytes);
      const ext = probe.ext || matched.ext || 'm4a';
      const mime = probe.mime || matched.mime || 'audio/mp4';
      const targetCid = matched.clipId || clipId;
      let fetchedMeta = null;
      if (targetCid) {
        try {
          fetchedMeta = await core.fetchClipMetadata(targetCid, cachedAuthHeader);
        } catch {}
      }
      if (!fetchedMeta) {
        fetchedMeta = {
          id: targetCid,
          title: matched.title || getDomTitle() || lastKnownTitle || targetCid,
          displayName: '',
          lyrics: '',
          tags: '',
          year: ''
        };
      }
      const packaged = await core.packageAlbumAudio(
        bytes,
        ext,
        targetCid,
        fetchedMeta,
        cachedAuthHeader,
        { exportSidecarLyrics }
      );
      triggerBrowserSave(packaged.bytes, mime, packaged.filename);
      return {
        ok: true,
        tier: `tier3-${matched.sink}`,
        filename: packaged.filename,
        size: packaged.bytes.byteLength,
        title: fetchedMeta.title,
        embedded: packaged.embedded,
        lyricsFile: packaged.lyricsFile,
        fallbackFrom: tier2Err ? tier2Err.message : null
      };
    }

    return {
      ok: false,
      needPlaybackForTier3: true,
      error: '当前歌曲需要播放后才能捕获，请先点击网页播放一次再重试'
    };
  }

  async function saveCaptureById(captureId, options = {}) {
    const exportSidecarLyrics = options.exportSidecarLyrics === true;
    const item = captures.find((c) => c.id === captureId);
    if (!item) {
      return { ok: false, error: '捕获条目已过期或不存在' };
    }
    const bytes = await item.getBytes();
    const probe = core.detectAudioContainer(bytes);
    const ext = probe.ext || item.ext || 'm4a';
    const mime = probe.mime || item.mime || 'audio/mp4';
    const targetCid = item.clipId || core.extractClipId(location.href) || lastActiveClipId;
    let fetchedMeta = null;
    if (targetCid) {
      try {
        fetchedMeta = await core.fetchClipMetadata(targetCid, cachedAuthHeader);
      } catch {}
    }
    if (!fetchedMeta) {
      fetchedMeta = {
        id: targetCid || item.id,
        title: item.title || getDomTitle() || targetCid || item.id,
        displayName: '',
        lyrics: '',
        tags: '',
        year: ''
      };
    }
    const packaged = await core.packageAlbumAudio(
      bytes,
      ext,
      targetCid || item.id,
      fetchedMeta,
      cachedAuthHeader,
      { exportSidecarLyrics }
    );
    triggerBrowserSave(packaged.bytes, mime, packaged.filename);
    return {
      ok: true,
      tier: `tier3-${item.sink}`,
      filename: packaged.filename,
      size: packaged.bytes.byteLength,
      embedded: packaged.embedded,
      lyricsFile: packaged.lyricsFile
    };
  }

  async function getClipPreview(requestedClipId) {
    const clipId = core.extractClipId(requestedClipId) || core.extractClipId(location.href) || lastActiveClipId;
    if (!clipId) return { ok: false, error: 'No clip ID' };
    const meta = await core.fetchClipMetadata(clipId, cachedAuthHeader);
    lastKnownTitle = meta.title || lastKnownTitle;
    return {
      ok: true,
      preview: {
        id: meta.id,
        title: meta.title || getDomTitle() || clipId,
        displayName: meta.displayName || '',
        imageUrl: meta.imageUrl || '',
        duration: meta.duration,
        hasLyrics: Boolean(meta.lyrics)
      }
    };
  }

  // =========================================================================
  // Bridge Listener
  // =========================================================================
  window.addEventListener('message', async (event) => {
    if (event.source !== window) return;
    const msg = event.data;
    if (!msg || msg.channel !== CHANNEL || msg.direction !== 'to-page') return;

    const reply = (payload) => {
      window.postMessage(
        {
          channel: CHANNEL,
          direction: 'from-page',
          requestId: msg.requestId,
          ...payload
        },
        '*'
      );
    };

    try {
      switch (msg.action) {
        case 'GET_STATE':
          reply({ ok: true, state: getCurrentState() });
          break;
        case 'GET_CLIP_PREVIEW':
          reply(await getClipPreview(msg.clipId));
          break;
        case 'AUTO_DOWNLOAD':
          reply(await runAutoDownload(msg.clipId, msg.options));
          break;
        case 'SAVE_CAPTURE':
          reply(await saveCaptureById(msg.captureId, msg.options));
          break;
        case 'CLEAR_CAPTURES':
          captures.length = 0;
          notifyPageState();
          reply({ ok: true, state: getCurrentState() });
          break;
        default:
          reply({ ok: false, error: `Unknown action: ${msg.action}` });
      }
    } catch (err) {
      reply({ ok: false, error: err && err.message ? err.message : String(err) });
    }
  });

  globalThis.__SUNO_DL_PAGE__ = {
    getCurrentState,
    getClipPreview,
    runAutoDownload,
    saveCaptureById,
    captures
  };
})();

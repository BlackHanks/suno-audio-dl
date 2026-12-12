(function (root) {
  'use strict';

  const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
  const MP4_BRAND_CHAR_RE = /^[\x20-\x7E]{4}$/;

  class UnsupportedEncodingError extends Error {
    constructor(encoding) {
      super(`Unsupported Mango encoding: ${encoding}`);
      this.name = 'UnsupportedEncodingError';
      this.encoding = encoding;
    }
  }

  class DecryptVerificationError extends Error {
    constructor(message) {
      super(message);
      this.name = 'DecryptVerificationError';
    }
  }

  function extractClipId(input) {
    if (!input || typeof input !== 'string') return null;
    const trimmed = input.trim();
    const match = trimmed.match(UUID_RE);
    return match ? match[0].toLowerCase() : null;
  }

  function sanitizeFilename(name, fallback = 'suno-audio') {
    const base = String(name || '')
      .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/[. ]+$/, '');
    const clean = base || fallback;
    return clean.slice(0, 120);
  }

  function readAscii(bytes, start, length) {
    let out = '';
    for (let i = 0; i < length; i++) {
      out += String.fromCharCode(bytes[start + i]);
    }
    return out;
  }

  function detectAudioContainer(input) {
    const bytes = input instanceof Uint8Array ? input : new Uint8Array(input || 0);
    if (bytes.byteLength < 12) {
      return { valid: false, ext: null, mime: null, brand: null };
    }

    // MP4 / M4A: [4-byte size]['ftyp'][4-byte brand]
    if (readAscii(bytes, 4, 4) === 'ftyp') {
      const brand = readAscii(bytes, 8, 4);
      if (MP4_BRAND_CHAR_RE.test(brand)) {
        return { valid: true, ext: 'm4a', mime: 'audio/mp4', brand };
      }
    }

    // WebM / Matroska: 1A 45 DF A3
    if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
      return { valid: true, ext: 'webm', mime: 'audio/webm', brand: 'ebml' };
    }

    // Ogg / Opus: "OggS"
    if (readAscii(bytes, 0, 4) === 'OggS') {
      return { valid: true, ext: 'ogg', mime: 'audio/ogg', brand: 'OggS' };
    }

    // WAV: "RIFF"...."WAVE"
    if (readAscii(bytes, 0, 4) === 'RIFF' && readAscii(bytes, 8, 4) === 'WAVE') {
      return { valid: true, ext: 'wav', mime: 'audio/wav', brand: 'WAVE' };
    }

    // FLAC: "fLaC"
    if (readAscii(bytes, 0, 4) === 'fLaC') {
      return { valid: true, ext: 'flac', mime: 'audio/flac', brand: 'fLaC' };
    }

    // MP3: ID3 tag or MPEG frame sync (0xFF 0xE0 mask == 0xE0)
    if (readAscii(bytes, 0, 3) === 'ID3') {
      return { valid: true, ext: 'mp3', mime: 'audio/mpeg', brand: 'ID3' };
    }
    if (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0 && (bytes[1] & 0x06) !== 0x00) {
      return { valid: true, ext: 'mp3', mime: 'audio/mpeg', brand: 'mpeg' };
    }

    return { valid: false, ext: null, mime: null, brand: null };
  }

  function base64ToBytes(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  }

  function isForbiddenUrl(url) {
    if (!url || typeof url !== 'string') return true;
    try {
      const u = new URL(url);
      return u.pathname === '/api/forbidden' || u.pathname.endsWith('/sil-100.mp3');
    } catch {
      return true;
    }
  }

  async function fetchClipMetadata(clipId, authHeader) {
    const headers = { Accept: 'application/json' };
    if (authHeader) {
      headers.Authorization = authHeader;
    }
    const resp = await fetch(`https://studio-api.prod.suno.com/api/clip/${encodeURIComponent(clipId)}`, {
      method: 'GET',
      headers
    });
    if (!resp.ok) {
      throw new Error(`Clip metadata failed: HTTP ${resp.status}`);
    }
    const data = await resp.json();
    return {
      id: data.id || clipId,
      title: data.title || '',
      displayName: data.display_name || '',
      audioUrl: data.audio_url || '',
      mediaUrls: Array.isArray(data.media_urls) ? data.media_urls : [],
      imageUrl: data.image_url || '',
      duration: data.metadata && typeof data.metadata.duration === 'number' ? data.metadata.duration : null
    };
  }

  function selectMediaCandidate(meta) {
    const mediaUrls = Array.isArray(meta.mediaUrls) ? meta.mediaUrls : [];

    // 1. Check explicitly unencrypted entries first
    const plainEntry = mediaUrls.find(
      (item) => item && item.url && !isForbiddenUrl(item.url) && !item.encoding && item.encrypted !== true
    );
    if (plainEntry) {
      return {
        url: plainEntry.url,
        encrypted: false,
        encoding: null,
        contentType: plainEntry.content_type || 'audio/mpeg'
      };
    }

    // 2. Check legacy audio_url if not forbidden
    if (meta.audioUrl && !isForbiddenUrl(meta.audioUrl)) {
      return {
        url: meta.audioUrl,
        encrypted: false,
        encoding: null,
        contentType: 'audio/mpeg'
      };
    }

    // 3. Pick progressive encrypted media_urls (prefer m4a-opus, then webm-opus, then first)
    const progressive = mediaUrls.filter((item) => item && item.url && item.delivery === 'progressive');
    const chosen =
      progressive.find((item) => item.content_type === 'm4a-opus') ||
      progressive.find((item) => item.content_type === 'webm-opus') ||
      progressive[0] ||
      mediaUrls.find((item) => item && item.url);

    if (!chosen) {
      throw new Error('No downloadable media URL found in clip metadata');
    }

    return {
      url: chosen.url,
      encrypted: Boolean(chosen.encoding || chosen.encrypted),
      encoding: chosen.encoding || '1.0.0',
      contentType: chosen.content_type || 'm4a-opus'
    };
  }

  async function fetchMangoRights(clipId, encoding, authHeader) {
    const headers = {
      'Content-Type': 'application/json'
    };
    if (authHeader) {
      headers.Authorization = authHeader;
    }
    const resp = await fetch('https://studio-api.prod.suno.com/api/mango/rights', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        content_params: {
          content_id: clipId,
          content_type: 'clip'
        },
        version: encoding || '1.0.0'
      })
    });
    if (!resp.ok) {
      const detail = await resp.text().catch(() => '');
      throw new Error(`Mango rights failed: HTTP ${resp.status} ${detail.slice(0, 120)}`);
    }
    const data = await resp.json();
    if (!data || !data.key || !data.iv) {
      throw new Error('Mango rights response missing key or iv');
    }
    return data;
  }

  async function decryptMangoV1(encryptedBytes, clipId, rights, authHeader) {
    const subtle = globalThis.crypto && globalThis.crypto.subtle;
    if (!subtle) {
      throw new Error('WebCrypto crypto.subtle is unavailable');
    }

    const enc = new TextEncoder();
    let userSecret = null;
    if (authHeader) {
      userSecret = authHeader.replace(/^Bearer\s+/i, '').trim();
    } else if (rights.glt) {
      userSecret = rights.glt;
    }

    if (!userSecret) {
      throw new Error('Missing both JWT and guest token (glt) for key unwrapping');
    }

    const kekDigest = await subtle.digest('SHA-256', enc.encode(userSecret));
    const kek = await subtle.importKey('raw', kekDigest, { name: 'AES-GCM' }, false, ['decrypt']);

    const unwrap = async (b64) => {
      const raw = base64ToBytes(b64);
      const unwrapped = await subtle.decrypt(
        {
          name: 'AES-GCM',
          iv: raw.subarray(0, 12),
          additionalData: enc.encode(clipId)
        },
        kek,
        raw.subarray(12)
      );
      return new Uint8Array(unwrapped);
    };

    const [rawKey, rawIv] = await Promise.all([unwrap(rights.key), unwrap(rights.iv)]);
    const aesKey = await subtle.importKey('raw', rawKey, { name: 'AES-CTR' }, false, ['decrypt']);
    const plainBuffer = await subtle.decrypt(
      {
        name: 'AES-CTR',
        counter: rawIv,
        length: 128
      },
      aesKey,
      encryptedBytes
    );

    const plainBytes = new Uint8Array(plainBuffer);
    const probe = detectAudioContainer(plainBytes);
    if (!probe.valid) {
      throw new DecryptVerificationError('Decrypted payload does not match any known audio container header');
    }

    return {
      bytes: plainBytes,
      container: probe
    };
  }

  async function downloadTier1Direct(clipId, authHeader, onProgress) {
    if (onProgress) onProgress('Fetching clip metadata...');
    const meta = await fetchClipMetadata(clipId, authHeader);
    const candidate = selectMediaCandidate(meta);

    if (candidate.encrypted && candidate.encoding && candidate.encoding !== '1.0.0') {
      throw new UnsupportedEncodingError(candidate.encoding);
    }

    if (onProgress) onProgress('Downloading audio stream...');
    const mediaResp = await fetch(candidate.url);
    if (!mediaResp.ok) {
      throw new Error(`Media download failed: HTTP ${mediaResp.status}`);
    }
    const rawBytes = new Uint8Array(await mediaResp.arrayBuffer());
    const directProbe = detectAudioContainer(rawBytes);

    // If server actually returned plaintext container
    if (directProbe.valid) {
      const baseName = sanitizeFilename(meta.title, clipId);
      return {
        bytes: rawBytes,
        ext: directProbe.ext,
        mime: directProbe.mime,
        filename: `${baseName}.${directProbe.ext}`,
        tier: 'tier1-plaintext',
        encoding: candidate.encoding || 'plain',
        title: meta.title || clipId,
        candidateUrl: candidate.url
      };
    }

    if (!candidate.encrypted) {
      throw new DecryptVerificationError('Unencrypted candidate returned unknown binary format');
    }

    if (onProgress) onProgress('Unwrapping Mango 1.0.0 key...');
    const rights = await fetchMangoRights(clipId, candidate.encoding, authHeader);

    // If user had a stale auth header that failed unwrap, retry once anonymously via glt if present
    let decrypted;
    try {
      decrypted = await decryptMangoV1(rawBytes, clipId, rights, authHeader);
    } catch (err) {
      if (authHeader && rights.glt) {
        const anonRights = await fetchMangoRights(clipId, candidate.encoding, null);
        decrypted = await decryptMangoV1(rawBytes, clipId, anonRights, null);
      } else {
        throw err;
      }
    }

    const baseName = sanitizeFilename(meta.title, clipId);
    return {
      bytes: decrypted.bytes,
      ext: decrypted.container.ext,
      mime: decrypted.container.mime,
      filename: `${baseName}.${decrypted.container.ext}`,
      tier: 'tier1-mango-v1',
      encoding: candidate.encoding || '1.0.0',
      title: meta.title || clipId,
      candidateUrl: candidate.url
    };
  }

  const api = {
    extractClipId,
    sanitizeFilename,
    detectAudioContainer,
    base64ToBytes,
    isForbiddenUrl,
    fetchClipMetadata,
    selectMediaCandidate,
    fetchMangoRights,
    decryptMangoV1,
    downloadTier1Direct,
    UnsupportedEncodingError,
    DecryptVerificationError
  };

  root.__SUNO_MANGO_CORE__ = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);

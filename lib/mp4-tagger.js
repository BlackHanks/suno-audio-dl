(function (root) {
  'use strict';

  const encoder = new TextEncoder();
  const CONTAINER_BOXES = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl']);

  function concatBytes(arrays) {
    let total = 0;
    for (const arr of arrays) {
      if (arr) total += arr.byteLength;
    }
    const out = new Uint8Array(total);
    let offset = 0;
    for (const arr of arrays) {
      if (!arr || arr.byteLength === 0) continue;
      out.set(arr, offset);
      offset += arr.byteLength;
    }
    return out;
  }

  function writeType(out, offset, typeStr) {
    for (let i = 0; i < 4; i++) {
      out[offset + i] = typeStr.charCodeAt(i) & 0xff;
    }
  }

  function readType(bytes, offset) {
    return String.fromCharCode(
      bytes[offset],
      bytes[offset + 1],
      bytes[offset + 2],
      bytes[offset + 3]
    );
  }

  function makeBox(typeStr, payload) {
    const body = payload || new Uint8Array(0);
    const size = 8 + body.byteLength;
    const out = new Uint8Array(size);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, size, false);
    writeType(out, 4, typeStr);
    if (body.byteLength > 0) {
      out.set(body, 8);
    }
    return out;
  }

  function makeDataAtom(dataType, payloadBytes) {
    const body = payloadBytes || new Uint8Array(0);
    const size = 16 + body.byteLength;
    const out = new Uint8Array(size);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, size, false);
    writeType(out, 4, 'data');
    dv.setUint32(8, dataType >>> 0, false);
    dv.setUint32(12, 0, false);
    if (body.byteLength > 0) {
      out.set(body, 16);
    }
    return out;
  }

  function makeTextIlstItem(fourcc, text) {
    const clean = text === undefined || text === null ? '' : String(text).trim();
    if (!clean) return null;
    const utf8 = encoder.encode(clean);
    return makeBox(fourcc, makeDataAtom(1, utf8));
  }

  function makeCoverIlstItem(coverBytes) {
    if (!coverBytes || coverBytes.byteLength < 12) return null;
    const bytes = coverBytes instanceof Uint8Array ? coverBytes : new Uint8Array(coverBytes);
    let dataType = null;
    if (bytes[0] === 0xff && bytes[1] === 0xd8) {
      dataType = 13; // JPEG
    } else if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
      dataType = 14; // PNG
    }
    if (dataType === null) return null;
    return makeBox('covr', makeDataAtom(dataType, bytes));
  }

  function buildHdlrBox() {
    // 25-byte payload -> 33-byte hdlr box: version/flags(4) + pre_defined(4) + 'mdir' + 'appl' + reserved(8) + null(1)
    const payload = new Uint8Array(25);
    writeType(payload, 8, 'mdir');
    writeType(payload, 12, 'appl');
    return makeBox('hdlr', payload);
  }

  function buildUdtaBox(tags) {
    const items = [];
    const pushItem = (item) => {
      if (item) items.push(item);
    };

    pushItem(makeTextIlstItem('\xA9nam', tags.title));
    pushItem(makeTextIlstItem('\xA9ART', tags.artist));
    pushItem(makeTextIlstItem('aART', tags.albumArtist || tags.artist));
    pushItem(makeTextIlstItem('\xA9alb', tags.album));
    pushItem(makeTextIlstItem('\xA9day', tags.year));
    pushItem(makeTextIlstItem('\xA9gen', tags.genre));
    pushItem(makeTextIlstItem('\xA9lyr', tags.lyrics));
    pushItem(makeTextIlstItem('\xA9too', tags.encoder || 'Suno Audio DL'));
    pushItem(makeCoverIlstItem(tags.coverBytes));

    if (items.length === 0) return null;

    const ilst = makeBox('ilst', concatBytes(items));
    const hdlr = buildHdlrBox();
    const metaHeader = new Uint8Array(4); // version=0, flags=0
    const meta = makeBox('meta', concatBytes([metaHeader, hdlr, ilst]));
    return makeBox('udta', meta);
  }

  function findBoxes(bytes, start, end) {
    const boxes = [];
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let pos = start;
    while (pos + 8 <= end) {
      const rawSize = dv.getUint32(pos, false);
      const type = readType(bytes, pos + 4);
      let headerSize = 8;
      let size = rawSize;

      if (rawSize === 1) {
        if (pos + 16 > end) break;
        size = Number(dv.getBigUint64(pos + 8, false));
        headerSize = 16;
      } else if (rawSize === 0) {
        size = end - pos;
      }

      if (size < headerSize || pos + size > end) break;
      boxes.push({
        type,
        start: pos,
        end: pos + size,
        headerSize,
        size
      });
      pos += size;
    }
    return boxes;
  }

  function shiftChunkOffsetsInPlace(moovBytes, oldMoovEnd, delta) {
    if (!delta) return;
    const dv = new DataView(moovBytes.buffer, moovBytes.byteOffset, moovBytes.byteLength);
    const bigOldEnd = BigInt(oldMoovEnd);
    const bigDelta = BigInt(delta);

    function walk(start, end) {
      const children = findBoxes(moovBytes, start, end);
      for (const box of children) {
        const payloadStart = box.start + box.headerSize;
        if (CONTAINER_BOXES.has(box.type)) {
          walk(payloadStart, box.end);
        } else if (box.type === 'stco') {
          if (payloadStart + 8 <= box.end) {
            const count = dv.getUint32(payloadStart + 4, false);
            for (let i = 0; i < count; i++) {
              const offPos = payloadStart + 8 + i * 4;
              if (offPos + 4 > box.end) break;
              const val = dv.getUint32(offPos, false);
              if (val >= oldMoovEnd) {
                dv.setUint32(offPos, val + delta, false);
              }
            }
          }
        } else if (box.type === 'co64') {
          if (payloadStart + 8 <= box.end) {
            const count = dv.getUint32(payloadStart + 4, false);
            for (let i = 0; i < count; i++) {
              const offPos = payloadStart + 8 + i * 8;
              if (offPos + 8 > box.end) break;
              const val = dv.getBigUint64(offPos, false);
              if (val >= bigOldEnd) {
                dv.setBigUint64(offPos, val + bigDelta, false);
              }
            }
          }
        }
      }
    }

    walk(8, moovBytes.byteLength);
  }

  function embedMp4Metadata(inputBytes, tags) {
    const mp4Bytes = inputBytes instanceof Uint8Array ? inputBytes : new Uint8Array(inputBytes || 0);
    if (mp4Bytes.byteLength < 16 || readType(mp4Bytes, 4) !== 'ftyp') {
      return mp4Bytes;
    }

    const topBoxes = findBoxes(mp4Bytes, 0, mp4Bytes.byteLength);
    const moov = topBoxes.find((b) => b.type === 'moov');
    if (!moov) {
      return mp4Bytes;
    }

    const udta = buildUdtaBox(tags || {});
    if (!udta) {
      return mp4Bytes;
    }

    const moovChildren = findBoxes(mp4Bytes, moov.start + moov.headerSize, moov.end);
    const keptParts = [];
    for (const child of moovChildren) {
      if (child.type !== 'udta') {
        keptParts.push(mp4Bytes.subarray(child.start, child.end));
      }
    }
    keptParts.push(udta);

    const newMoov = makeBox('moov', concatBytes(keptParts));
    const delta = newMoov.byteLength - moov.size;
    if (delta !== 0) {
      shiftChunkOffsetsInPlace(newMoov, moov.end, delta);
    }

    return concatBytes([
      mp4Bytes.subarray(0, moov.start),
      newMoov,
      mp4Bytes.subarray(moov.end)
    ]);
  }

  const api = {
    embedMp4Metadata
  };

  root.__SUNO_MP4_TAGGER__ = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);

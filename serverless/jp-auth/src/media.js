/* 上传落盘后的容器检查：mkv 拒收；mp4 索引位置兜底。
   入口只负责调用，具体判断放这里，避免主文件继续变长。 */

/* Matroska（mkv）与 WebM 都以 EBML 开头，DocType 里能分开；
   浏览器放不了 mkv，WebM 是支持的，所以只拒前者。 */
export async function isMatroska(env, key) {
  try {
    const head = await env.SONG_R2.get(key, { range: { offset: 0, length: 64 } });
    if (!head) return false;
    const b = new Uint8Array(await head.arrayBuffer());
    if (!(b.length >= 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3)) return false;
    return new TextDecoder().decode(b).indexOf('webm') < 0;
  } catch (e) {
    return false;
  }
}

/* 前 256 KB 里 moov 排在 mdat 前面才算 faststart。只用于 mp4/mov/m4a；
   浏览器要拿到 moov 才能起播，索引在末尾时得先下完整个文件。 */
export function isFaststartHead(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let off = 0;
  while (off + 8 <= bytes.length) {
    let size = dv.getUint32(off);
    const type = String.fromCharCode(bytes[off + 4], bytes[off + 5], bytes[off + 6], bytes[off + 7]);
    if (type === 'moov') return true;
    if (type === 'mdat') return false;
    let hdr = 8;
    if (size === 1) {
      if (off + 16 > bytes.length) break;
      size = Number(dv.getBigUint64(off + 8));
      hdr = 16;
    } else if (size === 0) {
      break;
    }
    if (size < hdr) break;
    off += size;
  }
  return false;
}

export async function needsFaststartFix(env, key) {
  if (!/\.(mp4|mov|m4a)$/i.test(key)) return false;
  try {
    const head = await env.SONG_R2.get(key, { range: { offset: 0, length: 262144 } });
    if (!head) return false;
    return !isFaststartHead(new Uint8Array(await head.arrayBuffer()));
  } catch (e) {
    return false;
  }
}

// 브라우저 안에서 사진/동영상 용량 줄이기
// - 사진: Canvas 로 리사이즈 후 JPEG/WebP 재인코딩
// - 동영상: WebCodecs(하드웨어 인코더) + Mediabunny 로 H.264 MP4 재인코딩
// 서버로 업로드하지 않고 기기 안에서만 처리합니다.

export const PRESETS = {
  original: { image: { enabled: false }, video: { enabled: false } },
  balanced: {
    image: { enabled: true, maxSide: 2560, quality: 0.82, format: 'image/jpeg' },
    video: { enabled: true, shortSide: 1080, quality: 'medium' },
  },
  small: {
    image: { enabled: true, maxSide: 1920, quality: 0.7, format: 'image/jpeg' },
    video: { enabled: true, shortSide: 720, quality: 'low' },
  },
};

export function isImage(file) {
  return file.type.startsWith('image/') || /\.(jpe?g|png|webp|heic|heif|bmp|avif)$/i.test(file.name);
}
export function isVideo(file) {
  return file.type.startsWith('video/') || /\.(mp4|mov|m4v|webm|mkv|3gp)$/i.test(file.name);
}

function replaceExt(name, ext) {
  const i = name.lastIndexOf('.');
  return (i > 0 ? name.slice(0, i) : name) + ext;
}

export function canCompressVideo() {
  return typeof window.VideoEncoder === 'function' && typeof window.VideoDecoder === 'function';
}

/**
 * 사진 압축. 실패하거나 오히려 커지면 원본을 돌려줍니다.
 * @returns {Promise<{file: File, note?: string}>}
 */
export async function compressImage(file, opt) {
  if (/gif|svg/i.test(file.type)) return { file, note: '움직이는 이미지/벡터는 원본 유지' };

  let bitmap;
  try {
    // imageOrientation: 'from-image' → EXIF 회전 정보 반영
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    try {
      bitmap = await loadViaImgTag(file);
    } catch {
      return { file, note: '이 브라우저에서 열 수 없는 형식 → 원본 전송' };
    }
  }

  const { width: w, height: h } = bitmap;
  const scale = opt.maxSide ? Math.min(1, opt.maxSide / Math.max(w, h)) : 1;
  const tw = Math.max(1, Math.round(w * scale));
  const th = Math.max(1, Math.round(h * scale));

  const canvas = typeof OffscreenCanvas === 'function'
    ? new OffscreenCanvas(tw, th)
    : Object.assign(document.createElement('canvas'), { width: tw, height: th });
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  if (opt.format === 'image/jpeg') {
    ctx.fillStyle = '#fff'; // 투명 PNG → JPEG 시 검은 배경 방지
    ctx.fillRect(0, 0, tw, th);
  }
  ctx.drawImage(bitmap, 0, 0, tw, th);
  bitmap.close?.();

  let blob = canvas.convertToBlob
    ? await canvas.convertToBlob({ type: opt.format, quality: opt.quality })
    : await new Promise((r) => canvas.toBlob(r, opt.format, opt.quality));

  // 일부 브라우저(구형 Safari)는 WebP 인코딩 미지원 → PNG 로 나옴. 그럴 땐 JPEG 로 다시.
  if (blob && blob.type !== opt.format && opt.format !== 'image/jpeg') {
    return compressImage(file, { ...opt, format: 'image/jpeg' });
  }
  if (!blob || blob.size >= file.size) return { file, note: '이미 충분히 작음 → 원본 유지' };

  const ext = opt.format === 'image/webp' ? '.webp' : '.jpg';
  return {
    file: new File([blob], replaceExt(file.name, ext), { type: blob.type, lastModified: file.lastModified }),
  };
}

function loadViaImgTag(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = (e) => { URL.revokeObjectURL(url); reject(e); };
    img.src = url;
  });
}

let mediabunnyPromise;
function loadMediabunny() {
  // 약 750KB 라이브러리 → 동영상 압축을 실제로 할 때만 불러옴
  mediabunnyPromise ??= import('../vendor/mediabunny.min.mjs');
  return mediabunnyPromise;
}

/**
 * 동영상 압축 (H.264 MP4). 실패하면 원본을 돌려줍니다.
 * @param {(p:number)=>void} onProgress 0~1
 * @param {{cancelled:boolean, cancel?:()=>void}} control
 */
export async function compressVideo(file, opt, onProgress, control = {}) {
  if (!canCompressVideo()) return { file, note: '이 브라우저는 동영상 압축 미지원 (WebCodecs 필요) → 원본 전송' };

  const mb = await loadMediabunny();
  const input = new mb.Input({ source: new mb.BlobSource(file), formats: mb.ALL_FORMATS });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) return { file, note: '영상 트랙 없음 → 원본 전송' };

    const dw = await track.getDisplayWidth();
    const dh = await track.getDisplayHeight();
    const scale = opt.shortSide ? Math.min(1, opt.shortSide / Math.min(dw, dh)) : 1;
    const even = (n) => Math.max(2, Math.round(n / 2) * 2);

    const quality = { high: mb.QUALITY_HIGH, medium: mb.QUALITY_MEDIUM, low: mb.QUALITY_LOW }[opt.quality] ?? mb.QUALITY_MEDIUM;

    const output = new mb.Output({
      format: new mb.Mp4OutputFormat({ fastStart: 'in-memory' }),
      target: new mb.BufferTarget(),
    });

    const conversion = await mb.Conversion.init({
      input,
      output,
      showWarnings: false,
      video: {
        width: even(dw * scale),
        height: even(dh * scale),
        fit: 'fill',
        codec: 'avc',
        quality,
        forceTranscode: true,
      },
      // 오디오는 가능하면 그대로 복사 (AAC 등), 안 되면 AAC 로 재인코딩
    });

    // 오디오/영상 트랙이 하나라도 버려지면 → 원본을 보내는 게 안전
    const lost = conversion.discardedTracks.filter((d) => d.reason !== 'discarded_by_user');
    if (!conversion.isValid || lost.length) {
      const why = lost.map((d) => d.reason).join(', ') || 'invalid';
      return { file, note: `이 기기에서 해당 코덱 처리 불가(${why}) → 원본 전송` };
    }

    conversion.onProgress = (p) => onProgress?.(p);
    control.cancel = () => conversion.cancel();
    if (control.cancelled) await conversion.cancel();
    await conversion.execute();

    const buf = output.target.buffer;
    if (!buf || buf.byteLength >= file.size) return { file, note: '압축해도 더 작아지지 않음 → 원본 유지' };

    return {
      file: new File([buf], replaceExt(file.name, '.mp4'), { type: 'video/mp4', lastModified: file.lastModified }),
    };
  } catch (e) {
    if (control.cancelled) throw e;
    console.warn('video compression failed', e);
    return { file, note: `동영상 압축 실패(${e?.message ?? e}) → 원본 전송` };
  } finally {
    input.dispose?.();
  }
}

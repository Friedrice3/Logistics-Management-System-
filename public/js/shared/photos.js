import { ApiError } from './api.js';

export const MAX_PHOTO_BYTES = 2 * 1024 * 1024;
export const TARGET_PHOTO_BYTES = Math.floor(1.5 * 1024 * 1024);
export const MAX_PHOTO_DIMENSION = 1600;
export const PHOTO_KIND_LABELS = {
  delivery: '簽收照片',
  damage: '損壞舉證',
  return: '退件舉證',
};
const SUPPORTED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

export function fitDimensions(width, height, maxDimension = MAX_PHOTO_DIMENSION) {
  const safeW = Number(width);
  const safeH = Number(height);
  if (!Number.isFinite(safeW) || !Number.isFinite(safeH) || safeW <= 0 || safeH <= 0) {
    return { width: 0, height: 0 };
  }
  const longest = Math.max(safeW, safeH);
  if (longest <= maxDimension) {
    return { width: Math.round(safeW), height: Math.round(safeH) };
  }
  const scale = maxDimension / longest;
  return {
    width: Math.max(1, Math.round(safeW * scale)),
    height: Math.max(1, Math.round(safeH * scale)),
  };
}

export function formatPhotoSize(bytes) {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value < 0) return '';
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${Math.round(value / 1024)} KB`;
  return `${(value / (1024 * 1024)).toFixed(2)} MB`;
}

function loadImageElement(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new ApiError('無法讀取圖片，請確認檔案為有效圖片。'));
    };
    img.src = url;
  });
}

function canvasToBlob(canvas, type, quality) {
  return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), type, quality));
}

export async function preparePhotoBlob(file) {
  if (!file || typeof file.size !== 'number') {
    throw new ApiError('請選擇要上傳的圖片檔案。');
  }
  if (file.type && !file.type.startsWith('image/')) {
    throw new ApiError('僅支援圖片檔案（JPEG、PNG 或 WebP）。');
  }
  if (SUPPORTED_MIME_TYPES.has(file.type) && file.size > 0 && file.size <= TARGET_PHOTO_BYTES) {
    return { blob: file, mimeType: file.type, compressed: false };
  }

  let bitmap = null;
  let source;
  let width;
  let height;
  if (typeof createImageBitmap === 'function') {
    try {
      bitmap = await createImageBitmap(file);
      source = bitmap;
      width = bitmap.width;
      height = bitmap.height;
    } catch {
      bitmap = null;
    }
  }
  if (!source) {
    const img = await loadImageElement(file);
    source = img;
    width = img.naturalWidth || img.width;
    height = img.naturalHeight || img.height;
  }

  try {
    const target = fitDimensions(width, height, MAX_PHOTO_DIMENSION);
    if (!target.width || !target.height) {
      throw new ApiError('無法解析圖片尺寸，請改用其他圖片。');
    }
    const canvas = document.createElement('canvas');
    canvas.width = target.width;
    canvas.height = target.height;
    const context = canvas.getContext('2d');
    if (!context) throw new ApiError('瀏覽器不支援圖片壓縮，請選擇小於 2 MB 的圖片。');
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, target.width, target.height);
    context.drawImage(source, 0, 0, target.width, target.height);

    const attempts = [
      ['image/webp', 0.84],
      ['image/webp', 0.7],
      ['image/jpeg', 0.84],
      ['image/jpeg', 0.7],
      ['image/jpeg', 0.56],
    ];
    let bestBlob = null;
    for (const [mimeType, quality] of attempts) {
      const candidate = await canvasToBlob(canvas, mimeType, quality);
      if (!candidate || !SUPPORTED_MIME_TYPES.has(candidate.type)) continue;
      if (!bestBlob || candidate.size < bestBlob.size) bestBlob = candidate;
      if (candidate.size <= TARGET_PHOTO_BYTES) {
        return { blob: candidate, mimeType: candidate.type, compressed: true };
      }
    }
    if (bestBlob && bestBlob.size <= MAX_PHOTO_BYTES) {
      return { blob: bestBlob, mimeType: bestBlob.type, compressed: true };
    }
    throw new ApiError('圖片壓縮後仍超過 2 MB，請選擇較小的圖片。');
  } finally {
    bitmap?.close?.();
  }
}

export async function uploadOrderPhotoFile(orderId, kind, file, { timeoutMs = 30000 } = {}) {
  const { blob, mimeType } = await preparePhotoBlob(file);
  let response;
  try {
    response = await fetch(
      `/api/orders/${encodeURIComponent(orderId)}/photos?kind=${encodeURIComponent(kind)}`,
      {
        method: 'POST',
        credentials: 'same-origin',
        signal: AbortSignal.timeout(timeoutMs),
        headers: { 'Content-Type': mimeType },
        body: blob,
      },
    );
  } catch (error) {
    const message =
      error.name === 'TimeoutError'
        ? '照片上傳逾時，請稍後再試。'
        : '無法上傳照片，請檢查網絡後再試。';
    throw new ApiError(message);
  }

  const data = await response.json().catch(() => null);
  if (!response.ok) {
    throw new ApiError(data?.error || '照片上傳失敗，請稍後再試。', response.status);
  }
  if (!data?.photo) {
    throw new ApiError('服務回應異常，請重新整理後再試。');
  }
  return data.photo;
}

export function createPhotoPicker({
  input,
  previewWrap,
  previewImg,
  previewMeta,
  clearButton,
  onError,
}) {
  let selectedFile = null;
  let previewUrl = '';

  function revoke() {
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      previewUrl = '';
    }
  }

  function reset() {
    selectedFile = null;
    revoke();
    input.value = '';
    previewImg.removeAttribute('src');
    previewMeta.textContent = '';
    previewWrap.hidden = true;
  }

  input.addEventListener('change', () => {
    const file = input.files?.[0] || null;
    if (!file) {
      reset();
      return;
    }
    if (file.type && !file.type.startsWith('image/')) {
      reset();
      onError?.('請選擇 JPEG、PNG 或 WebP 圖片檔案。');
      return;
    }
    selectedFile = file;
    revoke();
    previewUrl = URL.createObjectURL(file);
    previewImg.src = previewUrl;
    const sizeText = formatPhotoSize(file.size);
    const note = file.size > TARGET_PHOTO_BYTES ? `${sizeText} · 上傳時自動壓縮` : `${sizeText}`;
    previewMeta.textContent = `${file.name}（${note}）`;
    previewWrap.hidden = false;
  });

  clearButton.addEventListener('click', reset);

  return {
    getFile: () => selectedFile,
    reset,
    setDisabled(disabled) {
      input.disabled = disabled;
      clearButton.disabled = disabled;
    },
  };
}

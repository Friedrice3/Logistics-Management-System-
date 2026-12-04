export const MAX_PHOTO_BYTES = 2 * 1024 * 1024;
export const ALLOWED_PHOTO_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
export const MIME_EXTENSIONS = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

const DEFAULT_BUCKET = 'order-photos';
const STORAGE_TIMEOUT_MS = 15000;

export function detectImageMimeType(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

function encodeObjectPath(objectPath) {
  return String(objectPath)
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

function resolveSupabaseBaseUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('SUPABASE_URL must be a valid URL.');
  }
  const isLocal = ['127.0.0.1', 'localhost'].includes(parsed.hostname);
  if (parsed.protocol !== 'https:' && !(isLocal && parsed.protocol === 'http:')) {
    throw new Error('SUPABASE_URL must use https:// (http:// is allowed only for localhost).');
  }
  if (parsed.username || parsed.password) {
    throw new Error('SUPABASE_URL must not contain credentials.');
  }
  return rawUrl.replace(/\/+$/, '');
}

export function createPhotoStorage(env = process.env, fetchImpl = fetch) {
  const rawUrl = (env.SUPABASE_URL || '').trim();
  const serviceKey = (env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const bucket = (env.ORDER_PHOTOS_BUCKET || DEFAULT_BUCKET).trim();

  // Treat placeholder URL from .env.example with empty key as intentionally unconfigured.
  const isPlaceholderUrl = /^https:\/\/YOUR_[A-Z_]+\.supabase\.co\/?$/i.test(rawUrl);
  if ((!rawUrl || isPlaceholderUrl) && !serviceKey) {
    return null;
  }
  if (!rawUrl || isPlaceholderUrl || !serviceKey) {
    throw new Error('Set both SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY for order photos.');
  }
  if (!/^[a-z0-9][a-z0-9._-]{0,62}$/.test(bucket)) {
    throw new Error('ORDER_PHOTOS_BUCKET contains invalid characters.');
  }

  const baseUrl = resolveSupabaseBaseUrl(rawUrl);
  const objectUrl = (objectPath) =>
    `${baseUrl}/storage/v1/object/${encodeURIComponent(bucket)}/${encodeObjectPath(objectPath)}`;
  // New Supabase secret keys (sb_secret_*) are opaque and must be sent via apikey only;
  // legacy JWT service_role keys use both apikey and Authorization: Bearer.
  const isOpaqueSecretKey = serviceKey.startsWith('sb_secret_');
  const authHeaders = isOpaqueSecretKey
    ? { apikey: serviceKey }
    : { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` };

  return {
    async upload(objectPath, buffer, mimeType) {
      const response = await fetchImpl(objectUrl(objectPath), {
        method: 'POST',
        headers: {
          ...authHeaders,
          'Content-Type': mimeType,
          'x-upsert': 'false',
        },
        body: buffer,
        signal: AbortSignal.timeout(STORAGE_TIMEOUT_MS),
      });
      if (!response.ok) {
        const error = new Error(`Storage upload failed (${response.status})`);
        error.code = `STORAGE_UPLOAD_FAILED_${response.status}`;
        throw error;
      }
    },

    async download(objectPath) {
      const response = await fetchImpl(objectUrl(objectPath), {
        method: 'GET',
        headers: authHeaders,
        signal: AbortSignal.timeout(STORAGE_TIMEOUT_MS),
      });
      if (response.status === 404) return null;
      if (!response.ok) {
        const error = new Error(`Storage download failed (${response.status})`);
        error.code = `STORAGE_DOWNLOAD_FAILED_${response.status}`;
        throw error;
      }
      const buffer = Buffer.from(await response.arrayBuffer());
      const mimeType = response.headers.get('content-type')?.split(';')[0]?.trim() || '';
      return { buffer, mimeType };
    },

    async remove(objectPath) {
      const response = await fetchImpl(objectUrl(objectPath), {
        method: 'DELETE',
        headers: authHeaders,
        signal: AbortSignal.timeout(STORAGE_TIMEOUT_MS),
      });
      if (!response.ok && response.status !== 404) {
        const error = new Error(`Storage delete failed (${response.status})`);
        error.code = `STORAGE_DELETE_FAILED_${response.status}`;
        throw error;
      }
    },
  };
}

export function createMemoryPhotoStorage() {
  const objects = new Map();
  return {
    objects,
    async upload(objectPath, buffer, mimeType) {
      objects.set(objectPath, { buffer: Buffer.from(buffer), mimeType });
    },
    async download(objectPath) {
      const item = objects.get(objectPath);
      return item ? { buffer: Buffer.from(item.buffer), mimeType: item.mimeType } : null;
    },
    async remove(objectPath) {
      objects.delete(objectPath);
    },
  };
}

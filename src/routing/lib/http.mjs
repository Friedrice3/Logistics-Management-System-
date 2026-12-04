const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export class HttpError extends Error {
  constructor(message, { status = 0, url = '', body = '' } = {}) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.url = url;
    this.body = body;
  }
}

export async function fetchWithTimeout(url, { timeoutMs = 15000, ...init } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal, redirect: 'follow' });
  } catch (error) {
    if (error?.name === 'AbortError') {
      throw new HttpError(`請求逾時（${timeoutMs} 毫秒）：${url}`, { url });
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 取得 JSON，遇到 429/5xx 會自動重試。
 * 失敗時拋出 HttpError，並盡量附上伺服器回應內容方便除錯。
 */
export async function fetchJson(
  url,
  { timeoutMs = 15000, retries = 1, retryDelayMs = 500, ...init } = {},
) {
  let lastError;

  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const response = await fetchWithTimeout(url, { timeoutMs, ...init });
      const text = await response.text();

      if (!response.ok) {
        const error = new HttpError(`HTTP ${response.status}（${url}）`, {
          status: response.status,
          url,
          body: text.slice(0, 600),
        });
        if (response.status === 429 || response.status >= 500) {
          lastError = error;
          if (attempt === retries) break;
          await sleep(retryDelayMs * 2 ** attempt);
          continue;
        }
        throw error;
      }

      try {
        return JSON.parse(text);
      } catch {
        throw new HttpError(`回應不是有效 JSON（${url}）`, {
          status: response.status,
          url,
          body: text.slice(0, 300),
        });
      }
    } catch (error) {
      if (
        error instanceof HttpError &&
        error.status &&
        error.status < 500 &&
        error.status !== 429
      ) {
        throw error;
      }
      lastError = error;
      if (attempt === retries) break;
      await sleep(retryDelayMs * 2 ** attempt);
    }
  }

  throw lastError ?? new HttpError(`請求失敗：${url}`, { url });
}

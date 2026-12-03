export class ApiError extends Error {
  constructor(message, status = 0) {
    super(message);
    this.status = status;
  }
}

// All API requests use the same origin; session cookies stay HttpOnly.
export async function request(path, { method = 'GET', body, timeoutMs = 15000 } = {}) {
  let response;

  try {
    response = await fetch(path, {
      method,
      credentials: 'same-origin',
      signal: AbortSignal.timeout(timeoutMs),
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (error) {
    const message =
      error.name === 'TimeoutError' ? '連線逾時，請稍後再試。' : '無法連接服務，請檢查網絡後再試。';
    throw new ApiError(message);
  }

  const data = await response.json().catch(() => null);

  if (!response.ok) {
    throw new ApiError(data?.error || '服務暫時無法使用，請稍後再試。', response.status);
  }

  if (!data) {
    throw new ApiError('服務回應異常，請重新整理後再試。');
  }

  return data;
}

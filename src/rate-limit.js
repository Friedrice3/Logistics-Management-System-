const DEFAULT_WINDOW_MS = 15 * 60 * 1000;
const DEFAULT_MAX_ENTRIES = 5000;

// Expired entries are removed on every request. Once the bounded map is full,
// unknown source IPs are rejected instead of evicting somebody else's limit.
export function createFixedWindowLimiter({
  maximum,
  windowMs = DEFAULT_WINDOW_MS,
  maxEntries = DEFAULT_MAX_ENTRIES,
  now = Date.now,
  message,
  shouldCount = () => true,
  keyGenerator = (request) => request.ip,
}) {
  const attempts = new Map();

  return (request, response, next) => {
    const timestamp = now();
    for (const [key, entry] of attempts) {
      if (entry.expiresAt <= timestamp) attempts.delete(key);
    }

    const key = keyGenerator(request);
    let entry = attempts.get(key);
    if (!entry && attempts.size >= maxEntries) {
      response.set('Retry-After', String(Math.ceil(windowMs / 1000)));
      return response.status(429).json({ error: message });
    }

    entry ||= { count: 0, expiresAt: timestamp + windowMs };
    if (entry.count >= maximum) {
      response.set('Retry-After', String(Math.ceil((entry.expiresAt - timestamp) / 1000)));
      return response.status(429).json({ error: message });
    }

    // Reserve capacity before awaiting the database to limit concurrent work too.
    entry.count += 1;
    attempts.set(key, entry);
    response.on('finish', () => {
      if (!shouldCount(response.statusCode)) entry.count = Math.max(0, entry.count - 1);
    });
    next();
  };
}

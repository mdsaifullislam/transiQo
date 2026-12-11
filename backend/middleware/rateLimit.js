// Small in-memory fixed-window rate limiter for auth endpoints (#5).
// No new dependency. Limits are per client IP, per limiter instance.
// NOTE: state is per-process — behind multiple instances / a proxy this
// needs a shared store (e.g. Redis) and a correctly configured
// `trust proxy` so req.ip is the real client, not the proxy.
//
// The key map is strictly bounded (second-pass review): an attacker
// rotating source IPs cannot grow it without limit or force a
// full-map scan per request. Expired entries are swept at most once
// per PRUNE_INTERVAL_MS, and inserting a new key into a full map
// evicts least-recently-used entries (Map iteration order, refreshed
// on each hit) — O(1) amortised per request. Trade-off of any bounded
// in-memory limiter: under a >maxKeys rotation flood the oldest idle
// buckets are forgotten and those clients get a fresh budget; active
// buckets are kept by the LRU refresh. IPv6 clients are keyed by
// their /64 so one allocation cannot mint unlimited buckets.

const DEFAULT_MAX_KEYS = 10000;
const PRUNE_INTERVAL_MS = 60 * 1000;

// Normalise a client address into a bucket key. IPv4 (including
// IPv4-mapped IPv6) keys as-is; IPv6 keys by its first 64 bits.
const normalizeKey = (raw) => {
  if (typeof raw !== "string" || raw.length === 0) return "unknown";
  let ip = raw.trim().toLowerCase();
  // Strip brackets / zone id if present.
  if (ip.startsWith("[")) ip = ip.slice(1, ip.indexOf("]"));
  const zoneIndex = ip.indexOf("%");
  if (zoneIndex !== -1) ip = ip.slice(0, zoneIndex);

  if (!ip.includes(":")) return ip; // IPv4

  // IPv4-mapped IPv6, e.g. ::ffff:192.0.2.1
  const mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return mapped[1];

  // Expand :: compression into 8 hextets, then keep the /64 prefix.
  const [head, tail] = ip.split("::");
  const headParts = head ? head.split(":").filter(Boolean) : [];
  const tailParts =
    tail === undefined ? [] : tail.split(":").filter(Boolean);
  let parts;
  if (tail === undefined) {
    parts = headParts;
  } else {
    const missing = 8 - headParts.length - tailParts.length;
    if (missing < 0) return ip; // malformed; key verbatim (still bounded)
    parts = [...headParts, ...Array(missing).fill("0"), ...tailParts];
  }
  if (parts.length !== 8 || parts.some((p) => !/^[0-9a-f]{1,4}$/.test(p))) {
    return ip;
  }
  const prefix = parts
    .slice(0, 4)
    .map((p) => p.padStart(4, "0"))
    .join(":");
  return `${prefix}::/64`;
};

const createRateLimiter = ({
  windowMs = 15 * 60 * 1000,
  max = 30,
  maxKeys = DEFAULT_MAX_KEYS,
  skipSuccessfulRequests = false,
  message = "Too many attempts. Please try again later.",
} = {}) => {
  const hits = new Map(); // key -> { count, resetAt }, LRU-ordered
  let lastPruneAt = 0;

  // Full sweep of expired entries, at most once per interval so the
  // cost is amortised instead of paid on every request once the map
  // is large. Per-key expiry is still checked on every access, so a
  // delayed sweep never extends anyone's window.
  const pruneExpired = (now) => {
    if (now - lastPruneAt < PRUNE_INTERVAL_MS) return;
    lastPruneAt = now;
    for (const [key, entry] of hits) {
      if (entry.resetAt <= now) hits.delete(key);
    }
  };

  // Make room for one new key: evict least-recently-used entries.
  // Each eviction is paid for by the insert that caused it, so this
  // stays O(1) amortised even under rotating-IP floods.
  const evictUntilRoom = () => {
    while (hits.size >= maxKeys) {
      const oldest = hits.keys().next();
      if (oldest.done) break;
      hits.delete(oldest.value);
    }
  };

  return (req, res, next) => {
    const now = Date.now();
    pruneExpired(now);
    const key = normalizeKey(req.ip || req.socket?.remoteAddress);
    let entry = hits.get(key);
    if (!entry || entry.resetAt <= now) {
      if (!entry) evictUntilRoom();
      entry = { count: 0, resetAt: now + windowMs };
    }
    // Refresh LRU position so actively-limited clients are the last
    // to be evicted when the map is full.
    hits.delete(key);
    hits.set(key, entry);
    entry.count += 1;

    if (skipSuccessfulRequests) {
      // Only failed attempts should burn the budget (login throttling
      // must not lock out a user who eventually signs in correctly).
      res.on("finish", () => {
        if (res.statusCode < 400 && entry.count > 0) entry.count -= 1;
      });
    }

    const retryAfter = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
    res.set("RateLimit-Limit", String(max));
    res.set("RateLimit-Remaining", String(Math.max(0, max - entry.count)));
    res.set("RateLimit-Reset", String(retryAfter));

    if (entry.count > max) {
      res.set("Retry-After", String(retryAfter));
      return res.status(429).json({ message });
    }
    return next();
  };
};

// Login: 20 failed attempts / 15 min / IP.
const loginLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 20,
  skipSuccessfulRequests: true,
  message: "Too many failed login attempts. Please try again later.",
});

// Registration: 10 accounts / hour / IP (all attempts count).
const registerLimiter = createRateLimiter({
  windowMs: 60 * 60 * 1000,
  max: 10,
  message: "Too many registration attempts. Please try again later.",
});

module.exports = {
  createRateLimiter,
  loginLimiter,
  registerLimiter,
  normalizeKey,
};

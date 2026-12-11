// Small in-memory fixed-window rate limiter for auth endpoints (#5).
// No new dependency. Limits are per client IP, per limiter instance.
// NOTE: state is per-process — behind multiple instances / a proxy this
// needs a shared store (e.g. Redis) and a correctly configured
// `trust proxy` so req.ip is the real client, not the proxy.
const createRateLimiter = ({
  windowMs = 15 * 60 * 1000,
  max = 30,
  skipSuccessfulRequests = false,
  message = "Too many attempts. Please try again later.",
} = {}) => {
  const hits = new Map(); // ip -> { count, resetAt }

  const prune = (now) => {
    if (hits.size < 10000) return;
    for (const [key, entry] of hits) {
      if (entry.resetAt <= now) hits.delete(key);
    }
  };

  return (req, res, next) => {
    const now = Date.now();
    prune(now);
    const key = req.ip || req.socket?.remoteAddress || "unknown";
    let entry = hits.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs };
      hits.set(key, entry);
    }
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

module.exports = { createRateLimiter, loginLimiter, registerLimiter };

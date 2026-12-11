// Reject MongoDB operator / dotted-path keys anywhere in client input.
// JSON bodies previously flowed straight into Mongoose queries, so a value
// like { "email": { "$gt": "" } } was the classic NoSQL-injection shape.
// No legitimate transiQo payload uses $-prefixed or dotted keys.
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const MAX_DEPTH = 10;

const hasForbiddenKey = (value, depth = 0) => {
  if (depth > MAX_DEPTH) return true;
  if (Array.isArray(value)) {
    return value.some((item) => hasForbiddenKey(item, depth + 1));
  }
  if (value && typeof value === "object") {
    return Object.entries(value).some(
      ([key, nested]) =>
        key.startsWith("$") ||
        key.includes(".") ||
        FORBIDDEN_KEYS.has(key) ||
        hasForbiddenKey(nested, depth + 1),
    );
  }
  return false;
};

const sanitizeInput = (req, res, next) => {
  if (
    hasForbiddenKey(req.body) ||
    hasForbiddenKey(req.query) ||
    hasForbiddenKey(req.params)
  ) {
    return res.status(400).json({ message: "Invalid request input" });
  }
  return next();
};

module.exports = sanitizeInput;

// Fail-closed JWT secret validation (#5, second-pass review).
//
// Signing previously only checked that JWT_SECRET was non-empty and
// verification did not check it at all, so copying the README example
// value produced a publicly known HS256 signing key that anyone could
// use to forge tokens. The secret is now validated at startup
// (server.js) and on every sign/verify, so a weak or placeholder
// secret can never be used as a signing key.
//
// Generate a real one, e.g.:  openssl rand -hex 32
const MIN_JWT_SECRET_LENGTH = 32;

// Placeholder / example values operators copy from docs or tutorials.
// Matched as substrings (case-insensitive) so padded variants of a
// known placeholder are rejected too, not just the exact string.
const PLACEHOLDER_PATTERNS = [
  /your[-_ ]/,
  /[-_ ]here\b/,
  /example/,
  /placeholder/,
  /change[-_ ]?me/,
  /replace[-_ ]?(me|this|with)/,
  /generate[-_ ]?(a|your|one)/,
  /insert[-_ ]/,
  /\btodo\b/,
  /default[-_ ]?(secret|key)/,
  /(secret|key)[-_ ]?here/,
  /jwt[-_ ]?secret/,
  /(super|very|top|my|some|the)[-_ ]?secret/,
  /(test|dev|development|dummy|sample|insecure)[-_ ]?(secret|key)/,
  /^<.*>$/,
];

// A secret made of one short pattern repeated (e.g. the same few
// characters over and over) has almost no entropy however long it is.
const isRepeatedPattern = (secret) => {
  for (let period = 1; period <= 8; period += 1) {
    if (secret.length % period !== 0) continue;
    const unit = secret.slice(0, period);
    if (unit.repeat(secret.length / period) === secret) return true;
  }
  return false;
};

// Returns an error message (never containing the secret value), or
// null when the secret is acceptable.
const jwtSecretProblem = (secret) => {
  if (typeof secret !== "string" || secret.length === 0) {
    return "JWT_SECRET is not configured";
  }
  if (secret.trim() !== secret) {
    return "JWT_SECRET must not have leading or trailing whitespace";
  }
  if (secret.length < MIN_JWT_SECRET_LENGTH) {
    return `JWT_SECRET is too short (minimum ${MIN_JWT_SECRET_LENGTH} characters; generate one with: openssl rand -hex 32)`;
  }
  if (PLACEHOLDER_PATTERNS.some((pattern) => pattern.test(secret))) {
    return "JWT_SECRET looks like a placeholder/example value; generate a real random secret (openssl rand -hex 32)";
  }
  if (new Set(secret).size < 8 || isRepeatedPattern(secret)) {
    return "JWT_SECRET has too little entropy; generate a real random secret (openssl rand -hex 32)";
  }
  return null;
};

// Throws with a clear, value-free message when the configured secret
// is missing/weak/placeholder. Called at startup so the process fails
// closed instead of issuing or accepting forgeable tokens.
const assertJwtSecret = () => {
  const problem = jwtSecretProblem(process.env.JWT_SECRET);
  if (problem) {
    throw new Error(problem);
  }
};

// Validated accessor used by both signing and verification.
const getJwtSecret = () => {
  assertJwtSecret();
  return process.env.JWT_SECRET;
};

module.exports = {
  MIN_JWT_SECRET_LENGTH,
  jwtSecretProblem,
  assertJwtSecret,
  getJwtSecret,
};

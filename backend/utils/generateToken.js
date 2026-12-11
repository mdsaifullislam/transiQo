const jwt = require('jsonwebtoken');
const { getJwtSecret } = require('./jwtSecret');

// Shorter-lived tokens (7d, was 30d) with the algorithm pinned on both
// sign and verify (see authMiddleware) so a token cannot downgrade to
// `none` or a different algorithm family. There is still no revocation
// list; role/blocked/approval state is re-read from the DB per request.
// getJwtSecret() fails closed on a missing/short/placeholder secret,
// so a publicly known example value can never be used to sign.
const generateToken = (id, role) =>
  jwt.sign({ id, role }, getJwtSecret(), {
    expiresIn: '7d',
    algorithm: 'HS256',
  });

module.exports = generateToken;

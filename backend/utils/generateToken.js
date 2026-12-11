const jwt = require('jsonwebtoken');

// Shorter-lived tokens (7d, was 30d) with the algorithm pinned on both
// sign and verify (see authMiddleware) so a token cannot downgrade to
// `none` or a different algorithm family. There is still no revocation
// list; role/blocked/approval state is re-read from the DB per request.
const generateToken = (id, role) => {
  if (!process.env.JWT_SECRET) {
    throw new Error('JWT_SECRET is not configured');
  }
  return jwt.sign({ id, role }, process.env.JWT_SECRET, {
    expiresIn: '7d',
    algorithm: 'HS256',
  });
};

module.exports = generateToken;

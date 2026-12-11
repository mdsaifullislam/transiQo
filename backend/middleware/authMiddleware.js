const jwt = require('jsonwebtoken');
const User = require('../models/User');
const Rider = require('../models/Rider');
const { getJwtSecret } = require('../utils/jwtSecret');

// Matches the 7d lifetime generateToken issues. Enforced on verify
// via maxAge so tokens minted before this policy (30d, or with no
// exp at all) cannot outlive it after deploy.
const MAX_TOKEN_AGE = '7d';

const protect = async (req, res, next) => {
  let token;

  if (req.headers.authorization && req.headers.authorization.startsWith('Bearer')) {
    try {
      token = req.headers.authorization.split(' ')[1];

      // getJwtSecret() fails closed on a missing/short/placeholder
      // secret (startup asserts this too); a misconfigured server
      // must not verify tokens against a publicly known key.
      let secret;
      try {
        secret = getJwtSecret();
      } catch (configError) {
        console.error(configError.message);
        return res.status(500).json({ message: 'Server authentication is not configured' });
      }

      // maxAge requires iat and rejects tokens older than 7d even
      // when their own exp is further out (legacy 30d tokens).
      const decoded = jwt.verify(token, secret, {
        algorithms: ['HS256'],
        maxAge: MAX_TOKEN_AGE,
      });

      // Belt and braces: exp/iat must be present and sane, so a
      // token signed without expiry can never be accepted.
      const nowSeconds = Math.floor(Date.now() / 1000);
      if (
        typeof decoded.exp !== 'number' ||
        typeof decoded.iat !== 'number' ||
        decoded.exp <= decoded.iat ||
        decoded.iat > nowSeconds + 60
      ) {
        return res.status(401).json({ message: 'Not authorized, token failed' });
      }

      // Check if user or rider
      if (decoded.role === 'rider') {
        req.user = await Rider.findById(decoded.id).select('-password');
      } else {
        req.user = await User.findById(decoded.id).select('-password');
      }
      
      if (!req.user) {
        return res.status(401).json({ message: 'Not authorized, user not found' });
      }

      if (req.user.isBlocked) {
        return res.status(403).json({ message: 'Account is blocked. Please contact support.' });
      }

      if (decoded.role === 'rider' && !req.user.isApproved) {
        return res.status(403).json({ message: 'Your registration is under review by transiQo.' });
      }
      
      // Role comes from the DB record, not the token, so demoting an
      // admin takes effect immediately instead of at token expiry.
      // Riders live in their own collection without an admin role.
      req.user.role = decoded.role === 'rider' ? 'rider' : req.user.role;

      return next();
    } catch (error) {
      console.error(error);
      return res.status(401).json({ message: 'Not authorized, token failed' });
    }
  }

  if (!token) {
    return res.status(401).json({ message: 'Not authorized, no token' });
  }
  return undefined;
};

const admin = (req, res, next) => {
  if (req.user && req.user.role === 'admin') {
    next();
  } else {
    res.status(401).json({ message: 'Not authorized as an admin' });
  }
};

const rider = (req, res, next) => {
  if (req.user && req.user.role === 'rider') {
    next();
  } else {
    res.status(401).json({ message: 'Not authorized as a rider' });
  }
};

module.exports = { protect, admin, rider };

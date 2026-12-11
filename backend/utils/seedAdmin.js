const mongoose = require('mongoose');
const dotenv = require('dotenv');
const User = require('../models/User');
const Rider = require('../models/Rider');

// Load environment variables from backend directory
dotenv.config({ path: __dirname + '/../.env' });

// Opt-in only (#5): there is no default/published admin password.
// Set ADMIN_PASSWORD (min 10 characters) in backend/.env, and
// optionally ADMIN_EMAIL, before running this script. The password
// is never printed. Rotate any previously seeded admin password --
// the old default was public.
const seedAdmin = async () => {
  try {
    if (!process.env.MONGO_URI) {
      console.error('MONGO_URI is not defined in the environment variables.');
      process.exit(1);
    }
    const email = (process.env.ADMIN_EMAIL || 'admin@transiqo.com').trim().toLowerCase();
    const password = process.env.ADMIN_PASSWORD;
    if (!password || password.length < 10) {
      console.error('Set ADMIN_PASSWORD (min 10 characters) in backend/.env before seeding an admin.');
      process.exit(1);
    }

    await mongoose.connect(process.env.MONGO_URI);
    console.log('MongoDB Connected for Seeding...');

    // Case-insensitive so a pre-normalisation mixed-case account is
    // still detected as a collision instead of duplicated.
    const emailQuery = {
      email: new RegExp(`^${email.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'),
    };
    const existingUser = await User.findOne(emailQuery);
    if (existingUser && existingUser.role === 'admin') {
      console.log('Admin user already exists.');
      process.exit(0);
    }
    if (existingUser) {
      // Never silently no-op, promote, or reset the password of an
      // existing non-admin account the operator may not own.
      console.error(
        `${email} already exists as a non-admin user; NOT seeding, promoting, ` +
          'or changing its password. Set ADMIN_EMAIL to a fresh address or ' +
          'promote the account manually.'
      );
      process.exit(1);
    }
    if (await Rider.findOne(emailQuery)) {
      console.error(
        `${email} already exists as a rider; NOT seeding an admin with a ` +
          'duplicate cross-role email. Set ADMIN_EMAIL to a fresh address.'
      );
      process.exit(1);
    }

    const admin = new User({
      name: 'transiQo Administrator',
      email,
      password, // hashed by userSchema pre('save') middleware
      role: 'admin',
      phone: process.env.ADMIN_PHONE || '1234567890',
    });

    await admin.save();
    console.log(`Admin user created for ${email} (password from ADMIN_PASSWORD env).`);
    process.exit(0);
  } catch (error) {
    console.error('Error seeding admin:', error);
    process.exit(1);
  }
};

seedAdmin();

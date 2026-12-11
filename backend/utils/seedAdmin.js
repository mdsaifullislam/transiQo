const mongoose = require('mongoose');
const dotenv = require('dotenv');
const User = require('../models/User');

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

    const adminExists = await User.findOne({ email });
    if (adminExists) {
      console.log('Admin user already exists.');
      process.exit(0);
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

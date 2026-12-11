const mongoose = require('mongoose');
const dotenv = require('dotenv');
const User = require('../models/User');

// Load environment variables from backend directory
dotenv.config({ path: __dirname + '/../.env' });

const seedAdmin = async () => {
  try {
    if (!process.env.MONGO_URI) {
      console.error('MONGO_URI is not defined in the environment variables.');
      process.exit(1);
    }
    
    await mongoose.connect(process.env.MONGO_URI);
    console.log('MongoDB Connected for Seeding...');

    const email = process.env.ADMIN_EMAIL || 'admin@transiqo.com';
    const password = process.env.ADMIN_PASSWORD;
    if (!password || password.length < 10) {
      console.error('Set ADMIN_PASSWORD (min 10 characters) in backend/.env before seeding an admin.');
      process.exit(1);
    }
    const adminExists = await User.findOne({ email });

    if (adminExists) {
      console.log('Admin user already exists.');
      process.exit(0);
    }

    const admin = new User({
      name: 'transiQo Administrator',
      email,
      password, // Will be hashed automatically by userSchema pre('save') middleware
      role: 'admin',
      phone: '1234567890',
    });

    await admin.save();
    console.log('Admin user created successfully!');
    console.log('Email: admin@transiqo.com');
    process.exit(0);
  } catch (error) {
    console.error('Error seeding admin:', error);
    process.exit(1);
  }
};

seedAdmin();

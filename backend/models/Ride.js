const mongoose = require('mongoose');

const rideSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
      ref: 'User',
    },
    rider: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Rider',
    },
    pickupLocation: {
      lat: { type: Number, required: true },
      lng: { type: Number, required: true },
      address: { type: String },
    },
    dropoffLocation: {
      lat: { type: Number, required: true },
      lng: { type: Number, required: true },
      address: { type: String },
    },
    distance: {
      type: Number, // in kilometers
      required: true,
    },
    duration: {
      type: Number, // in minutes
      required: true,
    },
    fare: {
      type: Number,
      required: true,
    },
    status: {
      type: String,
      enum: ['requested', 'accepted', 'arrived', 'started', 'completed', 'cancelled'],
      default: 'requested',
    },
    startedAt: {
      type: Date,
    },
    paymentStatus: {
      type: String,
      enum: ['pending', 'completed', 'failed'],
      default: 'pending',
    },
    fareBreakdown: {
      baseFare: { type: Number },
      distanceCharge: { type: Number },
      timeCharge: { type: Number },
      surgeCharge: { type: Number, default: 0 },
      total: { type: Number },
    },
    transactionId: {
      type: String,
    },
    receiptGeneratedAt: {
      type: Date,
    },
    // Earnings-credit bookkeeping: set atomically with the payment
    // claim so a failed credit can be reconciled on retry without
    // double-crediting (legacy paid rides have neither flag).
    earningsCreditPending: { type: Boolean, default: false },
    earningsCredited: { type: Boolean, default: false },
    paymentMethod: {
      type: String,
      enum: ['cash', 'card'],
      default: 'cash',
    },
  },
  {
    timestamps: true,
  } 
);

const Ride = mongoose.model('Ride', rideSchema);
module.exports = Ride;

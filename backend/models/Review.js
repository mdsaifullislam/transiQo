const mongoose = require('mongoose');

const reviewSchema = new mongoose.Schema(
  {
    ride: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
      ref: 'Ride',
    },
    user: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
      ref: 'User',
    },
    rider: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
      ref: 'Rider',
    },
    rating: {
      type: Number,
      required: true,
      min: 1,
      max: 5,
    },
    comment: {
      type: String,
      trim: true,
      maxlength: 1000,
    },
    reviewBy: {
      type: String,
      enum: ['user', 'rider'],
      required: true,
    },
  },
  {
    timestamps: true,
  }
);

// One review per ride per side (#7). NOTE: if duplicate reviews
// already exist in the database this index will fail to build until
// they are removed -- check for duplicates before deploying.
reviewSchema.index({ ride: 1, reviewBy: 1 }, { unique: true });
// Supports the rider-rating recompute aggregate ({ rider, reviewBy }).
reviewSchema.index({ rider: 1, reviewBy: 1 });

const Review = mongoose.model('Review', reviewSchema);
module.exports = Review;

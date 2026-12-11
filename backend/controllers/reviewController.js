const Review = require("../models/Review");
const Ride = require("../models/Ride");
const Rider = require("../models/Rider");

const MAX_COMMENT_LENGTH = 1000;

// @desc    Create a new review
// @route   POST /api/reviews
// @access  Private
// The reviewer side is derived from the authenticated account, never
// from the request body: a client-sent `reviewBy` is ignored, so a
// rider can no longer pose as the passenger (or vice versa) and review
// themselves. Only a participant of a completed ride may review it,
// once per side (enforced here and by a unique index on the model).
const createReview = async (req, res) => {
  const { rideId, rating, comment } = req.body || {};

  const reviewBy =
    req.user.role === "rider"
      ? "rider"
      : req.user.role === "user"
        ? "user"
        : null;
  if (!reviewBy) {
    return res
      .status(403)
      .json({ message: "Only ride participants can leave a review" });
  }

  if (typeof rideId !== "string" || !/^[0-9a-fA-F]{24}$/.test(rideId)) {
    return res.status(400).json({ message: "A valid rideId is required" });
  }
  if (
    typeof rating !== "number" ||
    !Number.isFinite(rating) ||
    rating < 1 ||
    rating > 5
  ) {
    return res
      .status(400)
      .json({ message: "Rating must be a number between 1 and 5" });
  }
  if (
    comment !== undefined &&
    (typeof comment !== "string" || comment.trim().length > MAX_COMMENT_LENGTH)
  ) {
    return res.status(400).json({
      message: `Comment must be a string of at most ${MAX_COMMENT_LENGTH} characters`,
    });
  }

  try {
    const ride = await Ride.findById(rideId);
    if (!ride) {
      return res.status(404).json({ message: "Ride not found" });
    }
    if (ride.status !== "completed" || !ride.rider) {
      return res
        .status(409)
        .json({ message: "Only a completed ride can be reviewed" });
    }

    const callerId = String(req.user._id);
    const isParticipant =
      reviewBy === "user"
        ? String(ride.user) === callerId
        : String(ride.rider) === callerId;
    if (!isParticipant) {
      return res
        .status(403)
        .json({ message: "You were not a participant in this ride" });
    }
    // Self-review guard (e.g. same id on both sides of the ride).
    const revieweeId =
      reviewBy === "user" ? String(ride.rider) : String(ride.user);
    if (revieweeId === callerId) {
      return res.status(403).json({ message: "You cannot review yourself" });
    }

    const existing = await Review.findOne({ ride: ride._id, reviewBy });
    if (existing) {
      return res
        .status(409)
        .json({ message: "You have already reviewed this ride" });
    }

    let review;
    try {
      review = await Review.create({
        ride: ride._id,
        user: ride.user,
        rider: ride.rider,
        rating,
        comment: comment ? comment.trim() : undefined,
        reviewBy,
      });
    } catch (err) {
      // Unique (ride, reviewBy) index: concurrent duplicate submissions.
      if (err && err.code === 11000) {
        return res
          .status(409)
          .json({ message: "You have already reviewed this ride" });
      }
      throw err;
    }

    if (reviewBy === "user") {
      const riderRatings = await Review.find({
        rider: ride.rider,
        reviewBy: "user",
      });
      const averageRating = riderRatings.length
        ? riderRatings.reduce((acc, item) => acc + item.rating, 0) /
          riderRatings.length
        : 5;

      await Rider.findByIdAndUpdate(
        ride.rider,
        { rating: Number(averageRating.toFixed(1)) },
        { new: true },
      );
    }
    return res.status(201).json(review);
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: "Server Error" });
  }
};

// @desc    Get reviews received by the current authenticated user or rider
// @route   GET /api/reviews/my
// @access  Private
// Passengers see reviews riders left for them (reviewBy: "rider") —
// previously both roles queried reviewBy: "user", so passengers only
// ever saw their own outgoing reviews.
const getMyReviews = async (req, res) => {
  try {
    const query =
      req.user.role === "rider"
        ? { rider: req.user._id, reviewBy: "user" }
        : { user: req.user._id, reviewBy: "rider" };

    const reviews = await Review.find(query)
      .populate("ride", "pickupLocation dropoffLocation fare createdAt")
      .populate("user", "name email")
      .populate("rider", "name email")
      .sort({ createdAt: -1 });

    return res.json(reviews);
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: "Server Error" });
  }
};

module.exports = { createReview, getMyReviews };

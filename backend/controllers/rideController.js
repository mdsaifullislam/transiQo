const mongoose = require("mongoose");
const Ride = require("../models/Ride");
const Rider = require("../models/Rider");
const User = require("../models/User");
const { calculateFare, splitFare } = require("../utils/fareCalculator");

const MAX_DISTANCE_KM = 500;
const MAX_DURATION_MIN = 24 * 60;

const isValidLocation = (loc) =>
  loc &&
  typeof loc.lat === "number" &&
  typeof loc.lng === "number" &&
  Number.isFinite(loc.lat) &&
  Number.isFinite(loc.lng) &&
  Math.abs(loc.lat) <= 90 &&
  Math.abs(loc.lng) <= 180;

// Straight-line distance between pickup/dropoff, used to cross-check
// the client-supplied road distance/duration that drive the fare.
const haversineKm = (a, b) => {
  const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(h));
};

const ACTIVE_STATUSES = ["requested", "accepted", "arrived", "started"];

// Passengers and riders are separate collections, so one person can
// hold both accounts. Identity match for self-dealing checks.
const normEmail = (e) => (typeof e === "string" ? e.trim().toLowerCase() : "");
const normPhone = (ph) => {
  let d = typeof ph === "string" ? ph.replace(/\D/g, "") : "";
  if (d.startsWith("880")) d = d.slice(3);
  return d;
};
const isSamePerson = (a, b) => {
  if (!a || !b) return false;
  const email = normEmail(a.email);
  if (email && email === normEmail(b.email)) return true;
  const phone = normPhone(a.phone);
  return Boolean(phone && phone === normPhone(b.phone));
};

// @desc    Request a new ride
// @route   POST /api/rides/request
// @access  Private (passenger only)
// Fare is always computed server-side from distance/duration; any
// client-sent fare is ignored.
const requestRide = async (req, res) => {
  if (req.user.role === "rider") {
    return res.status(403).json({ message: "Riders cannot request rides" });
  }
  const { pickupLocation, dropoffLocation } = req.body || {};
  const distance = req.body?.distance;
  const duration = req.body?.duration ?? 0;

  if (!isValidLocation(pickupLocation) || !isValidLocation(dropoffLocation)) {
    return res.status(400).json({ message: "Valid pickup and dropoff locations are required" });
  }
  if (typeof distance !== "number" || !Number.isFinite(distance) || distance <= 0 || distance > MAX_DISTANCE_KM) {
    return res.status(400).json({ message: "Invalid distance" });
  }
  if (typeof duration !== "number" || !Number.isFinite(duration) || duration < 0 || duration > MAX_DURATION_MIN) {
    return res.status(400).json({ message: "Invalid duration" });
  }
  // Cross-check client distance/duration against the coordinates:
  // road distance cannot be far below straight-line (fare dodging)
  // or absurdly above it (fare/earnings inflation), and duration
  // must imply a plausible average speed (5-120 km/h, with slack).
  const straightKm = haversineKm(pickupLocation, dropoffLocation);
  if (distance < straightKm * 0.85 || distance > Math.max(straightKm * 3, straightKm + 50)) {
    return res.status(400).json({ message: "Distance does not match pickup/dropoff locations" });
  }
  if (duration < distance * 0.5 || duration > distance * 12 + 30) {
    return res.status(400).json({ message: "Duration does not match distance" });
  }

  try {
    const existing = await Ride.findOne({ user: req.user._id, status: { $in: ACTIVE_STATUSES } });
    if (existing) {
      return res.status(409).json({ message: "You already have an active ride" });
    }
    const fareBreakdown = calculateFare(distance, duration);
    const ride = await Ride.create({
      user: req.user._id,
      pickupLocation,
      dropoffLocation,
      distance,
      duration,
      fare: fareBreakdown.total,
      fareBreakdown,
      status: "requested",
    });
    res.status(201).json(ride);
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "Server Error" });
  }
};

// @desc    Get user/rider ride history
// @route   GET /api/rides/history
// @access  Private
const getRideHistory = async (req, res) => {
  try {
    let rides;
    if (req.user.role === "rider") {
      rides = await Ride.find({ rider: req.user._id })
        .populate("user", "name phone")
        .sort({ createdAt: -1 });
    } else {
      rides = await Ride.find({ user: req.user._id })
        .populate("rider", "name vehicle")
        .sort({ createdAt: -1 });
    }
    res.json(rides);
  } catch (error) {
    res.status(500).json({ message: "Server Error" });
  }
};

// Allowed transitions and who may perform them. Every transition is
// applied with a conditional findOneAndUpdate so concurrent requests
// cannot both win (e.g. two riders accepting the same ride).
//   accepted:  any approved rider, from requested (claims the ride)
//   arrived:   assigned rider, from accepted
//   started:   assigned rider, from accepted/arrived
//   completed: assigned rider, from started
//   cancelled: passenger owner or assigned rider (or admin),
//              from requested/accepted/arrived
const TRANSITIONS = {
  accepted: { from: ["requested"] },
  arrived: { from: ["accepted"] },
  started: { from: ["accepted", "arrived"] },
  completed: { from: ["started"] },
  cancelled: { from: ["requested", "accepted", "arrived"] },
};

// @desc    Update ride status (accept, arrive, start, complete, cancel)
// @route   PUT /api/rides/:id/status
// @access  Private (party to the ride only)
const updateRideStatus = async (req, res) => {
  const { status } = req.body || {};
  if (typeof status !== "string" || !Object.prototype.hasOwnProperty.call(TRANSITIONS, status) || !mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ message: "Invalid status transition" });
  }

  try {
    const ride = await Ride.findById(req.params.id);
    if (!ride) {
      return res.status(404).json({ message: "Ride not found" });
    }

    const me = String(req.user._id);
    const isPassenger = String(ride.user) === me;
    const isAssignedRider = ride.rider && String(ride.rider) === me;
    const isAdmin = req.user.role === "admin";

    // Ownership/role gate per transition.
    if (status === "accepted" && req.user.role !== "rider") {
      return res.status(403).json({ message: "Only riders can accept rides" });
    }
    if (status === "accepted") {
      // Self-dealing: rider must not be the passenger (separate
      // collections, so compare email/phone, not just ids).
      const passenger = await User.findById(ride.user).select("email phone");
      if (isSamePerson(req.user, passenger)) {
        return res.status(403).json({ message: "You cannot accept your own ride request" });
      }
      if (!req.user.isOnline) {
        return res.status(409).json({ message: "Go online before accepting rides" });
      }
      const active = await Ride.findOne({
        rider: req.user._id,
        status: { $in: ["accepted", "arrived", "started"] },
      });
      if (active) {
        return res.status(409).json({ message: "You already have an active ride" });
      }
    }
    if (["arrived", "started", "completed"].includes(status) && !isAssignedRider) {
      return res.status(403).json({ message: "Only the assigned rider can update this ride" });
    }
    if (status === "cancelled" && !isPassenger && !isAssignedRider && !isAdmin) {
      return res.status(403).json({ message: "Only the passenger or assigned rider can cancel this ride" });
    }
    if (!TRANSITIONS[status].from.includes(ride.status)) {
      return res.status(409).json({
        message:
          status === "accepted"
            ? "Ride is no longer available"
            : `Ride cannot move from ${ride.status} to ${status}`,
      });
    }

    const update = { status };
    if (status === "accepted") update.rider = req.user._id;
    if (status === "started") update.startedAt = Date.now();

    // Atomic claim: only succeeds if the ride is still in a valid
    // source state (and, for rider transitions, still assigned to me).
    const filter = { _id: ride._id, status: { $in: TRANSITIONS[status].from } };
    if (["arrived", "started", "completed"].includes(status)) {
      filter.rider = req.user._id;
    }
    const updatedRide = await Ride.findOneAndUpdate(
      filter,
      { $set: update },
      { new: true },
    );
    if (!updatedRide) {
      return res.status(409).json({ message: "Ride state changed; please refresh" });
    }

    if (status === "cancelled") {
      const io = req.app.get("socketio");
      if (io) {
        io.to("riders").emit("removeRideRequest", { rideId: String(ride._id) });
        if (updatedRide.rider && String(updatedRide.rider) !== me) {
          io.to(String(updatedRide.rider)).emit("rideCancelled", {
            rideId: String(ride._id),
            message: "The passenger has cancelled this ride request.",
          });
        }
        if (isAssignedRider) {
          io.to(String(ride.user)).emit("rideCancelled", {
            rideId: String(ride._id),
            message: "The rider has cancelled this ride.",
          });
        }
      }
    }

    res.json(updatedRide);
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "Server Error" });
  }
};

// @desc    Confirm payment received (idempotent)
// @route   PUT /api/rides/:id/payment
// @access  Private (assigned rider only)
// Earnings are credited exactly once: the unpaid -> paid transition
// is claimed atomically (with earningsCreditPending), repeat calls
// return 409 without re-crediting, and a retry after a failed credit
// reconciles the pending credit instead of being stuck at 409.
// Rider is credited the net share (fare minus platform commission);
// rider share + system share = fare.
const confirmPayment = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ message: "Invalid ride id" });
  }
  const { transactionId, paymentMethod } = req.body || {};
  if (transactionId !== undefined && (typeof transactionId !== "string" || transactionId.length > 128)) {
    return res.status(400).json({ message: "Invalid transactionId" });
  }
  if (paymentMethod !== undefined && !["cash", "card"].includes(paymentMethod)) {
    return res.status(400).json({ message: "Invalid paymentMethod" });
  }
  if (paymentMethod === "card" && !transactionId) {
    return res.status(400).json({ message: "transactionId is required for card payments" });
  }

  try {
    const ride = await Ride.findById(req.params.id);
    if (!ride) {
      return res.status(404).json({ message: "Ride not found" });
    }
    if (req.user.role !== "rider" || !ride.rider || String(ride.rider) !== String(req.user._id)) {
      return res.status(403).json({ message: "Only the assigned rider can confirm payment" });
    }
    if (ride.status !== "completed") {
      return res.status(409).json({ message: "Ride is not completed yet" });
    }
    // Self-dealing guard (legacy rides accepted before the accept-time
    // check): never credit earnings for your own passenger account.
    const passenger = await User.findById(ride.user).select("email phone");
    if (isSamePerson(req.user, passenger)) {
      return res.status(403).json({ message: "You cannot confirm payment for your own ride" });
    }

    let updatedRide = ride;
    if (ride.paymentStatus !== "completed") {
      const set = {
        paymentStatus: "completed",
        receiptGeneratedAt: Date.now(),
        earningsCreditPending: true,
      };
      if (transactionId) set.transactionId = transactionId;
      if (paymentMethod) set.paymentMethod = paymentMethod;
      // fareBreakdown is server-computed at request time; client
      // values are never accepted here.
      updatedRide = await Ride.findOneAndUpdate(
        {
          _id: ride._id,
          rider: req.user._id,
          status: "completed",
          paymentStatus: { $ne: "completed" },
        },
        { $set: set },
        { new: true },
      );
      if (!updatedRide) {
        return res.status(409).json({ message: "Payment already confirmed" });
      }
    } else if (!ride.earningsCreditPending || ride.earningsCredited) {
      return res.status(409).json({ message: "Payment already confirmed" });
    }
    // else: paid but credit pending (earlier credit failed) — fall
    // through and reconcile it now.

    // Claim the credit exactly once, then apply it. On failure,
    // restore the pending flag so a retry can reconcile.
    const creditClaim = await Ride.findOneAndUpdate(
      { _id: ride._id, earningsCreditPending: true, earningsCredited: { $ne: true } },
      { $set: { earningsCreditPending: false, earningsCredited: true } },
      { new: true },
    );
    if (creditClaim) {
      const { riderShare } = splitFare(creditClaim.fare);
      try {
        await Rider.findByIdAndUpdate(ride.rider, { $inc: { earnings: riderShare } });
      } catch (creditError) {
        console.error("Earnings credit failed, restoring pending flag:", creditError);
        await Ride.findByIdAndUpdate(ride._id, {
          $set: { earningsCreditPending: true, earningsCredited: false },
        }).catch((e) => console.error("Failed to restore pending flag:", e));
        return res.status(500).json({ message: "Payment recorded; earnings credit failed, please retry" });
      }
      updatedRide = creditClaim;
    }

    res.json(updatedRide);
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "Server Error" });
  }
};

// @desc    Get receipt data for a ride
// @route   GET /api/rides/:id/receipt
// @access  Private (user/rider/admin role-based)
const getReceipt = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ message: "Invalid ride id" });
    }
    const ride = await Ride.findById(req.params.id)
      .populate("user", "name email phone profilePicture")
      .populate("rider", "name email phone vehicle profilePicture rating");

    if (!ride) return res.status(404).json({ message: "Ride not found" });

    const requester = req.user;
    if (
      requester.role === "user" &&
      String(ride.user._id || ride.user) !== String(requester._id)
    ) {
      return res.status(403).json({ message: "Forbidden" });
    }
    if (
      requester.role === "rider" &&
      (!ride.rider || String(ride.rider._id || ride.rider) !== String(requester._id))
    ) {
      return res.status(403).json({ message: "Forbidden" });
    }

    let fareBreakdown = ride.fareBreakdown;
    if (!fareBreakdown || !fareBreakdown.baseFare) {
      fareBreakdown = calculateFare(ride.distance || 0, ride.duration || 0);
    }

    const receipt = {
      rideId: ride._id,
      transactionId: ride.transactionId || null,
      receiptGeneratedAt: ride.receiptGeneratedAt || null,
      createdAt: ride.createdAt,
      startedAt: ride.startedAt || null,
      updatedAt: ride.updatedAt || null,
      pickup: ride.pickupLocation,
      dropoff: ride.dropoffLocation,
      distance: ride.distance,
      duration: ride.duration,
      rider: ride.rider || null,
      user: ride.user || null,
      paymentMethod: ride.paymentMethod || "cash",
      paymentStatus: ride.paymentStatus || "pending",
      fare: ride.fare,
      fareBreakdown,
      status: ride.status,
    };

    res.json(receipt);
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "Server Error" });
  }
};

module.exports = {
  requestRide,
  getRideHistory,
  updateRideStatus,
  confirmPayment,
  getReceipt,
};

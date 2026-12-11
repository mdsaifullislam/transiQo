const express = require("express");
const http = require("http");
const cors = require("cors");
const dotenv = require("dotenv");
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const { Server } = require("socket.io");
const connectDB = require("./config/db");
const Rider = require("./models/Rider");
const User = require("./models/User");
const Ride = require("./models/Ride");

// Load env vars
dotenv.config();

// Allowed browser origins (comma-separated CORS_ORIGINS env var).
const allowedOrigins = (process.env.CORS_ORIGINS ||
  "http://localhost:5173,http://127.0.0.1:5173,http://localhost:3000")
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);
const corsOptions = {
  origin: (origin, callback) => {
    // Non-browser clients (no Origin header) are allowed; browsers
    // must be on the allowlist.
    if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
    return callback(new Error("Origin not allowed by CORS"));
  },
};

// Connect to database
connectDB().then(async () => {
  try {
    // Admin seeding is opt-in only: set SEED_ADMIN=true and a strong
    // ADMIN_PASSWORD (ADMIN_EMAIL optional) in backend/.env. There is
    // deliberately no default/published admin password.
    if (process.env.SEED_ADMIN === "true") {
      const email = process.env.ADMIN_EMAIL || "admin@transiqo.com";
      const password = process.env.ADMIN_PASSWORD;
      if (!password || password.length < 10) {
        console.error("SEED_ADMIN=true but ADMIN_PASSWORD is missing or under 10 characters; skipping admin seed.");
      } else if (!(await User.findOne({ email }))) {
        await new User({
          name: "transiQo Administrator",
          email,
          password,
          role: "admin",
          phone: "1234567890",
        }).save();
        console.log(`Admin account seeded for ${email} (password from ADMIN_PASSWORD env).`);
      }
    }

    // Auto-approve existing riders (legacy migration for riders
    // created before the approval field existed)
    const result = await Rider.updateMany(
      { isApproved: { $exists: false } },
      { $set: { isApproved: true } }
    );
    if (result.modifiedCount > 0) {
      console.log(`Updated ${result.modifiedCount} existing riders to be approved.`);
    }
  } catch (err) {
    console.error("Error auto-seeding admin/riders:", err);
  }
});

const app = express();
const server = http.createServer(app);

// Setup Socket.IO for transiQo real-time requirements
const io = new Server(server, {
  cors: { origin: allowedOrigins, methods: ["GET", "POST"] },
});
app.set("socketio", io);

// Middleware
app.use(cors(corsOptions));
app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ extended: true, limit: "10mb" }));

// Routes
const authRoutes = require("./routes/authRoutes");
const rideRoutes = require("./routes/rideRoutes");
const reviewRoutes = require("./routes/reviewRoutes");
const adminRoutes = require("./routes/adminRoutes");

app.use("/api/auth", authRoutes);
app.use("/api/rides", rideRoutes);
app.use("/api/reviews", reviewRoutes);
app.use("/api/admin", adminRoutes);

// Basic route to check if server is running
app.get("/", (req, res) => {
  res.send("transiQo Backend Server is Running");
});

// --- Socket.IO authentication -------------------------------------
// Clients must present their JWT (handshake auth token). Role and
// approval/blocked state are reloaded from the DB, never trusted
// from the token alone.
io.use(async (socket, next) => {
  try {
    const token =
      socket.handshake.auth?.token ||
      (socket.handshake.headers.authorization || "").replace(/^Bearer\s+/i, "");
    if (!token) return next(new Error("Authentication required"));
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const account =
      decoded.role === "rider"
        ? await Rider.findById(decoded.id).select("-password")
        : await User.findById(decoded.id).select("-password");
    if (!account || account.isBlocked) return next(new Error("Not authorized"));
    if (decoded.role === "rider" && !account.isApproved) {
      return next(new Error("Rider registration under review"));
    }
    socket.user = {
      id: String(account._id),
      role: decoded.role === "rider" ? "rider" : account.role,
      account,
    };
    next();
  } catch {
    next(new Error("Authentication failed"));
  }
});

// Load a ride and confirm the socket user is a party to it.
const rideForParty = async (socket, rideId) => {
  if (!rideId || !mongoose.isValidObjectId(rideId)) return null;
  const ride = await Ride.findById(rideId);
  if (!ride) return null;
  const me = socket.user.id;
  const isPassenger = String(ride.user) === me;
  const isRider = ride.rider && String(ride.rider) === me;
  if (!isPassenger && !isRider && socket.user.role !== "admin") return null;
  return { ride, isPassenger, isRider };
};

// Real-time ride updates and broadcasting
io.on("connection", (socket) => {
  const me = socket.user.id;
  // Personal room is joined server-side; clients cannot join others'.
  socket.join(me);
  console.log(`User connected: ${socket.id} (${socket.user.role} ${me})`);

  // Join requests are restricted: own id room, the riders pool
  // (approved riders only — auth middleware already enforces
  // approval), or a ride room the user is a party to.
  socket.on("join", async (room) => {
    const target = String(room || "");
    if (target === me) return socket.join(target);
    if (target === "riders" && socket.user.role === "rider") {
      // Pool membership requires currently-online (reloaded, not the
      // handshake snapshot) so offline riders stop receiving
      // passenger PII broadcasts.
      const rider = await Rider.findById(me).select("isOnline isBlocked isApproved");
      if (rider && rider.isOnline && !rider.isBlocked && rider.isApproved) {
        return socket.join("riders");
      }
      return;
    }
    if (await rideForParty(socket, target)) return socket.join(target);
    // Anything else is silently ignored.
  });

  socket.on("leave", (room) => {
    if (String(room || "") === "riders") socket.leave("riders");
  });

  // Passenger broadcasts their own requested ride to the riders pool.
  socket.on("rideRequest", async (rideDetails) => {
    const found = await rideForParty(socket, rideDetails?._id || rideDetails?.id);
    if (!found || !found.isPassenger || found.ride.status !== "requested") return;
    const { ride } = found;
    io.to("riders").emit("newRideRequest", {
      ...ride.toObject(),
      userInfo: {
        name: socket.user.account.name,
        phone: socket.user.account.phone || "N/A",
        profilePicture: socket.user.account.profilePicture,
      },
    });
  });

  // Assigned rider notifies the passenger that they accepted.
  socket.on("rideAccepted", async (data) => {
    const found = await rideForParty(socket, data?.rideId);
    if (!found || !found.isRider || !["accepted", "arrived"].includes(found.ride.status)) return;
    const { ride } = found;
    const rider = socket.user.account;
    io.to(String(ride.user)).emit("rideAccepted", {
      rideId: String(ride._id),
      riderId: me,
      riderInfo: {
        name: rider.name,
        phone: rider.phone || "N/A",
        rating: rider.rating ?? 5.0,
        vehicle: rider.vehicle,
        profilePicture: rider.profilePicture,
      },
      message: "A driver is on the way!",
    });
    io.to("riders").emit("removeRideRequest", { rideId: String(ride._id) });
  });

  socket.on("rideStarted", async (data) => {
    const found = await rideForParty(socket, data?.rideId);
    if (!found || !found.isRider || found.ride.status !== "started") return;
    io.to(String(found.ride.user)).emit("rideStarted", {
      rideId: String(found.ride._id),
      startedAt: found.ride.startedAt,
      message: "Ride has started!",
    });
  });

  socket.on("rideCompleted", async (data) => {
    const found = await rideForParty(socket, data?.rideId);
    if (!found || !found.isRider || found.ride.status !== "completed") return;
    io.to(String(found.ride.user)).emit("rideCompleted", {
      rideId: String(found.ride._id),
      fare: found.ride.fare,
      message: "Ride completed! Waiting for payment.",
    });
  });

  socket.on("paymentConfirmed", async (data) => {
    const found = await rideForParty(socket, data?.rideId);
    if (!found || !found.isRider || found.ride.paymentStatus !== "completed") return;
    io.to(String(found.ride.user)).emit("paymentConfirmed", {
      rideId: String(found.ride._id),
      message: "Payment successful!",
    });
  });

  socket.on("rideCancelled", async (data) => {
    const found = await rideForParty(socket, data?.rideId);
    if (!found || found.ride.status !== "cancelled") return;
    const { ride } = found;
    io.to("riders").emit("removeRideRequest", { rideId: String(ride._id) });
    if (ride.rider && !found.isRider) {
      io.to(String(ride.rider)).emit("rideCancelled", {
        rideId: String(ride._id),
        message: "The passenger cancelled the ride request.",
      });
    }
    if (found.isRider) {
      io.to(String(ride.user)).emit("rideCancelled", {
        rideId: String(ride._id),
        message: "The rider has cancelled this ride.",
      });
    }
  });

  // Assigned rider broadcasts live location to the passenger + ride room.
  socket.on("updateLocation", async (data) => {
    const found = await rideForParty(socket, data?.rideId);
    if (!found || !found.isRider || !["accepted", "arrived", "started"].includes(found.ride.status)) return;
    const { lat, lng } = data.location || {};
    if (typeof lat !== "number" || typeof lng !== "number" || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return;
    const location = { lat, lng };
    io.to(String(found.ride._id)).emit("riderLocationUpdated", location);
    io.to(String(found.ride.user)).emit("riderLocationUpdated", location);
  });

  socket.on("disconnect", () => {
    console.log(`User disconnected: ${socket.id}`);
  });
});

// Error handling middleware
app.use((err, req, res, next) => {
  const statusCode = res.statusCode === 200 ? 500 : res.statusCode;
  res.status(statusCode);
  res.json({
    message: err.message,
    stack: process.env.NODE_ENV === "production" ? null : err.stack,
  });
});

const PORT = process.env.PORT || 5000;

server.on("error", (error) => {
  if (error.syscall !== "listen") {
    throw error;
  }

  const bind = typeof PORT === "string" ? `Pipe ${PORT}` : `Port ${PORT}`;

  switch (error.code) {
    case "EACCES":
      console.error(`${bind} requires elevated privileges.`);
      process.exit(1);
      break;
    case "EADDRINUSE":
      console.error(
        `${bind} is already in use. Stop the process using it or set a different PORT in .env.`,
      );
      process.exit(1);
      break;
    default:
      throw error;
  }
});

server.listen(PORT, () => console.log(`transiQo Server running on port ${PORT}`));

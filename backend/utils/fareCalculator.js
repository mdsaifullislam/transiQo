// Single source of truth for fare pricing (BDT).
// Matches the pricing the frontend quotes: base + per-km + per-minute.
const BASE_FARE = 200;
const COST_PER_KM = 21;
const COST_PER_MINUTE = 3;

const round2 = (n) => Math.round(n * 100) / 100;

// Platform commission: rider share + system share always sum to the
// fare (previously riders were credited 100% while admin reporting
// also booked a 25% system cut = 125% of every fare).
const COMMISSION_RATE = 0.25;
const splitFare = (fare) => {
  const systemShare = round2(fare * COMMISSION_RATE);
  return { riderShare: round2(fare - systemShare), systemShare };
};

// Returns { baseFare, distanceCharge, timeCharge, surgeCharge, total }.
// Surge is not applied server-side; it stays 0 until a real surge
// policy exists, so clients cannot invent it via the request body.
const calculateFare = (distanceInKm, durationInMinutes) => {
  const baseFare = BASE_FARE;
  const distanceCharge = round2(distanceInKm * COST_PER_KM);
  const timeCharge = round2(durationInMinutes * COST_PER_MINUTE);
  const surgeCharge = 0;
  const total = round2(baseFare + distanceCharge + timeCharge + surgeCharge);
  return { baseFare, distanceCharge, timeCharge, surgeCharge, total };
};

module.exports = { calculateFare, splitFare, COMMISSION_RATE, BASE_FARE, COST_PER_KM, COST_PER_MINUTE };

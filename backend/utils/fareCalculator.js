// Single source of truth for fare pricing (BDT).
// Matches the pricing the frontend quotes: base + per-km + per-minute.
const BASE_FARE = 200;
const COST_PER_KM = 21;
const COST_PER_MINUTE = 3;

const round2 = (n) => Math.round(n * 100) / 100;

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

module.exports = { calculateFare, BASE_FARE, COST_PER_KM, COST_PER_MINUTE };

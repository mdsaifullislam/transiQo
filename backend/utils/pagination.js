// Bounded pagination for list endpoints that previously returned whole
// collections. Response shape stays a plain array for compatibility;
// clients page with ?page=1&limit=50. Invalid values fall back to defaults
// and limit is always clamped to maxLimit.
const parsePagination = (req, { defaultLimit = 50, maxLimit = 100 } = {}) => {
  const rawPage = Number.parseInt(req.query?.page, 10);
  const rawLimit = Number.parseInt(req.query?.limit, 10);
  const page = Number.isFinite(rawPage) && rawPage > 0 ? rawPage : 1;
  const limit =
    Number.isFinite(rawLimit) && rawLimit > 0
      ? Math.min(rawLimit, maxLimit)
      : defaultLimit;
  return { page, limit, skip: (page - 1) * limit };
};

module.exports = { parsePagination };

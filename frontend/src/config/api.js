// Central API base URL. Set VITE_API_URL in frontend/.env for deployment
// (see frontend/.env.example); defaults to the local dev backend.
export const API_BASE_URL = (
  import.meta.env.VITE_API_URL || "http://localhost:5003"
).replace(/\/$/, "");

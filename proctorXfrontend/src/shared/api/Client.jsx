import axios from "axios";
import store from "../state/Store";
import { logout } from "../state/AuthSlice";
import { getCookie, formatApiError } from "../utils/apiUtils";

// Pure in-memory CSRF token (never persisted to localStorage/sessionStorage or read from cookies)
let memoryCsrfToken = null;
let csrfRefreshPromise = null;

/**
 * Single source of truth environment configuration.
 * In production on Vercel, leaving VITE_API_BASE_URL unset routes relative '/api' through vercel.json
 * to Render as same-origin, allowing HttpOnly SameSite=Lax session cookies.
 */
export const API_BASE_URL = (
  import.meta.env.VITE_API_BASE_URL ||
  (typeof window !== "undefined" && window.location.hostname !== "localhost" && !window.location.hostname.includes("127.0.0.1")
    ? "/api"
    : "http://localhost:9080/api")
).replace(/\/+$/, "");

export const BACKEND_URL = API_BASE_URL.startsWith("http")
  ? API_BASE_URL.replace(/\/api$/, "")
  : (typeof window !== "undefined" ? window.location.origin : "");

/**
 * Google OAuth2 authorization initiates and returns on the backend origin matching Google Cloud Console
 * redirect URIs, then exchanges a short-lived one-time Redis code over /api/auth/oauth/exchange so
 * the final SameSite=Lax HttpOnly JSESSIONID is issued on the Vercel same-origin domain.
 */
export const OAUTH_BACKEND_URL = (
  import.meta.env.VITE_OAUTH_BACKEND_URL ||
  (typeof window !== "undefined" && window.location.hostname !== "localhost" && !window.location.hostname.includes("127.0.0.1")
    ? "https://proctorx-0zeg.onrender.com"
    : "http://localhost:9080")
).replace(/\/+$/, "");

export const GOOGLE_AUTH_URL = `${OAUTH_BACKEND_URL}/oauth2/authorization/google`;

export const FRONTEND_URL = (
  import.meta.env.VITE_FRONTEND_URL ||
  (typeof window !== "undefined" ? window.location.origin : "http://localhost:5173")
).replace(/\/+$/, "");

export { getCookie, formatApiError };

export function clearCsrfToken() {
  memoryCsrfToken = null;
}

function isPreAuthCsrfExemptUrl(url = "") {
  return (
    url.includes("/Login") ||
    url.includes("/Register") ||
    url.includes("/auth/forgot-password") ||
    url.includes("/auth/reset-password") ||
    url.includes("/auth/oauth/exchange") ||
    url.includes("/auth/csrf")
  );
}

const Client = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    "Content-Type": "application/json"
  },
  withCredentials: true,
  timeout: 120000
});

/**
 * Fetch a fresh CSRF token from an active authenticated HttpSession and store it strictly in JS memory.
 * Concurrent calls coalesce onto a single GET /api/auth/csrf request.
 */
export async function fetchCsrfToken(timeout = 4000) {
  if (csrfRefreshPromise) {
    return csrfRefreshPromise;
  }

  csrfRefreshPromise = (async () => {
    try {
      const response = await Client.get("/auth/csrf", { timeout });
      if (response.data?.active === false) {
        memoryCsrfToken = null;
        return null;
      }
      if (response.data?.token) {
        memoryCsrfToken = response.data.token;
        return memoryCsrfToken;
      }
    } catch (error) {
      console.warn("Unable to fetch CSRF token:", error);
    } finally {
      csrfRefreshPromise = null;
    }
    return memoryCsrfToken;
  })();

  return csrfRefreshPromise;
}

// ==========================================
// REQUEST INTERCEPTOR (Memory CSRF Attachment)
// ==========================================
Client.interceptors.request.use(
  async (config) => {
    const method = config.method ? config.method.toUpperCase() : "GET";
    const url = config.url || "";
    if (["POST", "PUT", "DELETE", "PATCH"].includes(method) && !isPreAuthCsrfExemptUrl(url)) {
      if (!memoryCsrfToken) {
        await fetchCsrfToken();
      }
      if (memoryCsrfToken) {
        config.headers = config.headers || {};
        config.headers["X-XSRF-TOKEN"] = memoryCsrfToken;
      }
    }
    return config;
  },
  (error) => Promise.reject(error)
);

// ==========================================
// RESPONSE INTERCEPTOR (401, 403 CSRF Recovery & Error Diagnostics)
// ==========================================
Client.interceptors.response.use(
  (response) => {
    const url = response.config?.url || "";
    if (url.includes("/Login") || url.includes("/auth/oauth/exchange") || url.includes("/auth/logout") || url.endsWith("/logout")) {
      clearCsrfToken();
    }
    return response;
  },
  async (error) => {
    const originalRequest = error.config;
    error.userMessage = formatApiError(error);
    error.isOffline =
      error.code === "ERR_NETWORK" ||
      error.code === "ECONNREFUSED" ||
      error.message === "Network Error" ||
      (!error.response && Boolean(error.request));

    // 401 Unauthorized handling
    if (error.response?.status === 401) {
      clearCsrfToken();
      const url = originalRequest?.url || "";
      const isPublicAuthCall =
        url.includes("/me") ||
        url.includes("/Login") ||
        url.includes("/Register") ||
        url.includes("/public/") ||
        url.includes("/auth/csrf") ||
        url.includes("/auth/oauth/exchange");

      if (!isPublicAuthCall) {
        try {
          store.dispatch(logout());
          localStorage.clear();
          sessionStorage.clear();
          if (
            typeof window !== "undefined" &&
            window.location.pathname !== "/login" &&
            window.location.pathname !== "/register" &&
            !window.location.pathname.startsWith("/u/") &&
            !window.location.pathname.startsWith("/profile/") &&
            window.location.pathname !== "/"
          ) {
            window.location.href = "/login";
          }
        } catch (e) {
          console.error("Error handling 401 redirect:", e);
        }
      }
      return Promise.reject(error);
    }

    // 403 Forbidden handling (CSRF Token Missing / Rotated / Expired -> regain via HttpOnly session & retry once)
    if (error.response?.status === 403 && originalRequest && !originalRequest._retry) {
      const data = error.response?.data;
      const isCsrfError =
        data?.error === "CSRF_INVALID" ||
        data?.message?.includes?.("CSRF") ||
        data?.error?.includes?.("CSRF");

      if (isCsrfError) {
        originalRequest._retry = true;
        clearCsrfToken();
        try {
          const freshXsrfToken = await fetchCsrfToken();
          if (freshXsrfToken) {
            originalRequest.headers = originalRequest.headers || {};
            originalRequest.headers["X-XSRF-TOKEN"] = freshXsrfToken;
            return Client(originalRequest);
          }
        } catch (retryError) {
          return Promise.reject(retryError);
        }
      }
    }

    return Promise.reject(error);
  }
);

export default Client;

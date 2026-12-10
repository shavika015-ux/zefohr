const API = "/platform/api/v1";
let csrfToken: string | undefined;
let refreshing: Promise<boolean> | undefined;
const ACTIVE_ROLE_KEY = "zefohr_active_role";

export function setActiveRolePreference(roleCode: string | null) {
  try {
    if (roleCode) window.sessionStorage.setItem(ACTIVE_ROLE_KEY, roleCode);
    else window.sessionStorage.removeItem(ACTIVE_ROLE_KEY);
  } catch {
    // The server still validates the selected role on every request.
  }
}

function activeRolePreference() {
  try { return window.sessionStorage.getItem(ACTIVE_ROLE_KEY); }
  catch { return null; }
}

export class ApiError extends Error {
  constructor(message: string, public status: number, public code?: string) {
    super(message);
  }
}

async function parseError(response: Response): Promise<never> {
  const body = await response.json().catch(() => null);
  const message = Array.isArray(body?.message)
    ? body.message.join(" ")
    : body?.message ?? body?.error;
  throw new ApiError(
    typeof message === "string" ? message : "The platform is temporarily unavailable. Please try again.",
    response.status,
    body?.code,
  );
}

export function clearCsrf() {
  csrfToken = undefined;
}

async function refreshSession() {
  if (!refreshing) {
    refreshing = (async () => {
      const csrf = await fetch(`${API}/auth/csrf`, { credentials: "same-origin", cache: "no-store" });
      if (!csrf.ok) return false;
      csrfToken = (await csrf.json()).csrf_token;
      if (!csrfToken) return false;
      const refreshed = await fetch(`${API}/auth/refresh`, {
        method: "POST", credentials: "same-origin", cache: "no-store",
        headers: { "x-csrf-token": csrfToken },
      });
      if (!refreshed.ok) return false;
      csrfToken = (await refreshed.json()).csrf_token;
      return true;
    })().catch(() => false).finally(() => { refreshing = undefined; });
  }
  return refreshing;
}

export async function apiResponse(path: string, init: RequestInit = {}, retry = true): Promise<Response> {
  const headers = new Headers(init.headers);
  const activeRole = activeRolePreference();
  if (activeRole) headers.set("x-active-role", activeRole);
  if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  if (csrfToken && !["GET", "HEAD"].includes(init.method ?? "GET")) {
    headers.set("x-csrf-token", csrfToken);
  }
  let response: Response;
  try {
    response = await fetch(`${API}${path}`, {
      ...init, headers, credentials: "same-origin", cache: "no-store",
    });
  } catch {
    throw new ApiError("Could not reach the platform. Check your connection and try again.", 0);
  }
  if (response.status === 401 && retry && !path.startsWith("/auth/login")) {
    if (await refreshSession()) return apiResponse(path, init, false);
    window.dispatchEvent(new Event("platform:session-expired"));
  }
  if (!response.ok) return parseError(response);
  return response;
}

export async function api<T>(path: string, init: RequestInit = {}, retry = true): Promise<T> {
  const response = await apiResponse(path, init, retry);
  const body = await response.json();
  if (typeof body.csrf_token === "string") csrfToken = body.csrf_token;
  return body as T;
}

export async function downloadInvoice(invoiceNo: string) {
  const response = await apiResponse(`/portal/invoices/${encodeURIComponent(invoiceNo)}/pdf`);
  downloadBlob(await response.blob(), `${invoiceNo.replace(/[^a-z0-9_-]/gi, "")}.pdf`);
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

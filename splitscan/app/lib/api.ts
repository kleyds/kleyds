/**
 * api.ts — tiny typed fetch client with JWT handling.
 *
 * - Access token goes in the Authorization header.
 * - On a 401 we try ONE refresh (rotating the refresh token), retry the
 *   request, and sign the user out if that also fails.
 * - Tokens live in Expo SecureStore (encrypted device storage), never in
 *   plain AsyncStorage.
 *
 * The OpenAI key is NOT here — scanning happens on the server (§2 hard rule).
 */
import Constants from "expo-constants";
import * as SecureStore from "expo-secure-store";

/**
 * Where the SplitScan server lives.
 * Set EXPO_PUBLIC_API_URL in app/.env (see README). On a physical phone this
 * must be your computer's LAN IP (e.g. http://192.168.1.10:4000), NOT
 * localhost — "localhost" on the phone is the phone itself.
 */
export const API_URL: string =
  process.env.EXPO_PUBLIC_API_URL ??
  (Constants.expoConfig?.extra?.apiUrl as string | undefined) ??
  "http://localhost:4000";

const ACCESS_KEY = "splitscan.accessToken";
const REFRESH_KEY = "splitscan.refreshToken";

export const tokenStore = {
  async get() {
    const [access, refresh] = await Promise.all([
      SecureStore.getItemAsync(ACCESS_KEY),
      SecureStore.getItemAsync(REFRESH_KEY),
    ]);
    return { access, refresh };
  },
  async set(accessToken: string, refreshToken: string) {
    await Promise.all([
      SecureStore.setItemAsync(ACCESS_KEY, accessToken),
      SecureStore.setItemAsync(REFRESH_KEY, refreshToken),
    ]);
  },
  async clear() {
    await Promise.all([
      SecureStore.deleteItemAsync(ACCESS_KEY),
      SecureStore.deleteItemAsync(REFRESH_KEY),
    ]);
  },
};

/** The auth provider registers a callback so a dead session signs the UI out. */
let onSessionExpired: (() => void) | null = null;
export function setOnSessionExpired(handler: () => void) {
  onSessionExpired = handler;
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public details?: string[],
  ) {
    super(message);
  }
}

async function parseError(res: Response): Promise<ApiError> {
  try {
    const body = (await res.json()) as { error?: string; details?: string[] };
    return new ApiError(res.status, body.error ?? `Request failed (${res.status})`, body.details);
  } catch {
    return new ApiError(res.status, `Request failed (${res.status})`);
  }
}

async function tryRefresh(): Promise<boolean> {
  const { refresh } = await tokenStore.get();
  if (!refresh) return false;
  try {
    const res = await fetch(`${API_URL}/api/auth/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refreshToken: refresh }),
    });
    if (!res.ok) return false;
    const tokens = (await res.json()) as { accessToken: string; refreshToken: string };
    await tokenStore.set(tokens.accessToken, tokens.refreshToken);
    return true;
  } catch {
    return false;
  }
}

interface RequestOptions {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  body?: unknown; // plain object -> JSON; FormData -> multipart
  auth?: boolean; // default true
}

/** Core request helper. `api<EventDetail>("/api/events/123")` etc. */
export async function api<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = "GET", body, auth = true } = options;

  const doFetch = async (): Promise<Response> => {
    const headers: Record<string, string> = {};
    if (auth) {
      const { access } = await tokenStore.get();
      if (access) headers.Authorization = `Bearer ${access}`;
    }
    let payload: BodyInit | undefined;
    if (body instanceof FormData) {
      payload = body; // let fetch set the multipart boundary header itself
    } else if (body !== undefined) {
      headers["Content-Type"] = "application/json";
      payload = JSON.stringify(body);
    }
    return fetch(`${API_URL}${path}`, { method, headers, body: payload });
  };

  let res = await doFetch();

  // Expired access token? Refresh once and retry.
  if (res.status === 401 && auth) {
    if (await tryRefresh()) {
      res = await doFetch();
    } else {
      await tokenStore.clear();
      onSessionExpired?.();
      throw new ApiError(401, "Session expired — please log in again");
    }
  }

  if (!res.ok) throw await parseError(res);
  return (await res.json()) as T;
}

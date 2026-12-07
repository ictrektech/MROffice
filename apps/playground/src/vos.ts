type Token = { access_token: string; expires_in: number };
type LocaleState = { locale?: string };
type Platform = {
  getState?(): Promise<LocaleState>;
  getLocale?(): Promise<LocaleState>;
  platform?: { getLocale?(): Promise<LocaleState> };
  broadcast?: { on(name: "locale-change" | "user-change", callback: (event: { locale?: string }) => void): (() => void) | undefined };
  api?: { v1000?: { oauth2?: {
    authorize(input: Record<string, string>): Promise<{ code: string; state: string }>;
    token(input: Record<string, string>): Promise<Token>;
  } } };
};

export const vosMode = import.meta.env.BASE_URL === "/app/com.ictrek.mroffice/";
export const vosPlatform = () => (window as Window & { vos_platform?: Platform }).vos_platform;
const clientId = "com.ictrek.mroffice";
const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
let cached: { token: string; expires: number } | undefined;
let inFlight: Promise<string> | undefined;
let generation = 0;
let accountRequests = new AbortController();

export function clearVosToken() {
  generation += 1;
  accountRequests.abort();
  accountRequests = new AbortController();
  cached = undefined;
  inFlight = undefined;
}

async function login(): Promise<string> {
  const current = generation;
  const oauth = vosPlatform()?.api?.v1000?.oauth2;
  if (!oauth || !crypto.subtle) throw new Error("Open MR Office from the VOS portal over HTTPS.");
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const state = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
  const award = await oauth.authorize({
    client_id: clientId, response_type: "code", scope: "openid profile", state,
    code_challenge: challenge, code_challenge_method: "S256",
  });
  if (!award.code || award.state !== state || current !== generation) throw new Error("VOS sign-in changed. Reopen the app.");
  const tokens = await oauth.token({ grant_type: "authorization_code", client_id: clientId, code: award.code, code_verifier: verifier });
  if (!tokens.access_token || current !== generation) throw new Error("VOS sign-in changed. Reopen the app.");
  cached = { token: tokens.access_token, expires: Date.now() + tokens.expires_in * 1000 };
  return cached.token;
}

function accessToken() {
  if (cached && cached.expires - Date.now() > 30000) return Promise.resolve(cached.token);
  if (inFlight) return inFlight;
  const pending = login().finally(() => {
    if (inFlight === pending) inFlight = undefined;
  });
  return inFlight = pending;
}

export async function vosRequest(url: string, options?: RequestInit): Promise<Response> {
  const current = generation;
  const accountSignal = accountRequests.signal;
  const signal = options?.signal ? AbortSignal.any([options.signal, accountSignal]) : accountSignal;
  const headers = new Headers(options?.headers);
  headers.set("authorization", `Bearer ${await accessToken()}`);
  const response = await fetch(url, { ...options, headers, signal, redirect: "error" });
  if (current !== generation) throw new Error("VOS sign-in changed. Reopen the app.");
  if (!response.ok) {
    if (response.status === 401) clearVosToken();
    const result = await response.json().catch(() => null);
    throw Object.assign(new Error(result?.error ?? result?.detail ?? `Request failed (${response.status})`), { status: response.status });
  }
  return response;
}

export const projectRequest = (path = "", options?: RequestInit) => vosRequest(`${import.meta.env.BASE_URL}api/projects${path}`, options);

export interface Project {
  id: string;
  revision: number;
  name: string;
}

export interface DraftReference {
  session: string;
  updated_at: number;
}

export const writingRequest = (path: string, options?: RequestInit) => vosRequest(`${import.meta.env.BASE_URL}writing${path}`, options);

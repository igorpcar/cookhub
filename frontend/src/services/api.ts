import type { ApiErrorEnvelope, AuthResponse } from '../types/auth';
import { authStorage } from './storage';

const API_BASE_URL = (import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '');

const AUTH_NO_REFRESH_PATHS = new Set([
  '/api/v1/auth/login',
  '/api/v1/auth/register',
  '/api/v1/auth/refresh',
]);

let inflightRefresh: Promise<string | null> | null = null;

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly fields?: Record<string, string>;

  constructor(status: number, code: string, message: string, fields?: Record<string, string>) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

function shouldAttemptRefresh(path: string): boolean {
  const pathname = path.split('?')[0];
  return !AUTH_NO_REFRESH_PATHS.has(pathname);
}

function buildHeaders(options: RequestInit, accessToken: string | null): Headers {
  const headers = new Headers(options.headers);
  if (
    !headers.has('Content-Type') &&
    options.body !== undefined &&
    !(options.body instanceof FormData)
  ) {
    headers.set('Content-Type', 'application/json');
  }
  if (accessToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${accessToken}`);
  }
  return headers;
}

export async function refreshSession(): Promise<AuthResponse | null> {
  const refreshToken = authStorage.getRefreshToken();
  if (!refreshToken) {
    return null;
  }

  const response = await fetch(`${API_BASE_URL}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refresh_token: refreshToken }),
  });

  if (!response.ok) {
    if (response.status === 401 || response.status === 422) {
      if (authStorage.getRefreshToken() === refreshToken) {
        authStorage.clear();
      }
    }
    return null;
  }

  const text = await response.text();
  if (!text) return null;

  try {
    const auth = JSON.parse(text) as AuthResponse;
    if (!auth?.tokens?.access_token || !auth?.tokens?.refresh_token) {
      return null;
    }
    // Evita restaurar sessão caso o usuário tenha feito logout durante o refresh.
    if (authStorage.getRefreshToken() !== refreshToken) {
      return null;
    }
    authStorage.saveSession(auth);
    return auth;
  } catch {
    return null;
  }
}

function refreshAccessTokenOnce(): Promise<string | null> {
  if (!inflightRefresh) {
    inflightRefresh = refreshSession()
      .then((auth) => auth?.tokens.access_token ?? null)
      .catch(() => null)
      .finally(() => {
        inflightRefresh = null;
      });
  }
  return inflightRefresh;
}

export async function apiRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const hasExplicitAuth = new Headers(options.headers).has('Authorization');
  const initialToken = hasExplicitAuth ? null : authStorage.getAccessToken();

  let response = await fetch(`${API_BASE_URL}${path}`, {
    ...options,
    headers: buildHeaders(options, initialToken),
  });

  if (response.status === 401 && !hasExplicitAuth && shouldAttemptRefresh(path)) {
    const latestToken = authStorage.getAccessToken();
    const nextToken =
      latestToken && initialToken && latestToken !== initialToken
        ? latestToken
        : await refreshAccessTokenOnce();

    if (nextToken) {
      response = await fetch(`${API_BASE_URL}${path}`, {
        ...options,
        headers: buildHeaders(options, nextToken),
      });
    }
  }

  if (response.status === 204) {
    return undefined as T;
  }

  const text = await response.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }

  if (!response.ok) {
    const envelope = data as ApiErrorEnvelope | null;
    const err = envelope?.error;
    throw new ApiError(
      response.status,
      err?.code ?? 'request_failed',
      err?.message ?? `Erro na requisição (HTTP ${response.status})`,
      err?.fields,
    );
  }

  return data as T;
}

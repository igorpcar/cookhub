import type { AuthResponse, User } from '../types/auth';

const ACCESS_TOKEN_KEY = 'cooktube.access_token';
const REFRESH_TOKEN_KEY = 'cooktube.refresh_token';
const USER_KEY = 'cooktube.user';

export const authStorage = {
  getAccessToken(): string | null {
    return localStorage.getItem(ACCESS_TOKEN_KEY);
  },

  getRefreshToken(): string | null {
    return localStorage.getItem(REFRESH_TOKEN_KEY);
  },

  getUser(): User | null {
    const raw = localStorage.getItem(USER_KEY);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as User;
    } catch {
      return null;
    }
  },

  saveSession(auth: AuthResponse): void {
    localStorage.setItem(ACCESS_TOKEN_KEY, auth.tokens.access_token);
    localStorage.setItem(REFRESH_TOKEN_KEY, auth.tokens.refresh_token);
    localStorage.setItem(USER_KEY, JSON.stringify(auth.user));
  },

  clear(): void {
    localStorage.removeItem(ACCESS_TOKEN_KEY);
    localStorage.removeItem(REFRESH_TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
  },
};

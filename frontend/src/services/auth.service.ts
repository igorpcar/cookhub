import type { AuthResponse, LoginPayload, RegisterPayload, User } from '../types/auth';
import { apiRequest, refreshSession } from './api';
import { authStorage } from './storage';

export const authService = {
  async register(payload: RegisterPayload): Promise<AuthResponse> {
    const data = await apiRequest<AuthResponse>('/api/v1/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    authStorage.saveSession(data);
    return data;
  },

  async login(payload: LoginPayload): Promise<AuthResponse> {
    const data = await apiRequest<AuthResponse>('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    authStorage.saveSession(data);
    return data;
  },

  async refresh(): Promise<AuthResponse | null> {
    return refreshSession();
  },

  async me(): Promise<User> {
    return apiRequest<User>('/api/v1/auth/me', {
      method: 'GET',
    });
  },

  logout(): void {
    authStorage.clear();
  },
};

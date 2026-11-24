import type { PageResult } from '../types/pagination';
import type {
  AddPlaylistPayload,
  ListPlaylistVideosParams,
  Playlist,
  PlaylistListResponse,
  SyncResult,
} from '../types/playlist';
import type { Video } from '../types/recipe';
import { apiRequest } from './api';

export const playlistService = {
  async list(): Promise<Playlist[]> {
    const res = await apiRequest<PlaylistListResponse>('/api/v1/playlists', {
      method: 'GET',
    });
    return res.items ?? [];
  },

  async create(payload: AddPlaylistPayload): Promise<SyncResult> {
    return apiRequest<SyncResult>('/api/v1/playlists', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async sync(id: string): Promise<SyncResult> {
    return apiRequest<SyncResult>(`/api/v1/playlists/${encodeURIComponent(id)}/sync`, {
      method: 'POST',
    });
  },

  async delete(id: string): Promise<void> {
    await apiRequest<void>(`/api/v1/playlists/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  async listVideos(
    playlistId: string,
    params: ListPlaylistVideosParams = {},
  ): Promise<PageResult<Video>> {
    const query = new URLSearchParams();
    if (params.page !== undefined) query.set('page', String(params.page));
    if (params.pageSize !== undefined) query.set('page_size', String(params.pageSize));
    if (params.q && params.q.trim() !== '') query.set('q', params.q.trim());
    if (params.includeRemoved) query.set('include_removed', 'true');

    const qs = query.toString();
    const base = `/api/v1/playlists/${encodeURIComponent(playlistId)}/videos`;
    return apiRequest<PageResult<Video>>(qs ? `${base}?${qs}` : base, {
      method: 'GET',
    });
  },
};

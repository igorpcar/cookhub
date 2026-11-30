import type { PageResult } from '../types/pagination';
import type { ListVideosParams, Video } from '../types/recipe';
import { apiRequest } from './api';

export const videoService = {
  async list(params: ListVideosParams = {}): Promise<PageResult<Video>> {
    const query = new URLSearchParams();
    if (params.page !== undefined) query.set('page', String(params.page));
    if (params.pageSize !== undefined) query.set('page_size', String(params.pageSize));
    if (params.q && params.q.trim() !== '') query.set('q', params.q.trim());
    if (params.playlistId && params.playlistId.trim() !== '') {
      query.set('playlist_id', params.playlistId.trim());
    }
    if (params.includeRemoved) query.set('include_removed', 'true');
    if (params.excludeInRecipes) query.set('exclude_in_recipes', 'true');
    if (params.order) query.set('order', params.order);

    const qs = query.toString();
    const path = qs ? `/api/v1/videos?${qs}` : '/api/v1/videos';
    return apiRequest<PageResult<Video>>(path, { method: 'GET' });
  },
};

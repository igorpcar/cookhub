import type { PageResult } from '../types/pagination';
import type { ListRecipesParams, Recipe, SaveRecipePayload, UploadedImage } from '../types/recipe';
import { apiRequest } from './api';

export const recipeService = {
  async uploadCoverImage(file: File): Promise<UploadedImage> {
    const formData = new FormData();
    formData.append('file', file);
    return apiRequest<UploadedImage>('/api/v1/uploads/recipe-image', {
      method: 'POST',
      body: formData,
    });
  },

  async create(payload: SaveRecipePayload): Promise<Recipe> {
    return apiRequest<Recipe>('/api/v1/recipes', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async update(id: string, payload: SaveRecipePayload): Promise<Recipe> {
    return apiRequest<Recipe>(`/api/v1/recipes/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  async list(params: ListRecipesParams = {}): Promise<PageResult<Recipe>> {
    const query = new URLSearchParams();
    if (params.page !== undefined) query.set('page', String(params.page));
    if (params.pageSize !== undefined) query.set('page_size', String(params.pageSize));
    if (params.q && params.q.trim() !== '') query.set('q', params.q.trim());
    if (params.tag && params.tag.trim() !== '') query.set('tag', params.tag.trim());
    if (params.ingredient && params.ingredient.trim() !== '') {
      query.set('ingredient', params.ingredient.trim());
    }

    const qs = query.toString();
    const path = qs ? `/api/v1/recipes?${qs}` : '/api/v1/recipes';
    return apiRequest<PageResult<Recipe>>(path, { method: 'GET' });
  },

  async getById(id: string): Promise<Recipe> {
    return apiRequest<Recipe>(`/api/v1/recipes/${encodeURIComponent(id)}`, {
      method: 'GET',
    });
  },

  async delete(id: string): Promise<void> {
    await apiRequest<void>(`/api/v1/recipes/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },
};

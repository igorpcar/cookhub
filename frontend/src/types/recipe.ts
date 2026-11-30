export interface Video {
  id: string;
  playlist_id: string;
  user_id: string;
  youtube_video_id: string;
  title: string;
  description: string;
  channel_title: string;
  thumbnail_url: string;
  video_url: string;
  position: number;
  published_at?: string;
  is_removed_from_playlist: boolean;
  recipe_count?: number;
  created_at: string;
  updated_at: string;
}

export interface Ingredient {
  id: string;
  name: string;
  quantity: string;
  unit: string;
  notes?: string;
  position: number;
}

export interface Recipe {
  id: string;
  user_id: string;
  title: string;
  description: string;
  instructions: string;
  prep_time_minutes: number;
  cook_time_minutes: number;
  servings: number;
  difficulty?: string;
  tags: string[];
  image_url?: string;
  ingredients: Ingredient[];
  videos: Video[];
  created_at: string;
  updated_at: string;
}

export interface ListRecipesParams {
  page?: number;
  pageSize?: number;
  q?: string;
  tag?: string;
  ingredient?: string;
}

export interface IngredientInput {
  name: string;
  quantity: string;
  unit: string;
  notes?: string;
}

export interface SaveRecipePayload {
  title: string;
  description: string;
  instructions: string;
  prep_time_minutes: number;
  cook_time_minutes: number;
  servings: number;
  difficulty: string;
  tags: string[];
  image_url: string;
  ingredients: IngredientInput[];
  video_ids: string[];
}

export type VideoOrder = 'asc' | 'desc';

export interface ListVideosParams {
  page?: number;
  pageSize?: number;
  q?: string;
  playlistId?: string;
  includeRemoved?: boolean;
  excludeInRecipes?: boolean;
  order?: VideoOrder;
}

export interface UploadedImage {
  image_url: string;
  storage_key: string;
  content_type: string;
  size: number;
}

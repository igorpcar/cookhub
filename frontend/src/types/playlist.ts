export interface Playlist {
  id: string;
  user_id: string;
  youtube_playlist_id: string;
  source_url: string;
  title: string;
  description: string;
  channel_title: string;
  thumbnail_url: string;
  video_count: number;
  last_synced_at?: string;
  created_at: string;
  updated_at: string;
}

export interface PlaylistListResponse {
  items: Playlist[];
}

export interface AddPlaylistPayload {
  url: string;
}

export interface SyncResult {
  playlist: Playlist;
  added: number;
  updated: number;
  removed: number;
  total: number;
  synced_at: string;
}

export interface ListPlaylistVideosParams {
  page?: number;
  pageSize?: number;
  q?: string;
  includeRemoved?: boolean;
}

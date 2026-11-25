import './playlists.css';

import { createTopbar } from '../../components/topbar';
import type { PageMount } from '../../router/router';
import { ApiError } from '../../services/api';
import { authService } from '../../services/auth.service';
import { playlistService } from '../../services/playlist.service';
import { authStorage } from '../../services/storage';
import type { Playlist } from '../../types/playlist';

function formatDate(iso?: string): string {
  if (!iso) return 'Nunca sincronizada';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('pt-BR', {
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(date);
}

interface PlaylistItemHandlers {
  syncing: boolean;
  deleting: boolean;
  onSync: (playlist: Playlist) => void;
  onDelete: (playlist: Playlist) => void;
}

function createPlaylistItem(playlist: Playlist, handlers: PlaylistItemHandlers): HTMLElement {
  const card = document.createElement('article');
  card.className = 'card playlist-item';

  const info = document.createElement('div');
  info.className = 'playlist-item__info';

  if (playlist.thumbnail_url) {
    const img = document.createElement('img');
    img.className = 'playlist-item__thumb';
    img.src = playlist.thumbnail_url;
    img.alt = playlist.title;
    img.loading = 'lazy';
    info.appendChild(img);
  }

  const textCol = document.createElement('div');
  textCol.className = 'stack stack--sm';

  const title = document.createElement('h3');
  title.className = 'playlist-item__title';
  title.textContent = playlist.title;
  textCol.appendChild(title);

  const metaParts: string[] = [];
  if (playlist.channel_title) metaParts.push(playlist.channel_title);
  metaParts.push(`${playlist.video_count} vídeo(s)`);
  metaParts.push(`Sync: ${formatDate(playlist.last_synced_at)}`);

  const meta = document.createElement('p');
  meta.className = 'text-muted';
  meta.textContent = metaParts.join(' • ');
  textCol.appendChild(meta);

  if (playlist.source_url) {
    const sourceLink = document.createElement('a');
    sourceLink.href = playlist.source_url;
    sourceLink.target = '_blank';
    sourceLink.rel = 'noopener noreferrer';
    sourceLink.className = 'text-muted';
    sourceLink.textContent = 'Abrir no YouTube';
    textCol.appendChild(sourceLink);
  }

  info.appendChild(textCol);

  const actions = document.createElement('div');
  actions.className = 'playlist-item__actions';

  const syncBtn = document.createElement('button');
  syncBtn.type = 'button';
  syncBtn.className = 'btn btn--secondary';
  syncBtn.disabled = handlers.syncing || handlers.deleting;
  syncBtn.textContent = handlers.syncing ? 'Sincronizando...' : 'Sincronizar';
  syncBtn.addEventListener('click', () => handlers.onSync(playlist));

  const deleteBtn = document.createElement('button');
  deleteBtn.type = 'button';
  deleteBtn.className = 'btn btn--danger';
  deleteBtn.disabled = handlers.syncing || handlers.deleting;
  deleteBtn.textContent = handlers.deleting ? 'Excluindo...' : 'Excluir';
  deleteBtn.addEventListener('click', () => handlers.onDelete(playlist));

  actions.append(syncBtn, deleteBtn);
  card.append(info, actions);

  return card;
}

export const mountPlaylistsPage: PageMount = (container, ctx) => {
  if (!authStorage.getAccessToken()) {
    ctx.navigate('/login');
    return;
  }

  document.title = 'Playlists — CookTube';

  const topbar = createTopbar({
    activePath: '/playlists',
    navigate: ctx.navigate,
  });

  const main = document.createElement('main');
  main.className = 'container playlists-main stack';
  main.innerHTML = `
    <section class="playlists-header">
      <h1 class="playlists-header__title">Playlists do YouTube</h1>
      <span id="playlists-total" class="text-muted"></span>
    </section>

    <section class="card stack stack--sm" aria-labelledby="add-playlist-title">
      <h2 id="add-playlist-title" class="playlists-section-title">Adicionar playlist pública</h2>
      <p class="text-muted">Cole a URL ou o ID de uma playlist pública do YouTube para importar os vídeos.</p>
      <form id="playlist-add-form" class="playlist-form" novalidate>
        <div class="field playlist-form__field">
          <input
            id="playlist-url"
            name="url"
            type="text"
            class="field__input"
            placeholder="https://www.youtube.com/playlist?list=..."
            aria-label="URL ou ID da playlist"
            required
          />
          <span id="playlist-url-error" class="field__error" aria-live="polite"></span>
        </div>
        <button id="playlist-add-submit" type="submit" class="btn btn--primary">
          Adicionar playlist
        </button>
      </form>
    </section>

    <div id="playlists-alert" class="alert" role="alert" hidden></div>

    <section id="playlists-list" class="stack" aria-live="polite"></section>
  `;

  container.append(topbar.element, main);

  const totalEl = main.querySelector<HTMLSpanElement>('#playlists-total');
  const addForm = main.querySelector<HTMLFormElement>('#playlist-add-form');
  const urlInput = main.querySelector<HTMLInputElement>('#playlist-url');
  const urlError = main.querySelector<HTMLSpanElement>('#playlist-url-error');
  const addSubmitBtn = main.querySelector<HTMLButtonElement>('#playlist-add-submit');
  const alertBox = main.querySelector<HTMLDivElement>('#playlists-alert');
  const listEl = main.querySelector<HTMLElement>('#playlists-list');

  if (
    !totalEl ||
    !addForm ||
    !urlInput ||
    !urlError ||
    !addSubmitBtn ||
    !alertBox ||
    !listEl
  ) {
    topbar.destroy();
    return;
  }

  let isUnmounted = false;
  let playlists: Playlist[] = [];
  const syncingIds = new Set<string>();
  const deletingIds = new Set<string>();

  const setAlert = (message: string | null, variant: 'error' | 'success' = 'error'): void => {
    if (!message) {
      alertBox.hidden = true;
      alertBox.textContent = '';
      alertBox.className = 'alert';
      return;
    }
    alertBox.textContent = message;
    alertBox.className = `alert alert--${variant}`;
    alertBox.hidden = false;
  };

  const handleAuthError = (err: unknown): boolean => {
    if (err instanceof ApiError && err.status === 401) {
      authService.logout();
      ctx.navigate('/login');
      return true;
    }
    return false;
  };

  const renderPlaylists = (): void => {
    totalEl.textContent =
      playlists.length === 1
        ? '1 playlist cadastrada'
        : `${playlists.length} playlists cadastradas`;

    if (playlists.length === 0) {
      const p = document.createElement('p');
      p.className = 'text-muted';
      p.textContent = 'Você ainda não adicionou nenhuma playlist.';
      listEl.replaceChildren(p);
      return;
    }

    const fragment = document.createDocumentFragment();
    for (const pl of playlists) {
      fragment.appendChild(
        createPlaylistItem(pl, {
          syncing: syncingIds.has(pl.id),
          deleting: deletingIds.has(pl.id),
          onSync: (target) => {
            void handleSyncPlaylist(target);
          },
          onDelete: (target) => {
            void handleDeletePlaylist(target);
          },
        }),
      );
    }
    listEl.replaceChildren(fragment);
  };

  const loadPlaylists = async (): Promise<void> => {
    const loading = document.createElement('p');
    loading.className = 'text-muted';
    loading.textContent = 'Carregando playlists...';
    listEl.replaceChildren(loading);

    try {
      const items = await playlistService.list();
      if (isUnmounted) return;
      playlists = items;
      renderPlaylists();
    } catch (err) {
      if (isUnmounted || handleAuthError(err)) return;
      listEl.replaceChildren();
      setAlert(
        err instanceof ApiError ? err.message : 'Não foi possível carregar suas playlists.',
      );
    }
  };

  const handleAddSubmit = async (event: SubmitEvent): Promise<void> => {
    event.preventDefault();
    urlError.textContent = '';
    setAlert(null);

    const url = urlInput.value.trim();
    if (!url) {
      urlError.textContent = 'Informe a URL ou ID da playlist.';
      return;
    }

    addSubmitBtn.disabled = true;
    addSubmitBtn.textContent = 'Importando...';

    try {
      const result = await playlistService.create({ url });
      if (isUnmounted) return;

      urlInput.value = '';
      setAlert(
        `Playlist "${result.playlist.title}" adicionada (${result.added} vídeos importados).`,
        'success',
      );
      await loadPlaylists();
    } catch (err) {
      if (isUnmounted || handleAuthError(err)) return;

      if (err instanceof ApiError) {
        if (err.fields?.url) {
          urlError.textContent = err.fields.url;
        } else if (err.status === 409) {
          setAlert('Esta playlist já está cadastrada.');
        } else if (err.status === 404) {
          setAlert('Playlist não encontrada ou não é pública no YouTube.');
        } else {
          setAlert(err.message);
        }
      } else {
        setAlert('Não foi possível conectar ao servidor.');
      }
    } finally {
      if (!isUnmounted) {
        addSubmitBtn.disabled = false;
        addSubmitBtn.textContent = 'Adicionar playlist';
      }
    }
  };

  const handleSyncPlaylist = async (playlist: Playlist): Promise<void> => {
    setAlert(null);
    syncingIds.add(playlist.id);
    renderPlaylists();

    try {
      const result = await playlistService.sync(playlist.id);
      if (isUnmounted) return;

      setAlert(
        `Playlist "${result.playlist.title}" sincronizada: +${result.added} novos, ${result.updated} atualizados, ${result.removed} removidos.`,
        'success',
      );
      await loadPlaylists();
    } catch (err) {
      if (isUnmounted || handleAuthError(err)) return;
      setAlert(
        err instanceof ApiError ? err.message : 'Não foi possível sincronizar a playlist.',
      );
    } finally {
      syncingIds.delete(playlist.id);
      if (!isUnmounted) {
        renderPlaylists();
      }
    }
  };

  const handleDeletePlaylist = async (playlist: Playlist): Promise<void> => {
    if (!window.confirm(`Tem certeza que deseja excluir a playlist "${playlist.title}"?`)) {
      return;
    }

    setAlert(null);
    deletingIds.add(playlist.id);
    renderPlaylists();

    try {
      await playlistService.delete(playlist.id);
      if (isUnmounted) return;

      setAlert(`Playlist "${playlist.title}" excluída.`, 'success');
      await loadPlaylists();
    } catch (err) {
      if (isUnmounted || handleAuthError(err)) return;
      setAlert(
        err instanceof ApiError ? err.message : 'Não foi possível excluir a playlist.',
      );
    } finally {
      deletingIds.delete(playlist.id);
      if (!isUnmounted) {
        renderPlaylists();
      }
    }
  };

  addForm.addEventListener('submit', handleAddSubmit);

  void loadPlaylists();

  return () => {
    isUnmounted = true;
    topbar.destroy();
    addForm.removeEventListener('submit', handleAddSubmit);
  };
};

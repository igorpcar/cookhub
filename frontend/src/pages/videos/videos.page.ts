import './videos.css';

import { createTopbar } from '../../components/topbar';
import {
  createVideoPlayerModal,
  getYouTubeVideoUrl,
  isPlainLeftClick,
} from '../../components/video-player-modal';
import type { PageMount } from '../../router/router';
import { ApiError } from '../../services/api';
import { authService } from '../../services/auth.service';
import { playlistService } from '../../services/playlist.service';
import { authStorage } from '../../services/storage';
import { videoService } from '../../services/video.service';
import type { Playlist } from '../../types/playlist';
import type { Video } from '../../types/recipe';

const VIDEOS_PAGE_SIZE = 10;
const SEARCH_DEBOUNCE_MS = 300;

function createVideoCard(
  video: Video,
  onOpen: (video: Video) => void,
  playlistTitle?: string,
): HTMLElement {
  const ytUrl = getYouTubeVideoUrl(video);

  const card = document.createElement('a');
  card.className = 'card video-card';
  card.href = ytUrl;
  card.target = '_blank';
  card.rel = 'noopener noreferrer';
  card.title = `Assistir "${video.title}"`;
  card.addEventListener('click', (event) => {
    if (isPlainLeftClick(event)) {
      event.preventDefault();
      onOpen(video);
    }
  });

  const media = document.createElement('div');
  media.className = 'video-card__media';

  if (video.thumbnail_url) {
    const img = document.createElement('img');
    img.className = 'video-card__thumb';
    img.src = video.thumbnail_url;
    img.alt = video.title;
    img.loading = 'lazy';
    media.appendChild(img);
  } else {
    const placeholder = document.createElement('div');
    placeholder.className = 'video-card__thumb video-card__thumb--placeholder';
    placeholder.textContent = 'Sem miniatura';
    media.appendChild(placeholder);
  }

  const recipeCount = video.recipe_count ?? 0;
  if (recipeCount > 0 || video.is_removed_from_playlist) {
    const badges = document.createElement('div');
    badges.className = 'video-card__badges';

    if (recipeCount > 0) {
      const badge = document.createElement('span');
      badge.className = 'video-card__badge';
      badge.textContent =
        recipeCount === 1 ? 'Em 1 receita' : `Em ${recipeCount} receitas`;
      badges.appendChild(badge);
    }

    if (video.is_removed_from_playlist) {
      const removedBadge = document.createElement('span');
      removedBadge.className = 'video-card__badge';
      removedBadge.textContent = 'Removido';
      badges.appendChild(removedBadge);
    }

    media.appendChild(badges);
  }

  const body = document.createElement('div');
  body.className = 'video-card__body';

  const title = document.createElement('h2');
  title.className = 'video-card__title';
  title.textContent = video.title;
  body.appendChild(title);

  const metaParts: string[] = [];
  if (video.channel_title) metaParts.push(video.channel_title);
  if (playlistTitle) metaParts.push(playlistTitle);
  const meta = document.createElement('p');
  meta.className = 'video-card__meta';
  meta.textContent = metaParts.join(' • ') || 'YouTube';
  body.appendChild(meta);

  card.append(media, body);
  return card;
}

export const mountVideosPage: PageMount = (container, ctx) => {
  if (!authStorage.getAccessToken()) {
    ctx.navigate('/login');
    return;
  }

  document.title = 'Vídeos — CookTube';

  const topbar = createTopbar({
    activePath: '/videos',
    navigate: ctx.navigate,
  });

  const main = document.createElement('main');
  main.className = 'container videos-main stack';
  main.innerHTML = `
    <section class="videos-header">
      <h1 class="videos-header__title">Vídeos</h1>
      <span id="videos-total" class="text-muted"></span>
    </section>

    <form id="videos-filters" class="videos-filters">
      <input
        id="videos-search"
        type="search"
        class="field__input videos-filters__search"
        placeholder="Buscar por título, canal ou descrição..."
        aria-label="Buscar vídeos"
      />
      <select
        id="videos-playlist"
        class="field__input videos-filters__playlist"
        aria-label="Filtrar por playlist"
      >
        <option value="">Todas as playlists</option>
      </select>
      <label class="videos-filters__checkbox">
        <input id="videos-include-removed" type="checkbox" />
        Incluir removidos
      </label>
      <button
        id="videos-toggle-order"
        type="button"
        class="btn btn--secondary"
        aria-pressed="false"
        title="Exibir vídeos do último adicionado para o primeiro"
      >
        Ordem inversa
      </button>
      <button type="submit" class="btn btn--primary">Buscar</button>
      <button id="videos-clear-filters" type="button" class="btn btn--secondary" hidden>
        Limpar
      </button>
    </form>

    <div id="videos-alert" class="alert" role="alert" hidden></div>

    <section id="videos-content" aria-live="polite"></section>

    <nav id="videos-pagination" class="videos-pagination" aria-label="Paginação de vídeos" hidden>
      <span id="videos-page-info" class="text-muted"></span>
      <div class="row">
        <button id="videos-prev" type="button" class="btn btn--secondary btn--sm">Anterior</button>
        <button id="videos-next" type="button" class="btn btn--secondary btn--sm">Próxima</button>
      </div>
    </nav>
  `;

  container.append(topbar.element, main);

  const totalEl = main.querySelector<HTMLSpanElement>('#videos-total');
  const filterForm = main.querySelector<HTMLFormElement>('#videos-filters');
  const searchInput = main.querySelector<HTMLInputElement>('#videos-search');
  const playlistSelect = main.querySelector<HTMLSelectElement>('#videos-playlist');
  const includeRemovedInput = main.querySelector<HTMLInputElement>('#videos-include-removed');
  const toggleOrderBtn = main.querySelector<HTMLButtonElement>('#videos-toggle-order');
  const clearFiltersBtn = main.querySelector<HTMLButtonElement>('#videos-clear-filters');
  const alertBox = main.querySelector<HTMLDivElement>('#videos-alert');
  const contentEl = main.querySelector<HTMLElement>('#videos-content');
  const paginationNav = main.querySelector<HTMLElement>('#videos-pagination');
  const pageInfoEl = main.querySelector<HTMLSpanElement>('#videos-page-info');
  const prevPageBtn = main.querySelector<HTMLButtonElement>('#videos-prev');
  const nextPageBtn = main.querySelector<HTMLButtonElement>('#videos-next');

  if (
    !totalEl ||
    !filterForm ||
    !searchInput ||
    !playlistSelect ||
    !includeRemovedInput ||
    !toggleOrderBtn ||
    !clearFiltersBtn ||
    !alertBox ||
    !contentEl ||
    !paginationNav ||
    !pageInfoEl ||
    !prevPageBtn ||
    !nextPageBtn
  ) {
    topbar.destroy();
    return;
  }

  let isUnmounted = false;
  let currentPage = 1;
  let requestSeq = 0;
  let searchDebounceTimer: number | null = null;
  let reverseOrder = false;
  let currentVideos: Video[] = [];
  const playlistsById = new Map<string, Playlist>();
  const videoPlayerModal = createVideoPlayerModal({
    navigate: ctx.navigate,
    onVideoLinked: () => {
      void loadVideos(currentPage);
    },
  });

  const setAlert = (message: string | null): void => {
    if (!message) {
      alertBox.hidden = true;
      alertBox.textContent = '';
      alertBox.className = 'alert';
      return;
    }
    alertBox.textContent = message;
    alertBox.className = 'alert alert--error';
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

  const renderMessage = (text: string, showImportButton = false): void => {
    const wrapper = document.createElement('div');
    wrapper.className = 'stack stack--sm';

    const p = document.createElement('p');
    p.className = 'text-muted';
    p.textContent = text;
    wrapper.appendChild(p);

    if (showImportButton) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn--primary';
      btn.textContent = 'Importar playlists';
      btn.style.alignSelf = 'flex-start';
      btn.addEventListener('click', () => ctx.navigate('/playlists'));
      wrapper.appendChild(btn);
    }

    contentEl.className = '';
    contentEl.replaceChildren(wrapper);
  };

  const renderGrid = (): void => {
    if (currentVideos.length === 0) return;

    const fragment = document.createDocumentFragment();
    for (const video of currentVideos) {
      const playlistTitle = playlistsById.get(video.playlist_id)?.title;
      fragment.appendChild(
        createVideoCard(video, (target) => videoPlayerModal.open(target), playlistTitle),
      );
    }
    contentEl.className = 'videos-grid';
    contentEl.replaceChildren(fragment);
  };

  const loadPlaylists = async (): Promise<void> => {
    try {
      const playlists = await playlistService.list();
      if (isUnmounted) return;

      playlistsById.clear();
      const currentValue = playlistSelect.value;

      const defaultOption = document.createElement('option');
      defaultOption.value = '';
      defaultOption.textContent = 'Todas as playlists';

      const fragment = document.createDocumentFragment();
      fragment.appendChild(defaultOption);

      for (const pl of playlists) {
        playlistsById.set(pl.id, pl);
        const option = document.createElement('option');
        option.value = pl.id;
        option.textContent = `${pl.title} (${pl.video_count})`;
        fragment.appendChild(option);
      }

      playlistSelect.replaceChildren(fragment);
      playlistSelect.value = playlistsById.has(currentValue) ? currentValue : '';

      if (currentVideos.length > 0) {
        renderGrid();
      }
    } catch (err) {
      if (isUnmounted || handleAuthError(err)) return;
    }
  };

  const loadVideos = async (page: number): Promise<void> => {
    const seq = ++requestSeq;
    currentPage = page;
    setAlert(null);

    const q = searchInput.value.trim();
    const playlistId = playlistSelect.value.trim();
    const includeRemoved = includeRemovedInput.checked;
    clearFiltersBtn.hidden = !q && !playlistId && !includeRemoved;

    currentVideos = [];
    paginationNav.hidden = true;
    renderMessage('Carregando vídeos...');

    try {
      const result = await videoService.list({
        page,
        pageSize: VIDEOS_PAGE_SIZE,
        q,
        playlistId: playlistId || undefined,
        includeRemoved,
        order: reverseOrder ? 'desc' : 'asc',
      });

      if (isUnmounted || seq !== requestSeq) return;

      totalEl.textContent =
        result.total_items === 1
          ? '1 vídeo encontrado'
          : `${result.total_items} vídeos encontrados`;

      if (result.items.length === 0) {
        const hasFilters = Boolean(q || playlistId || includeRemoved);
        renderMessage(
          hasFilters
            ? 'Nenhum vídeo encontrado para os filtros informados.'
            : 'Você ainda não tem vídeos importados. Adicione uma playlist do YouTube para começar.',
          !hasFilters,
        );
        return;
      }

      currentVideos = result.items;
      renderGrid();

      pageInfoEl.textContent = `Página ${result.page} de ${result.total_pages || 1}`;
      prevPageBtn.disabled = !result.has_prev;
      nextPageBtn.disabled = !result.has_next;
      paginationNav.hidden = result.total_pages <= 1;
    } catch (err) {
      if (isUnmounted || seq !== requestSeq || handleAuthError(err)) return;
      contentEl.replaceChildren();
      setAlert(
        err instanceof ApiError ? err.message : 'Não foi possível carregar seus vídeos.',
      );
    }
  };

  const handleFilterSubmit = (event: SubmitEvent): void => {
    event.preventDefault();
    if (searchDebounceTimer !== null) {
      window.clearTimeout(searchDebounceTimer);
      searchDebounceTimer = null;
    }
    void loadVideos(1);
  };

  const handleSearchInput = (): void => {
    if (searchDebounceTimer !== null) {
      window.clearTimeout(searchDebounceTimer);
    }
    searchDebounceTimer = window.setTimeout(() => {
      searchDebounceTimer = null;
      void loadVideos(1);
    }, SEARCH_DEBOUNCE_MS);
  };

  const handleFilterChange = (): void => {
    void loadVideos(1);
  };

  const handleToggleOrder = (): void => {
    reverseOrder = !reverseOrder;
    toggleOrderBtn.setAttribute('aria-pressed', String(reverseOrder));
    toggleOrderBtn.classList.toggle('videos-filters__toggle--active', reverseOrder);
    void loadVideos(1);
  };

  const handleClearFilters = (): void => {
    searchInput.value = '';
    playlistSelect.value = '';
    includeRemovedInput.checked = false;
    if (searchDebounceTimer !== null) {
      window.clearTimeout(searchDebounceTimer);
      searchDebounceTimer = null;
    }
    void loadVideos(1);
  };

  const handlePrevPage = (): void => {
    if (currentPage > 1) {
      void loadVideos(currentPage - 1);
    }
  };

  const handleNextPage = (): void => {
    void loadVideos(currentPage + 1);
  };

  filterForm.addEventListener('submit', handleFilterSubmit);
  searchInput.addEventListener('input', handleSearchInput);
  playlistSelect.addEventListener('change', handleFilterChange);
  includeRemovedInput.addEventListener('change', handleFilterChange);
  toggleOrderBtn.addEventListener('click', handleToggleOrder);
  clearFiltersBtn.addEventListener('click', handleClearFilters);
  prevPageBtn.addEventListener('click', handlePrevPage);
  nextPageBtn.addEventListener('click', handleNextPage);

  void loadPlaylists();
  void loadVideos(1);

  return () => {
    isUnmounted = true;
    if (searchDebounceTimer !== null) {
      window.clearTimeout(searchDebounceTimer);
      searchDebounceTimer = null;
    }
    topbar.destroy();
    videoPlayerModal.destroy();
    filterForm.removeEventListener('submit', handleFilterSubmit);
    searchInput.removeEventListener('input', handleSearchInput);
    playlistSelect.removeEventListener('change', handleFilterChange);
    includeRemovedInput.removeEventListener('change', handleFilterChange);
    toggleOrderBtn.removeEventListener('click', handleToggleOrder);
    clearFiltersBtn.removeEventListener('click', handleClearFilters);
    prevPageBtn.removeEventListener('click', handlePrevPage);
    nextPageBtn.removeEventListener('click', handleNextPage);
  };
};

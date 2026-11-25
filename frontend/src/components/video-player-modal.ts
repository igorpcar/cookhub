import { ApiError } from '../services/api';
import { authService } from '../services/auth.service';
import { recipeService } from '../services/recipe.service';
import type { Recipe, Video } from '../types/recipe';

const YOUTUBE_VIDEO_ID_RE = /^[a-zA-Z0-9_-]{11}$/;
const RECIPE_SEARCH_DEBOUNCE_MS = 250;

let queuedVideoForNewRecipe: Video | null = null;

export function queueVideoForNewRecipe(video: Video): void {
  queuedVideoForNewRecipe = video;
}

export function consumeQueuedVideoForNewRecipe(): Video | null {
  const video = queuedVideoForNewRecipe;
  queuedVideoForNewRecipe = null;
  return video;
}

export function getYouTubeVideoUrl(video: Video): string {
  return (
    video.video_url ||
    `https://www.youtube.com/watch?v=${encodeURIComponent(video.youtube_video_id)}`
  );
}

function isEmbeddableYouTubeId(id: string): boolean {
  return YOUTUBE_VIDEO_ID_RE.test(id);
}

function formatPublishedDate(iso?: string): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat('pt-BR', { dateStyle: 'medium' }).format(date);
}

export function isPlainLeftClick(event: MouseEvent): boolean {
  return (
    event.button === 0 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey
  );
}

export interface VideoPlayerModalOptions {
  navigate?: (path: string) => void;
  onVideoLinked?: (video: Video, recipe: Recipe) => void;
}

export interface VideoPlayerModalInstance {
  open: (video: Video) => void;
  close: () => void;
  destroy: () => void;
}

export function createVideoPlayerModal(
  options: VideoPlayerModalOptions = {},
): VideoPlayerModalInstance {
  const dialog = document.createElement('dialog');
  dialog.className = 'video-player-modal';
  dialog.setAttribute('aria-labelledby', 'video-player-modal-title');
  dialog.innerHTML = `
    <header class="video-player-modal__header">
      <h2 id="video-player-modal-title" class="video-player-modal__title"></h2>
      <button type="button" class="btn btn--secondary btn--sm" data-action="close">Fechar</button>
    </header>
    <div class="video-player-modal__body">
      <div class="video-player-modal__stage" data-role="stage"></div>
      <div class="video-player-modal__description" data-role="description" hidden></div>
    </div>
    <section class="video-player-modal__assign" data-role="assign-panel" hidden>
      <div class="video-player-modal__assign-header">
        <span class="video-player-modal__assign-title">Adicionar vídeo a uma receita</span>
        <button type="button" class="btn btn--primary btn--sm" data-action="new-recipe">
          + Nova receita com este vídeo
        </button>
      </div>
      <div class="alert video-player-modal__assign-alert" role="alert" data-role="assign-alert" hidden></div>
      <input
        type="search"
        class="field__input"
        placeholder="Buscar receita existente..."
        aria-label="Buscar receita existente"
        data-role="assign-search"
      />
      <div class="video-player-modal__assign-list" data-role="assign-list" aria-live="polite"></div>
    </section>
    <footer class="video-player-modal__footer">
      <span class="text-muted" data-role="meta"></span>
      <div class="row">
        <button
          type="button"
          class="btn btn--secondary"
          data-action="toggle-assign"
          aria-expanded="false"
        >
          + Adicionar à receita
        </button>
        <a
          class="btn btn--primary"
          data-role="youtube-link"
          target="_blank"
          rel="noopener noreferrer"
        >
          Abrir no YouTube
        </a>
      </div>
    </footer>
  `;

  document.body.appendChild(dialog);

  const titleEl = dialog.querySelector<HTMLHeadingElement>('#video-player-modal-title');
  const closeBtn = dialog.querySelector<HTMLButtonElement>('[data-action="close"]');
  const stageEl = dialog.querySelector<HTMLDivElement>('[data-role="stage"]');
  const descEl = dialog.querySelector<HTMLDivElement>('[data-role="description"]');
  const metaEl = dialog.querySelector<HTMLSpanElement>('[data-role="meta"]');
  const ytLink = dialog.querySelector<HTMLAnchorElement>('[data-role="youtube-link"]');
  const toggleAssignBtn = dialog.querySelector<HTMLButtonElement>('[data-action="toggle-assign"]');
  const assignPanel = dialog.querySelector<HTMLElement>('[data-role="assign-panel"]');
  const newRecipeBtn = dialog.querySelector<HTMLButtonElement>('[data-action="new-recipe"]');
  const assignAlert = dialog.querySelector<HTMLDivElement>('[data-role="assign-alert"]');
  const assignSearch = dialog.querySelector<HTMLInputElement>('[data-role="assign-search"]');
  const assignList = dialog.querySelector<HTMLDivElement>('[data-role="assign-list"]');

  if (newRecipeBtn && !options.navigate) {
    newRecipeBtn.hidden = true;
  }

  let currentVideo: Video | null = null;
  let isDestroyed = false;
  let isAssignOpen = false;
  let searchTimer: number | null = null;
  let searchSeq = 0;
  let loadedRecipes: Recipe[] = [];
  const linkingRecipeIds = new Set<string>();

  const cancelSearchTimer = (): void => {
    if (searchTimer !== null) {
      window.clearTimeout(searchTimer);
      searchTimer = null;
    }
  };

  const setAssignAlert = (
    message: string | null,
    variant: 'error' | 'success' = 'error',
    openRecipeId?: string,
  ): void => {
    if (!assignAlert) return;
    if (!message) {
      assignAlert.hidden = true;
      assignAlert.replaceChildren();
      assignAlert.className = 'alert video-player-modal__assign-alert';
      return;
    }

    const msgSpan = document.createElement('span');
    msgSpan.textContent = message;
    const nodes: Node[] = [msgSpan];

    if (openRecipeId && options.navigate) {
      const openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'btn btn--secondary btn--sm';
      openBtn.textContent = 'Ver receita';
      openBtn.addEventListener('click', () => {
        close();
        options.navigate?.(`/recipes/${openRecipeId}`);
      });
      nodes.push(openBtn);
    }

    assignAlert.className = `alert alert--${variant} video-player-modal__assign-alert`;
    assignAlert.replaceChildren(...nodes);
    assignAlert.hidden = false;
  };

  const setAssignPanelOpen = (openState: boolean): void => {
    isAssignOpen = openState;
    if (assignPanel) assignPanel.hidden = !openState;
    if (toggleAssignBtn) {
      toggleAssignBtn.setAttribute('aria-expanded', String(openState));
      toggleAssignBtn.classList.toggle('video-player-modal__assign-btn--active', openState);
      toggleAssignBtn.textContent = openState ? 'Fechar receitas' : '+ Adicionar à receita';
    }
    if (!openState) {
      cancelSearchTimer();
      setAssignAlert(null);
    }
  };

  const renderAssignMessage = (text: string): void => {
    if (!assignList) return;
    const p = document.createElement('p');
    p.className = 'text-muted';
    p.textContent = text;
    assignList.replaceChildren(p);
  };

  const renderRecipeList = (): void => {
    if (!assignList || !currentVideo) return;

    if (loadedRecipes.length === 0) {
      const q = assignSearch?.value.trim() ?? '';
      renderAssignMessage(
        q
          ? 'Nenhuma receita encontrada para esta busca.'
          : 'Você ainda não tem receitas salvas. Crie uma nova receita com este vídeo acima.',
      );
      return;
    }

    const video = currentVideo;
    const fragment = document.createDocumentFragment();

    for (const recipe of loadedRecipes) {
      const row = document.createElement('div');
      row.className = 'video-player-modal__recipe-row';

      const info = document.createElement('div');
      info.className = 'video-player-modal__recipe-info';

      const title = document.createElement('span');
      title.className = 'video-player-modal__recipe-title';
      title.textContent = recipe.title;
      title.title = recipe.title;

      const meta = document.createElement('span');
      meta.className = 'text-muted';
      meta.textContent = `${recipe.videos.length} vídeo(s)`;

      info.append(title, meta);

      const alreadyLinked = recipe.videos.some((v) => v.id === video.id);
      const isLinking = linkingRecipeIds.has(recipe.id);

      const actionBtn = document.createElement('button');
      actionBtn.type = 'button';
      if (alreadyLinked) {
        actionBtn.className = 'btn btn--secondary btn--sm';
        actionBtn.textContent = 'Já vinculado ✓';
        actionBtn.disabled = true;
      } else {
        actionBtn.className = 'btn btn--secondary btn--sm';
        actionBtn.textContent = isLinking ? 'Adicionando...' : 'Adicionar';
        actionBtn.disabled = isLinking;
        actionBtn.addEventListener('click', () => {
          void handleLinkToRecipe(recipe, video);
        });
      }

      row.append(info, actionBtn);
      fragment.appendChild(row);
    }

    assignList.replaceChildren(fragment);
  };

  const loadRecipes = async (): Promise<void> => {
    if (!currentVideo) return;
    const seq = ++searchSeq;
    renderAssignMessage('Carregando receitas...');

    try {
      const res = await recipeService.list({
        page: 1,
        pageSize: 20,
        q: assignSearch?.value.trim() ?? '',
      });
      if (isDestroyed || seq !== searchSeq || !isAssignOpen) return;
      loadedRecipes = res.items;
      renderRecipeList();
    } catch (err) {
      if (isDestroyed || seq !== searchSeq) return;
      if (err instanceof ApiError && err.status === 401) {
        close();
        authService.logout();
        options.navigate?.('/login');
        return;
      }
      renderAssignMessage('');
      setAssignAlert(
        err instanceof ApiError ? err.message : 'Não foi possível carregar suas receitas.',
      );
    }
  };

  const handleLinkToRecipe = async (recipe: Recipe, video: Video): Promise<void> => {
    setAssignAlert(null);
    linkingRecipeIds.add(recipe.id);
    renderRecipeList();

    try {
      const fresh = await recipeService.getById(recipe.id);
      if (isDestroyed) return;

      const existingVideoIds = fresh.videos.map((v) => v.id);
      const nextVideoIds = existingVideoIds.includes(video.id)
        ? existingVideoIds
        : [...existingVideoIds, video.id];

      const updated = await recipeService.update(fresh.id, {
        title: fresh.title,
        description: fresh.description,
        instructions: fresh.instructions,
        prep_time_minutes: fresh.prep_time_minutes,
        cook_time_minutes: fresh.cook_time_minutes,
        servings: fresh.servings,
        difficulty: fresh.difficulty ?? '',
        tags: fresh.tags,
        image_url: fresh.image_url ?? '',
        ingredients: fresh.ingredients.map((ing) => ({
          name: ing.name,
          quantity: ing.quantity,
          unit: ing.unit,
          notes: ing.notes,
        })),
        video_ids: nextVideoIds,
      });

      if (isDestroyed) return;

      loadedRecipes = loadedRecipes.map((r) => (r.id === updated.id ? updated : r));
      setAssignAlert(
        `Vídeo adicionado à receita "${updated.title}".`,
        'success',
        updated.id,
      );
      options.onVideoLinked?.(video, updated);
    } catch (err) {
      if (isDestroyed) return;
      if (err instanceof ApiError && err.status === 401) {
        close();
        authService.logout();
        options.navigate?.('/login');
        return;
      }
      setAssignAlert(
        err instanceof ApiError
          ? err.message
          : 'Não foi possível adicionar o vídeo à receita.',
      );
    } finally {
      linkingRecipeIds.delete(recipe.id);
      if (!isDestroyed && isAssignOpen) {
        renderRecipeList();
      }
    }
  };

  const stopPlayback = (): void => {
    stageEl?.replaceChildren();
    setAssignPanelOpen(false);
    if (assignSearch) assignSearch.value = '';
    loadedRecipes = [];
    linkingRecipeIds.clear();
  };

  const close = (): void => {
    stopPlayback();
    if (dialog.open) {
      dialog.close();
    }
  };

  const open = (video: Video): void => {
    if (!titleEl || !stageEl || !descEl || !metaEl || !ytLink) return;

    currentVideo = video;
    setAssignPanelOpen(false);
    if (assignSearch) assignSearch.value = '';
    loadedRecipes = [];
    linkingRecipeIds.clear();

    titleEl.textContent = video.title;

    const ytUrl = getYouTubeVideoUrl(video);
    ytLink.href = ytUrl;

    const metaParts: string[] = [];
    if (video.channel_title) metaParts.push(video.channel_title);
    const published = formatPublishedDate(video.published_at);
    if (published) metaParts.push(published);
    metaEl.textContent = metaParts.join(' • ') || 'YouTube';

    if (video.description && video.description.trim() !== '') {
      descEl.textContent = video.description;
      descEl.hidden = false;
    } else {
      descEl.textContent = '';
      descEl.hidden = true;
    }

    if (isEmbeddableYouTubeId(video.youtube_video_id)) {
      const iframe = document.createElement('iframe');
      iframe.className = 'video-player-modal__iframe';
      iframe.src = `https://www.youtube.com/embed/${encodeURIComponent(video.youtube_video_id)}?autoplay=1&rel=0`;
      iframe.title = video.title;
      iframe.allow =
        'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture';
      iframe.allowFullscreen = true;
      stageEl.replaceChildren(iframe);
    } else {
      const fallback = document.createElement('div');
      fallback.className = 'video-player-modal__fallback';
      if (video.thumbnail_url) {
        const img = document.createElement('img');
        img.className = 'video-player-modal__fallback-thumb';
        img.src = video.thumbnail_url;
        img.alt = video.title;
        fallback.appendChild(img);
      }
      const msg = document.createElement('p');
      msg.textContent = 'Prévia incorporada indisponível para este vídeo.';
      fallback.appendChild(msg);
      stageEl.replaceChildren(fallback);
    }

    if (!dialog.open) {
      dialog.showModal();
    }
  };

  const handleToggleAssign = (): void => {
    const nextState = !isAssignOpen;
    setAssignPanelOpen(nextState);
    if (nextState) {
      void loadRecipes();
      assignSearch?.focus();
    }
  };

  const handleNewRecipeClick = (): void => {
    if (!currentVideo || !options.navigate) return;
    queueVideoForNewRecipe(currentVideo);
    close();
    options.navigate('/recipes/new');
  };

  const handleAssignSearchInput = (): void => {
    cancelSearchTimer();
    searchTimer = window.setTimeout(() => {
      searchTimer = null;
      void loadRecipes();
    }, RECIPE_SEARCH_DEBOUNCE_MS);
  };

  const handleBackdropClick = (event: MouseEvent): void => {
    if (event.target === dialog) {
      close();
    }
  };

  closeBtn?.addEventListener('click', close);
  toggleAssignBtn?.addEventListener('click', handleToggleAssign);
  newRecipeBtn?.addEventListener('click', handleNewRecipeClick);
  assignSearch?.addEventListener('input', handleAssignSearchInput);
  dialog.addEventListener('click', handleBackdropClick);
  dialog.addEventListener('close', stopPlayback);

  const destroy = (): void => {
    isDestroyed = true;
    cancelSearchTimer();
    close();
    closeBtn?.removeEventListener('click', close);
    toggleAssignBtn?.removeEventListener('click', handleToggleAssign);
    newRecipeBtn?.removeEventListener('click', handleNewRecipeClick);
    assignSearch?.removeEventListener('input', handleAssignSearchInput);
    dialog.removeEventListener('click', handleBackdropClick);
    dialog.removeEventListener('close', stopPlayback);
    dialog.remove();
  };

  return { open, close, destroy };
}

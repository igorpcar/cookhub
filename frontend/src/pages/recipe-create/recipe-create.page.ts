import './recipe-create.css';

import { createTopbar } from '../../components/topbar';
import type { PageMount } from '../../router/router';
import { ApiError } from '../../services/api';
import { authService } from '../../services/auth.service';
import { playlistService } from '../../services/playlist.service';
import { recipeService } from '../../services/recipe.service';
import { authStorage } from '../../services/storage';
import { videoService } from '../../services/video.service';
import type { IngredientInput, Video } from '../../types/recipe';

const VIDEOS_PAGE_SIZE = 6;
const SEARCH_DEBOUNCE_MS = 300;

function parseNonNegativeInt(raw: string): number {
  const trimmed = raw.trim();
  if (!trimmed) return 0;
  const parsed = Number.parseInt(trimmed, 10);
  if (Number.isNaN(parsed) || parsed < 0) return -1;
  return parsed;
}

function parseTags(raw: string): string[] {
  return raw
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);
}

interface IngredientRowRefs {
  row: HTMLDivElement;
  nameInput: HTMLInputElement;
  quantityInput: HTMLInputElement;
  unitInput: HTMLInputElement;
  notesInput: HTMLInputElement;
  removeBtn: HTMLButtonElement;
}

function createIngredientRow(onRemove: (refs: IngredientRowRefs) => void): IngredientRowRefs {
  const row = document.createElement('div');
  row.className = 'ingredient-row';

  const nameInput = document.createElement('input');
  nameInput.type = 'text';
  nameInput.className = 'field__input ingredient-row__name';
  nameInput.placeholder = 'Ingrediente (ex: Farinha de trigo)';
  nameInput.setAttribute('aria-label', 'Nome do ingrediente');

  const quantityInput = document.createElement('input');
  quantityInput.type = 'text';
  quantityInput.className = 'field__input';
  quantityInput.placeholder = 'Qtd.';
  quantityInput.setAttribute('aria-label', 'Quantidade');

  const unitInput = document.createElement('input');
  unitInput.type = 'text';
  unitInput.className = 'field__input';
  unitInput.placeholder = 'Unidade';
  unitInput.setAttribute('aria-label', 'Unidade');

  const notesInput = document.createElement('input');
  notesInput.type = 'text';
  notesInput.className = 'field__input ingredient-row__notes';
  notesInput.placeholder = 'Observação (opcional)';
  notesInput.setAttribute('aria-label', 'Observação do ingrediente');

  const removeBtn = document.createElement('button');
  removeBtn.type = 'button';
  removeBtn.className = 'btn btn--secondary btn--sm';
  removeBtn.textContent = 'Remover';
  removeBtn.setAttribute('aria-label', 'Remover ingrediente');

  const refs: IngredientRowRefs = {
    row,
    nameInput,
    quantityInput,
    unitInput,
    notesInput,
    removeBtn,
  };

  removeBtn.addEventListener('click', () => onRemove(refs));
  row.append(nameInput, quantityInput, unitInput, notesInput, removeBtn);

  return refs;
}

interface VideoCardHandlers {
  selectedOrder: number | null;
  onToggleSelect: (video: Video) => void;
}

function createVideoPickerCard(video: Video, handlers: VideoCardHandlers): HTMLElement {
  const isSelected = handlers.selectedOrder !== null;
  const recipeCount = video.recipe_count ?? 0;
  const isAlreadyInRecipe = recipeCount > 0;

  const card = document.createElement('article');
  card.className = 'video-picker-card';
  if (isSelected) card.classList.add('video-picker-card--selected');
  if (isAlreadyInRecipe) card.classList.add('video-picker-card--used');

  const link = document.createElement('a');
  link.className = 'video-picker-card__link';
  link.href = video.video_url || `https://www.youtube.com/watch?v=${encodeURIComponent(video.youtube_video_id)}`;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.title = `Abrir "${video.title}" no YouTube`;

  const media = document.createElement('div');
  media.className = 'video-picker-card__media';

  if (video.thumbnail_url) {
    const img = document.createElement('img');
    img.className = 'video-picker-card__thumb';
    img.src = video.thumbnail_url;
    img.alt = video.title;
    img.loading = 'lazy';
    media.appendChild(img);
  } else {
    const placeholder = document.createElement('div');
    placeholder.className = 'video-picker-card__thumb video-picker-card__thumb--placeholder';
    placeholder.textContent = 'Sem miniatura';
    media.appendChild(placeholder);
  }

  if (isAlreadyInRecipe) {
    const usedBadge = document.createElement('span');
    usedBadge.className = 'video-picker-card__used-badge';
    usedBadge.textContent =
      recipeCount === 1 ? 'Já em receita' : `Em ${recipeCount} receitas`;
    media.appendChild(usedBadge);
  }

  if (isSelected) {
    const badge = document.createElement('span');
    badge.className = 'video-picker-card__badge';
    badge.textContent = `#${handlers.selectedOrder}`;
    media.appendChild(badge);
  }

  const title = document.createElement('h3');
  title.className = 'video-picker-card__title';
  title.textContent = video.title;

  link.append(media, title);

  if (video.channel_title) {
    const channel = document.createElement('p');
    channel.className = 'text-muted';
    channel.textContent = video.channel_title;
    link.appendChild(channel);
  }

  const selectBtn = document.createElement('button');
  selectBtn.type = 'button';
  selectBtn.className = isSelected
    ? 'btn btn--sm video-picker-card__select-btn video-picker-card__btn--selected'
    : 'btn btn--primary btn--sm video-picker-card__select-btn';
  selectBtn.textContent = isSelected ? 'Selecionado ✓' : 'Selecionar';
  selectBtn.setAttribute('aria-pressed', String(isSelected));
  selectBtn.addEventListener('click', () => handlers.onToggleSelect(video));

  card.append(link, selectBtn);
  return card;
}

export const mountRecipeCreatePage: PageMount = (container, ctx) => {
  if (!authStorage.getAccessToken()) {
    ctx.navigate('/login');
    return;
  }

  document.title = 'Nova Receita — CookHub';

  const topbar = createTopbar({
    activePath: '/',
    navigate: ctx.navigate,
  });

  const main = document.createElement('main');
  main.className = 'container recipe-create-main stack';
  main.innerHTML = `
    <section class="recipe-create-header">
      <div class="stack stack--sm">
        <h1 class="recipe-create-header__title">Nova Receita</h1>
        <p class="text-muted">Preencha os dados da receita e vincule um ou mais vídeos das suas playlists.</p>
      </div>
      <button id="create-back" type="button" class="btn btn--secondary">← Voltar</button>
    </section>

    <div id="create-alert" class="alert" role="alert" hidden></div>

    <form id="recipe-create-form" class="card stack" novalidate>
      <div class="recipe-videos-field">
        <div class="recipe-videos-field__header">
          <div class="stack stack--sm">
            <h2 class="recipe-create__section-title">Vídeos vinculados</h2>
            <span id="form-videos-summary" class="text-muted">Nenhum vídeo selecionado (opcional).</span>
          </div>
          <div class="row">
            <button id="selected-videos-clear" type="button" class="btn btn--secondary btn--sm" hidden>
              Limpar seleção
            </button>
            <button id="open-videos-modal" type="button" class="btn btn--primary">
              Selecionar vídeos
            </button>
          </div>
        </div>
        <div id="selected-videos-list" class="selected-videos__list" hidden></div>
      </div>

      <div class="field">
        <label for="recipe-title" class="field__label">Título *</label>
        <input
          id="recipe-title"
          name="title"
          type="text"
          class="field__input"
          placeholder="Ex: Almôndegas suecas com molho cremoso"
          required
        />
        <span id="recipe-title-error" class="field__error" aria-live="polite"></span>
      </div>

      <div class="field">
        <label for="recipe-description" class="field__label">Descrição</label>
        <textarea
          id="recipe-description"
          name="description"
          class="field__input recipe-form__textarea"
          rows="3"
          placeholder="Resumo da receita, dicas ou contexto..."
        ></textarea>
      </div>

      <div class="recipe-form__meta-grid">
        <div class="field">
          <label for="recipe-prep-time" class="field__label">Preparo (min)</label>
          <input
            id="recipe-prep-time"
            name="prep_time_minutes"
            type="number"
            min="0"
            class="field__input"
            placeholder="0"
          />
          <span id="recipe-prep-error" class="field__error" aria-live="polite"></span>
        </div>

        <div class="field">
          <label for="recipe-cook-time" class="field__label">Cozimento (min)</label>
          <input
            id="recipe-cook-time"
            name="cook_time_minutes"
            type="number"
            min="0"
            class="field__input"
            placeholder="0"
          />
          <span id="recipe-cook-error" class="field__error" aria-live="polite"></span>
        </div>

        <div class="field">
          <label for="recipe-servings" class="field__label">Porções</label>
          <input
            id="recipe-servings"
            name="servings"
            type="number"
            min="0"
            class="field__input"
            placeholder="0"
          />
          <span id="recipe-servings-error" class="field__error" aria-live="polite"></span>
        </div>

        <div class="field">
          <label for="recipe-difficulty" class="field__label">Dificuldade</label>
          <select id="recipe-difficulty" name="difficulty" class="field__input">
            <option value="">Não informada</option>
            <option value="easy">Fácil</option>
            <option value="medium">Média</option>
            <option value="hard">Difícil</option>
          </select>
        </div>
      </div>

      <div class="recipe-form__two-col">
        <div class="field">
          <label for="recipe-tags" class="field__label">Tags</label>
          <input
            id="recipe-tags"
            name="tags"
            type="text"
            class="field__input"
            placeholder="massa, jantar, rápida (separadas por vírgula)"
          />
        </div>

        <div class="field">
          <label for="recipe-image-url" class="field__label">URL da imagem de capa (opcional)</label>
          <input
            id="recipe-image-url"
            name="image_url"
            type="url"
            class="field__input"
            placeholder="https://..."
          />
          <span class="text-muted">Se vazio, usa a miniatura do 1º vídeo selecionado.</span>
        </div>
      </div>

      <div class="stack stack--sm">
        <div class="recipe-form__ingredients-header">
          <label class="field__label">Ingredientes</label>
          <button id="add-ingredient-btn" type="button" class="btn btn--secondary btn--sm">
            + Adicionar ingrediente
          </button>
        </div>
        <div id="ingredients-list" class="stack stack--sm"></div>
        <span id="recipe-ingredients-error" class="field__error" aria-live="polite"></span>
      </div>

      <div class="field">
        <label for="recipe-instructions" class="field__label">Modo de preparo</label>
        <textarea
          id="recipe-instructions"
          name="instructions"
          class="field__input recipe-form__textarea"
          rows="6"
          placeholder="Passo a passo do preparo..."
        ></textarea>
      </div>

      <div class="recipe-form__footer">
        <span class="text-muted">* Campos obrigatórios</span>
        <div class="row">
          <button id="create-cancel" type="button" class="btn btn--secondary">Cancelar</button>
          <button id="create-submit" type="submit" class="btn btn--primary">Criar receita</button>
        </div>
      </div>
    </form>

    <dialog id="video-picker-modal" class="video-modal" aria-labelledby="video-modal-title">
      <header class="video-modal__header">
        <div class="row">
          <h2 id="video-modal-title" class="video-modal__title">Selecionar vídeos</h2>
          <span id="video-modal-selected-count" class="tag">0 selecionado(s)</span>
        </div>
        <button id="video-modal-close" type="button" class="btn btn--secondary btn--sm">Fechar</button>
      </header>

      <div class="video-modal__toolbar">
        <form id="video-picker-filters" class="video-modal__filters">
          <input
            id="video-picker-search"
            type="search"
            class="field__input video-modal__search"
            placeholder="Pesquisar por título, canal ou descrição..."
            aria-label="Pesquisar vídeos"
          />
          <select
            id="video-picker-playlist"
            class="field__input video-modal__playlist"
            aria-label="Filtrar por playlist"
          >
            <option value="">Todas as playlists</option>
          </select>
          <button type="submit" class="btn btn--primary">Buscar</button>
          <button id="video-picker-clear-filters" type="button" class="btn btn--secondary" hidden>
            Limpar
          </button>
        </form>
        <div class="video-modal__toolbar-meta">
          <span id="video-picker-associated-hint" class="text-muted">
            Ocultando vídeos já associados a receitas.
          </span>
          <button
            id="video-picker-toggle-associated"
            type="button"
            class="btn btn--secondary btn--sm"
            aria-pressed="false"
          >
            Mostrar vídeos já usados
          </button>
        </div>
      </div>

      <div class="video-modal__body">
        <div id="video-picker-content" aria-live="polite"></div>
      </div>

      <footer class="video-modal__footer">
        <span id="video-picker-page-info" class="text-muted"></span>
        <div class="row">
          <button id="video-picker-prev" type="button" class="btn btn--secondary btn--sm" disabled>
            Anterior
          </button>
          <button id="video-picker-next" type="button" class="btn btn--secondary btn--sm" disabled>
            Próxima
          </button>
          <button id="video-modal-done" type="button" class="btn btn--primary btn--sm">
            Concluir
          </button>
        </div>
      </footer>
    </dialog>
  `;

  container.append(topbar.element, main);

  const backBtn = main.querySelector<HTMLButtonElement>('#create-back');
  const cancelBtn = main.querySelector<HTMLButtonElement>('#create-cancel');
  const alertBox = main.querySelector<HTMLDivElement>('#create-alert');

  const openModalBtn = main.querySelector<HTMLButtonElement>('#open-videos-modal');
  const clearSelectedBtn = main.querySelector<HTMLButtonElement>('#selected-videos-clear');
  const selectedListEl = main.querySelector<HTMLDivElement>('#selected-videos-list');
  const formVideosSummary = main.querySelector<HTMLSpanElement>('#form-videos-summary');

  const modal = main.querySelector<HTMLDialogElement>('#video-picker-modal');
  const modalCloseBtn = main.querySelector<HTMLButtonElement>('#video-modal-close');
  const modalDoneBtn = main.querySelector<HTMLButtonElement>('#video-modal-done');
  const modalSelectedCount = main.querySelector<HTMLSpanElement>('#video-modal-selected-count');

  const filterForm = main.querySelector<HTMLFormElement>('#video-picker-filters');
  const searchInput = main.querySelector<HTMLInputElement>('#video-picker-search');
  const playlistSelect = main.querySelector<HTMLSelectElement>('#video-picker-playlist');
  const clearFiltersBtn = main.querySelector<HTMLButtonElement>('#video-picker-clear-filters');
  const associatedHintEl = main.querySelector<HTMLSpanElement>('#video-picker-associated-hint');
  const toggleAssociatedBtn = main.querySelector<HTMLButtonElement>('#video-picker-toggle-associated');
  const pickerContentEl = main.querySelector<HTMLDivElement>('#video-picker-content');
  const pageInfoEl = main.querySelector<HTMLSpanElement>('#video-picker-page-info');
  const prevPageBtn = main.querySelector<HTMLButtonElement>('#video-picker-prev');
  const nextPageBtn = main.querySelector<HTMLButtonElement>('#video-picker-next');

  const recipeForm = main.querySelector<HTMLFormElement>('#recipe-create-form');
  const titleInput = main.querySelector<HTMLInputElement>('#recipe-title');
  const titleError = main.querySelector<HTMLSpanElement>('#recipe-title-error');
  const descInput = main.querySelector<HTMLTextAreaElement>('#recipe-description');
  const prepInput = main.querySelector<HTMLInputElement>('#recipe-prep-time');
  const prepError = main.querySelector<HTMLSpanElement>('#recipe-prep-error');
  const cookInput = main.querySelector<HTMLInputElement>('#recipe-cook-time');
  const cookError = main.querySelector<HTMLSpanElement>('#recipe-cook-error');
  const servingsInput = main.querySelector<HTMLInputElement>('#recipe-servings');
  const servingsError = main.querySelector<HTMLSpanElement>('#recipe-servings-error');
  const difficultySelect = main.querySelector<HTMLSelectElement>('#recipe-difficulty');
  const tagsInput = main.querySelector<HTMLInputElement>('#recipe-tags');
  const imageUrlInput = main.querySelector<HTMLInputElement>('#recipe-image-url');
  const addIngredientBtn = main.querySelector<HTMLButtonElement>('#add-ingredient-btn');
  const ingredientsListEl = main.querySelector<HTMLDivElement>('#ingredients-list');
  const ingredientsError = main.querySelector<HTMLSpanElement>('#recipe-ingredients-error');
  const instructionsInput = main.querySelector<HTMLTextAreaElement>('#recipe-instructions');
  const submitBtn = main.querySelector<HTMLButtonElement>('#create-submit');

  if (
    !backBtn ||
    !cancelBtn ||
    !alertBox ||
    !openModalBtn ||
    !clearSelectedBtn ||
    !selectedListEl ||
    !formVideosSummary ||
    !modal ||
    !modalCloseBtn ||
    !modalDoneBtn ||
    !modalSelectedCount ||
    !filterForm ||
    !searchInput ||
    !playlistSelect ||
    !clearFiltersBtn ||
    !associatedHintEl ||
    !toggleAssociatedBtn ||
    !pickerContentEl ||
    !pageInfoEl ||
    !prevPageBtn ||
    !nextPageBtn ||
    !recipeForm ||
    !titleInput ||
    !titleError ||
    !descInput ||
    !prepInput ||
    !prepError ||
    !cookInput ||
    !cookError ||
    !servingsInput ||
    !servingsError ||
    !difficultySelect ||
    !tagsInput ||
    !imageUrlInput ||
    !addIngredientBtn ||
    !ingredientsListEl ||
    !ingredientsError ||
    !instructionsInput ||
    !submitBtn
  ) {
    topbar.destroy();
    return;
  }

  let isUnmounted = false;
  let currentPage = 1;
  let videosRequestSeq = 0;
  let searchDebounceTimer: number | null = null;
  let hasLoadedModalData = false;
  let showAssociatedVideos = false;
  let currentVideos: Video[] = [];
  const selectedVideos = new Map<string, Video>();
  const ingredientRows: IngredientRowRefs[] = [];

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
      if (modal.open) modal.close();
      authService.logout();
      ctx.navigate('/login');
      return true;
    }
    return false;
  };

  const getSelectedOrder = (videoId: string): number | null => {
    let idx = 1;
    for (const id of selectedVideos.keys()) {
      if (id === videoId) return idx;
      idx++;
    }
    return null;
  };

  const renderSelectedVideos = (): void => {
    const count = selectedVideos.size;

    modalSelectedCount.textContent =
      count === 1 ? '1 selecionado' : `${count} selecionados`;

    openModalBtn.textContent =
      count === 0 ? 'Selecionar vídeos' : `Selecionar vídeos (${count})`;

    formVideosSummary.textContent =
      count === 0
        ? 'Nenhum vídeo selecionado (opcional).'
        : count === 1
          ? '1 vídeo vinculado a esta receita.'
          : `${count} vídeos vinculados a esta receita.`;

    clearSelectedBtn.hidden = count === 0;

    if (count === 0) {
      selectedListEl.hidden = true;
      selectedListEl.replaceChildren();
      return;
    }

    selectedListEl.hidden = false;
    const fragment = document.createDocumentFragment();
    let order = 1;

    for (const video of selectedVideos.values()) {
      const chip = document.createElement('div');
      chip.className = 'selected-video-chip';

      const link = document.createElement('a');
      link.className = 'selected-video-chip__link';
      link.href =
        video.video_url ||
        `https://www.youtube.com/watch?v=${encodeURIComponent(video.youtube_video_id)}`;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.title = `Abrir "${video.title}" no YouTube`;

      const orderBadge = document.createElement('span');
      orderBadge.className = 'selected-video-chip__order';
      orderBadge.textContent = String(order);
      link.appendChild(orderBadge);

      if (video.thumbnail_url) {
        const thumb = document.createElement('img');
        thumb.className = 'selected-video-chip__thumb';
        thumb.src = video.thumbnail_url;
        thumb.alt = video.title;
        thumb.loading = 'lazy';
        link.appendChild(thumb);
      }

      const textCol = document.createElement('div');
      textCol.className = 'selected-video-chip__text';

      const titleEl = document.createElement('div');
      titleEl.className = 'selected-video-chip__title';
      titleEl.textContent = video.title;
      textCol.appendChild(titleEl);

      const metaParts: string[] = [];
      if (video.channel_title) metaParts.push(video.channel_title);
      if (order === 1 && !imageUrlInput.value.trim()) metaParts.push('Capa padrão');

      if (metaParts.length > 0) {
        const metaEl = document.createElement('span');
        metaEl.className = 'text-muted';
        metaEl.textContent = metaParts.join(' • ');
        textCol.appendChild(metaEl);
      }

      link.appendChild(textCol);

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'btn btn--secondary btn--sm';
      removeBtn.textContent = 'Remover';
      removeBtn.addEventListener('click', () => {
        selectedVideos.delete(video.id);
        renderSelectedVideos();
        renderVideoGrid();
      });

      chip.append(link, removeBtn);
      fragment.appendChild(chip);
      order++;
    }

    selectedListEl.replaceChildren(fragment);
  };

  const toggleSelectVideo = (video: Video): void => {
    if (selectedVideos.has(video.id)) {
      selectedVideos.delete(video.id);
    } else {
      selectedVideos.set(video.id, video);
    }
    renderSelectedVideos();
    renderVideoGrid();
  };

  const renderVideoGrid = (): void => {
    if (currentVideos.length === 0) return;

    const fragment = document.createDocumentFragment();
    for (const video of currentVideos) {
      fragment.appendChild(
        createVideoPickerCard(video, {
          selectedOrder: getSelectedOrder(video.id),
          onToggleSelect: toggleSelectVideo,
        }),
      );
    }

    pickerContentEl.className = 'video-modal__grid';
    pickerContentEl.replaceChildren(fragment);
  };

  const renderPickerMessage = (text: string, showImportButton = false): void => {
    const wrapper = document.createElement('div');
    wrapper.className = 'stack stack--sm';

    const p = document.createElement('p');
    p.className = 'text-muted';
    p.textContent = text;
    wrapper.appendChild(p);

    if (showImportButton) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn--secondary';
      btn.textContent = 'Importar playlists do YouTube';
      btn.style.alignSelf = 'flex-start';
      btn.addEventListener('click', () => {
        if (modal.open) modal.close();
        ctx.navigate('/playlists');
      });
      wrapper.appendChild(btn);
    }

    pickerContentEl.className = '';
    pickerContentEl.replaceChildren(wrapper);
  };

  const loadPlaylistsFilter = async (): Promise<void> => {
    try {
      const playlists = await playlistService.list();
      if (isUnmounted) return;

      const currentValue = playlistSelect.value;
      const defaultOption = document.createElement('option');
      defaultOption.value = '';
      defaultOption.textContent = 'Todas as playlists';

      const fragment = document.createDocumentFragment();
      fragment.appendChild(defaultOption);

      const validIds = new Set<string>();
      for (const pl of playlists) {
        validIds.add(pl.id);
        const option = document.createElement('option');
        option.value = pl.id;
        option.textContent = `${pl.title} (${pl.video_count})`;
        fragment.appendChild(option);
      }

      playlistSelect.replaceChildren(fragment);
      playlistSelect.value = validIds.has(currentValue) ? currentValue : '';
    } catch (err) {
      if (isUnmounted || handleAuthError(err)) return;
    }
  };

  const loadVideos = async (page: number): Promise<void> => {
    const reqId = ++videosRequestSeq;
    currentPage = page;

    const q = searchInput.value.trim();
    const playlistId = playlistSelect.value.trim();
    clearFiltersBtn.hidden = !q && !playlistId;

    currentVideos = [];
    prevPageBtn.disabled = true;
    nextPageBtn.disabled = true;
    pageInfoEl.textContent = 'Carregando...';
    renderPickerMessage('Carregando vídeos...');

    try {
      const result = await videoService.list({
        page,
        pageSize: VIDEOS_PAGE_SIZE,
        q,
        playlistId: playlistId || undefined,
        excludeInRecipes: !showAssociatedVideos,
      });

      if (isUnmounted || reqId !== videosRequestSeq) return;

      const totalPages = result.total_pages || 1;
      pageInfoEl.textContent =
        result.total_items === 0
          ? '0 vídeos'
          : `Página ${result.page} de ${totalPages} • ${result.total_items} vídeo(s)`;
      prevPageBtn.disabled = !result.has_prev;
      nextPageBtn.disabled = !result.has_next;

      if (result.items.length === 0) {
        const hasFilters = Boolean(q || playlistId);
        renderPickerMessage(
          hasFilters
            ? 'Nenhum vídeo encontrado para os filtros informados.'
            : showAssociatedVideos
              ? 'Você ainda não tem vídeos importados.'
              : 'Nenhum vídeo livre disponível (todos podem já estar associados a receitas ou nenhuma playlist foi importada).',
          !hasFilters,
        );
        return;
      }

      currentVideos = result.items;
      renderVideoGrid();
    } catch (err) {
      if (isUnmounted || reqId !== videosRequestSeq || handleAuthError(err)) return;
      pageInfoEl.textContent = '';
      renderPickerMessage(
        err instanceof ApiError
          ? err.message
          : 'Não foi possível carregar sua lista de vídeos.',
      );
    }
  };

  const addIngredientRow = (focus = false): void => {
    const refs = createIngredientRow((target) => {
      const idx = ingredientRows.indexOf(target);
      if (idx !== -1) {
        ingredientRows.splice(idx, 1);
      }
      target.row.remove();
      if (ingredientRows.length === 0) {
        addIngredientRow(false);
      }
    });
    ingredientRows.push(refs);
    ingredientsListEl.appendChild(refs.row);
    if (focus) {
      refs.nameInput.focus();
    }
  };

  const clearFieldErrors = (): void => {
    titleError.textContent = '';
    prepError.textContent = '';
    cookError.textContent = '';
    servingsError.textContent = '';
    ingredientsError.textContent = '';
    setAlert(null);
  };

  const handleOpenModal = (): void => {
    if (!modal.open) {
      modal.showModal();
    }
    if (!hasLoadedModalData) {
      hasLoadedModalData = true;
      void loadPlaylistsFilter();
      void loadVideos(1);
    } else {
      renderVideoGrid();
    }
  };

  const handleCloseModal = (): void => {
    if (modal.open) {
      modal.close();
    }
  };

  const handleModalBackdropClick = (event: MouseEvent): void => {
    if (event.target === modal) {
      handleCloseModal();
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

  const handlePlaylistChange = (): void => {
    void loadVideos(1);
  };

  const handleClearFilters = (): void => {
    searchInput.value = '';
    playlistSelect.value = '';
    if (searchDebounceTimer !== null) {
      window.clearTimeout(searchDebounceTimer);
      searchDebounceTimer = null;
    }
    void loadVideos(1);
  };

  const handleToggleAssociated = (): void => {
    showAssociatedVideos = !showAssociatedVideos;
    toggleAssociatedBtn.setAttribute('aria-pressed', String(showAssociatedVideos));
    toggleAssociatedBtn.textContent = showAssociatedVideos
      ? 'Ocultar vídeos já usados'
      : 'Mostrar vídeos já usados';
    toggleAssociatedBtn.classList.toggle('video-modal__toggle--active', showAssociatedVideos);
    associatedHintEl.textContent = showAssociatedVideos
      ? 'Exibindo também vídeos já associados a receitas (com transparência).'
      : 'Ocultando vídeos já associados a receitas.';
    void loadVideos(1);
  };

  const handleClearSelected = (): void => {
    selectedVideos.clear();
    renderSelectedVideos();
    renderVideoGrid();
  };

  const handlePrevPage = (): void => {
    if (currentPage > 1) {
      void loadVideos(currentPage - 1);
    }
  };

  const handleNextPage = (): void => {
    void loadVideos(currentPage + 1);
  };

  const handleImageUrlInput = (): void => {
    if (selectedVideos.size > 0) {
      renderSelectedVideos();
    }
  };

  const handleAddIngredientClick = (): void => {
    addIngredientRow(true);
  };

  const handleBack = (): void => {
    ctx.navigate('/');
  };

  const handleFormSubmit = async (event: SubmitEvent): Promise<void> => {
    event.preventDefault();
    clearFieldErrors();

    const title = titleInput.value.trim();
    const prepTime = parseNonNegativeInt(prepInput.value);
    const cookTime = parseNonNegativeInt(cookInput.value);
    const servings = parseNonNegativeInt(servingsInput.value);

    let hasError = false;
    if (title.length < 2) {
      titleError.textContent = 'O título deve ter pelo menos 2 caracteres.';
      hasError = true;
    }
    if (prepTime < 0) {
      prepError.textContent = 'Informe um número válido (>= 0).';
      hasError = true;
    }
    if (cookTime < 0) {
      cookError.textContent = 'Informe um número válido (>= 0).';
      hasError = true;
    }
    if (servings < 0) {
      servingsError.textContent = 'Informe um número válido (>= 0).';
      hasError = true;
    }

    const ingredients: IngredientInput[] = [];
    for (const row of ingredientRows) {
      const name = row.nameInput.value.trim();
      const quantity = row.quantityInput.value.trim();
      const unit = row.unitInput.value.trim();
      const notes = row.notesInput.value.trim();

      const hasAnyField = Boolean(name || quantity || unit || notes);
      if (!hasAnyField) continue;

      if (!name) {
        ingredientsError.textContent =
          'Preencha o nome de todos os ingredientes informados (ou remova a linha).';
        hasError = true;
        break;
      }

      ingredients.push({
        name,
        quantity,
        unit,
        notes: notes || undefined,
      });
    }

    if (hasError) {
      setAlert('Revise os campos destacados antes de salvar a receita.');
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = 'Salvando...';

    try {
      const created = await recipeService.create({
        title,
        description: descInput.value.trim(),
        instructions: instructionsInput.value.trim(),
        prep_time_minutes: prepTime,
        cook_time_minutes: cookTime,
        servings,
        difficulty: difficultySelect.value,
        tags: parseTags(tagsInput.value),
        image_url: imageUrlInput.value.trim(),
        ingredients,
        video_ids: Array.from(selectedVideos.keys()),
      });

      if (!isUnmounted) {
        ctx.navigate(`/recipes/${created.id}`);
      }
    } catch (err) {
      if (isUnmounted || handleAuthError(err)) return;

      if (err instanceof ApiError) {
        if (err.fields?.title) titleError.textContent = err.fields.title;
        if (err.fields?.prep_time_minutes) prepError.textContent = err.fields.prep_time_minutes;
        if (err.fields?.cook_time_minutes) cookError.textContent = err.fields.cook_time_minutes;
        if (err.fields?.servings) servingsError.textContent = err.fields.servings;
        if (err.fields?.video_ids) {
          setAlert(err.fields.video_ids);
        } else {
          setAlert(err.message);
        }
      } else {
        setAlert('Não foi possível conectar ao servidor.');
      }
    } finally {
      if (!isUnmounted) {
        submitBtn.disabled = false;
        submitBtn.textContent = 'Criar receita';
      }
    }
  };

  backBtn.addEventListener('click', handleBack);
  cancelBtn.addEventListener('click', handleBack);
  openModalBtn.addEventListener('click', handleOpenModal);
  modalCloseBtn.addEventListener('click', handleCloseModal);
  modalDoneBtn.addEventListener('click', handleCloseModal);
  modal.addEventListener('click', handleModalBackdropClick);
  filterForm.addEventListener('submit', handleFilterSubmit);
  searchInput.addEventListener('input', handleSearchInput);
  playlistSelect.addEventListener('change', handlePlaylistChange);
  clearFiltersBtn.addEventListener('click', handleClearFilters);
  toggleAssociatedBtn.addEventListener('click', handleToggleAssociated);
  clearSelectedBtn.addEventListener('click', handleClearSelected);
  prevPageBtn.addEventListener('click', handlePrevPage);
  nextPageBtn.addEventListener('click', handleNextPage);
  imageUrlInput.addEventListener('input', handleImageUrlInput);
  addIngredientBtn.addEventListener('click', handleAddIngredientClick);
  recipeForm.addEventListener('submit', handleFormSubmit);

  addIngredientRow(false);
  renderSelectedVideos();

  return () => {
    isUnmounted = true;
    if (searchDebounceTimer !== null) {
      window.clearTimeout(searchDebounceTimer);
      searchDebounceTimer = null;
    }
    if (modal.open) {
      modal.close();
    }
    topbar.destroy();
    backBtn.removeEventListener('click', handleBack);
    cancelBtn.removeEventListener('click', handleBack);
    openModalBtn.removeEventListener('click', handleOpenModal);
    modalCloseBtn.removeEventListener('click', handleCloseModal);
    modalDoneBtn.removeEventListener('click', handleCloseModal);
    modal.removeEventListener('click', handleModalBackdropClick);
    filterForm.removeEventListener('submit', handleFilterSubmit);
    searchInput.removeEventListener('input', handleSearchInput);
    playlistSelect.removeEventListener('change', handlePlaylistChange);
    clearFiltersBtn.removeEventListener('click', handleClearFilters);
    toggleAssociatedBtn.removeEventListener('click', handleToggleAssociated);
    clearSelectedBtn.removeEventListener('click', handleClearSelected);
    prevPageBtn.removeEventListener('click', handlePrevPage);
    nextPageBtn.removeEventListener('click', handleNextPage);
    imageUrlInput.removeEventListener('input', handleImageUrlInput);
    addIngredientBtn.removeEventListener('click', handleAddIngredientClick);
    recipeForm.removeEventListener('submit', handleFormSubmit);
  };
};

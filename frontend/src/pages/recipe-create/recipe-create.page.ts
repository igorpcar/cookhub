import './recipe-create.css';

import { createTopbar } from '../../components/topbar';
import {
  consumeQueuedVideoForNewRecipe,
  createVideoPlayerModal,
  getYouTubeVideoUrl,
  isPlainLeftClick,
} from '../../components/video-player-modal';
import type { PageMount } from '../../router/router';
import { ApiError } from '../../services/api';
import { authService } from '../../services/auth.service';
import { playlistService } from '../../services/playlist.service';
import { recipeService } from '../../services/recipe.service';
import { authStorage } from '../../services/storage';
import { videoService } from '../../services/video.service';
import type { IngredientInput, Video } from '../../types/recipe';

const VIDEOS_PAGE_SIZE = 18;
const SEARCH_DEBOUNCE_MS = 300;
const MAX_COVER_IMAGE_BYTES = 5 * 1024 * 1024;
const ALLOWED_COVER_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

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

interface IngredientSnapshot {
  name: string;
  quantity: string;
  unit: string;
}

interface RecipeSnapshot {
  title: string;
  description: string;
  prepTime: string;
  cookTime: string;
  servings: string;
  difficulty: string;
  tags: string[];
  imageUrl: string;
  instructions: string;
  ingredients: IngredientSnapshot[];
  videoIds: string[];
}

interface IngredientRowRefs {
  row: HTMLDivElement;
  nameInput: HTMLInputElement;
  quantityInput: HTMLInputElement;
  unitInput: HTMLInputElement;
  removeBtn: HTMLButtonElement;
  initial?: IngredientSnapshot;
}

function isIngredientRowEmpty(refs: IngredientRowRefs): boolean {
  return (
    refs.nameInput.value.trim() === '' &&
    refs.quantityInput.value.trim() === '' &&
    refs.unitInput.value.trim() === ''
  );
}

function createIngredientRow(
  onRemove: (refs: IngredientRowRefs) => void,
  onChange: () => void,
  initial?: IngredientSnapshot,
): IngredientRowRefs {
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

  const removeBtn = document.createElement('button');
  removeBtn.type = 'button';
  removeBtn.className = 'btn btn--secondary btn--sm';
  removeBtn.textContent = 'Remover';
  removeBtn.setAttribute('aria-label', 'Remover ingrediente');

  if (initial) {
    nameInput.value = initial.name;
    quantityInput.value = initial.quantity;
    unitInput.value = initial.unit;
  }

  const refs: IngredientRowRefs = {
    row,
    nameInput,
    quantityInput,
    unitInput,
    removeBtn,
    initial,
  };

  nameInput.addEventListener('input', onChange);
  quantityInput.addEventListener('input', onChange);
  unitInput.addEventListener('input', onChange);
  removeBtn.addEventListener('click', () => onRemove(refs));
  row.append(nameInput, quantityInput, unitInput, removeBtn);

  return refs;
}

interface VideoCardHandlers {
  selectedOrder: number | null;
  otherRecipeCount: number;
  onOpenVideo: (video: Video) => void;
  onToggleSelect: (video: Video) => void;
}

function createVideoPickerCard(video: Video, handlers: VideoCardHandlers): HTMLElement {
  const isSelected = handlers.selectedOrder !== null;
  const isAlreadyInOtherRecipe = handlers.otherRecipeCount > 0;

  const card = document.createElement('article');
  card.className = 'video-picker-card';
  if (isSelected) card.classList.add('video-picker-card--selected');
  if (isAlreadyInOtherRecipe) card.classList.add('video-picker-card--used');

  const link = document.createElement('a');
  link.className = 'video-picker-card__link';
  link.href = getYouTubeVideoUrl(video);
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.title = `Assistir "${video.title}"`;
  link.addEventListener('click', (event) => {
    if (isPlainLeftClick(event)) {
      event.preventDefault();
      handlers.onOpenVideo(video);
    }
  });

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

  if (isAlreadyInOtherRecipe) {
    const usedBadge = document.createElement('span');
    usedBadge.className = 'video-picker-card__used-badge';
    usedBadge.textContent =
      handlers.otherRecipeCount === 1
        ? 'Já em receita'
        : `Em ${handlers.otherRecipeCount} receitas`;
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

  const channel = document.createElement('p');
  channel.className = 'video-picker-card__channel text-muted';
  channel.textContent = video.channel_title || 'YouTube';
  link.appendChild(channel);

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

function mountRecipeFormPage(
  container: HTMLElement,
  ctx: Parameters<PageMount>[1],
  editRecipeId?: string,
): ReturnType<PageMount> {
  if (!authStorage.getAccessToken()) {
    ctx.navigate('/login');
    return;
  }

  const isEditMode = Boolean(editRecipeId);
  const submitLabel = isEditMode ? 'Salvar alterações' : 'Criar receita';

  document.title = isEditMode ? 'Editar Receita — CookTube' : 'Nova Receita — CookTube';

  let hasUnsavedChanges = false;
  let dirtyFieldCount = 0;
  let bypassDiscardGuard = false;
  let pendingNavigationPath: string | null = null;
  let openDiscardModal: ((path: string) => void) | null = null;

  const guardedNavigate = (path: string): void => {
    if (
      !bypassDiscardGuard &&
      hasUnsavedChanges &&
      authStorage.getAccessToken() &&
      openDiscardModal
    ) {
      openDiscardModal(path);
      return;
    }
    ctx.navigate(path);
  };

  const topbar = createTopbar({
    activePath: '/',
    navigate: guardedNavigate,
  });

  const main = document.createElement('main');
  main.className = 'container recipe-create-main stack';
  main.innerHTML = `
    <section class="recipe-create-header">
      <div class="stack stack--sm">
        <h1 class="recipe-create-header__title">${isEditMode ? 'Editar Receita' : 'Nova Receita'}</h1>
        <p class="text-muted">${isEditMode
      ? 'Atualize os dados da receita e gerencie os vídeos vinculados.'
      : 'Preencha os dados da receita e vincule um ou mais vídeos das suas playlists.'
    }</p>
      </div>
      <button id="create-back" type="button" class="btn btn--secondary">← Voltar</button>
    </section>

    <div id="create-alert" class="alert" role="alert" hidden></div>
    <p id="recipe-form-loading" class="text-muted" ${isEditMode ? '' : 'hidden'}>Carregando receita...</p>

    <form id="recipe-create-form" class="card stack" novalidate ${isEditMode ? 'hidden' : ''}>

      <div id="recipe-videos-field" class="recipe-videos-field">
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
        <span class="field__label">Foto de capa (opcional)</span>
        <div id="cover-upload-zone" class="cover-upload">
          <div id="cover-upload-preview" class="cover-upload__preview">
            <span class="cover-upload__placeholder">Sem foto de capa</span>
          </div>
          <div class="cover-upload__controls stack">
            <div class="cover-upload__actions">
              <input
                id="recipe-image-file"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                hidden
              />
              <button id="recipe-image-upload-btn" type="button" class="btn btn--primary">
                Enviar foto
              </button>
              <button id="recipe-image-paste-btn" type="button" class="btn btn--secondary">
                Colar imagem
              </button>
              <button id="recipe-image-remove-btn" type="button" class="btn btn--danger" hidden>
                Remover foto
              </button>
            </div>
            <span class="text-muted">JPEG, PNG ou WebP até 5 MB. Envie do computador, arraste para cá ou cole com Ctrl+V. Se nenhuma foto for enviada, usa a miniatura do 1º vídeo selecionado.</span>
            <span id="recipe-image-error" class="field__error cover-upload__error" aria-live="polite"></span>
          </div>
        </div>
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


      <div id="recipe-ingredients-group" class="recipe-ingredients stack stack--sm">
        <div class="recipe-form__ingredients-header">
          <label class="field__label recipe-form__ingredients-label">Ingredientes</label>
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
        <div class="row">
          <span class="text-muted">* Campos obrigatórios</span>
          <span id="recipe-dirty-badge" class="recipe-dirty-badge" hidden></span>
        </div>
        <div class="row">
          <button id="create-cancel" type="button" class="btn btn--secondary">Cancelar</button>
          <button id="create-submit" type="submit" class="btn btn--primary">${submitLabel}</button>
        </div>
      </div>
    </form>

    <dialog id="discard-changes-modal" class="confirm-modal" aria-labelledby="discard-modal-title">
      <h2 id="discard-modal-title" class="confirm-modal__title">Descartar alterações?</h2>
      <p id="discard-modal-message" class="text-muted">
        Você fez alterações que ainda não foram salvas. Deseja descartá-las e sair?
      </p>
      <div class="confirm-modal__actions">
        <button id="discard-modal-keep" type="button" class="btn btn--secondary">
          Continuar editando
        </button>
        <button id="discard-modal-confirm" type="button" class="btn btn--danger">
          Descartar alterações
        </button>
      </div>
    </dialog>

    <dialog id="video-picker-modal" class="video-modal" aria-labelledby="video-modal-title">
      <header class="video-modal__header">
        <div class="row">
          <h2 id="video-modal-title" class="video-modal__title">Selecionar vídeos</h2>
          <span id="video-modal-selected-count" class="tag">0 selecionado(s)</span>
          <span id="video-picker-associated-hint" class="text-muted video-modal__hint">
            Ocultando vídeos já usados
          </span>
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
          <button
            id="video-picker-toggle-order"
            type="button"
            class="btn btn--secondary"
            aria-pressed="false"
            title="Exibir vídeos do último adicionado para o primeiro"
          >
            Ordem inversa
          </button>
          <button
            id="video-picker-toggle-associated"
            type="button"
            class="btn btn--secondary"
            aria-pressed="false"
          >
            Mostrar vídeos já usados
          </button>
        </form>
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
  const loadingEl = main.querySelector<HTMLParagraphElement>('#recipe-form-loading');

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
  const toggleOrderBtn = main.querySelector<HTMLButtonElement>('#video-picker-toggle-order');
  const toggleAssociatedBtn = main.querySelector<HTMLButtonElement>('#video-picker-toggle-associated');
  const pickerContentEl = main.querySelector<HTMLDivElement>('#video-picker-content');
  const pageInfoEl = main.querySelector<HTMLSpanElement>('#video-picker-page-info');
  const prevPageBtn = main.querySelector<HTMLButtonElement>('#video-picker-prev');
  const nextPageBtn = main.querySelector<HTMLButtonElement>('#video-picker-next');

  const recipeForm = main.querySelector<HTMLFormElement>('#recipe-create-form');
  const videosFieldEl = main.querySelector<HTMLDivElement>('#recipe-videos-field');
  const ingredientsGroupEl = main.querySelector<HTMLDivElement>('#recipe-ingredients-group');
  const dirtyBadgeEl = main.querySelector<HTMLSpanElement>('#recipe-dirty-badge');
  const discardModal = main.querySelector<HTMLDialogElement>('#discard-changes-modal');
  const discardMessageEl = main.querySelector<HTMLParagraphElement>('#discard-modal-message');
  const discardKeepBtn = main.querySelector<HTMLButtonElement>('#discard-modal-keep');
  const discardConfirmBtn = main.querySelector<HTMLButtonElement>('#discard-modal-confirm');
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
  const coverUploadZone = main.querySelector<HTMLDivElement>('#cover-upload-zone');
  const coverPreviewEl = main.querySelector<HTMLDivElement>('#cover-upload-preview');
  const imageFileInput = main.querySelector<HTMLInputElement>('#recipe-image-file');
  const imageUploadBtn = main.querySelector<HTMLButtonElement>('#recipe-image-upload-btn');
  const imagePasteBtn = main.querySelector<HTMLButtonElement>('#recipe-image-paste-btn');
  const imageRemoveBtn = main.querySelector<HTMLButtonElement>('#recipe-image-remove-btn');
  const imageError = main.querySelector<HTMLSpanElement>('#recipe-image-error');
  const ingredientsListEl = main.querySelector<HTMLDivElement>('#ingredients-list');
  const ingredientsError = main.querySelector<HTMLSpanElement>('#recipe-ingredients-error');
  const instructionsInput = main.querySelector<HTMLTextAreaElement>('#recipe-instructions');
  const submitBtn = main.querySelector<HTMLButtonElement>('#create-submit');

  if (
    !backBtn ||
    !cancelBtn ||
    !alertBox ||
    !loadingEl ||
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
    !toggleOrderBtn ||
    !toggleAssociatedBtn ||
    !pickerContentEl ||
    !pageInfoEl ||
    !prevPageBtn ||
    !nextPageBtn ||
    !recipeForm ||
    !videosFieldEl ||
    !ingredientsGroupEl ||
    !dirtyBadgeEl ||
    !discardModal ||
    !discardMessageEl ||
    !discardKeepBtn ||
    !discardConfirmBtn ||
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
    !coverUploadZone ||
    !coverPreviewEl ||
    !imageFileInput ||
    !imageUploadBtn ||
    !imagePasteBtn ||
    !imageRemoveBtn ||
    !imageError ||
    !ingredientsListEl ||
    !ingredientsError ||
    !instructionsInput ||
    !submitBtn
  ) {
    topbar.destroy();
    return;
  }

  let isUnmounted = false;
  let isUploadingCover = false;
  let coverImageUrl = '';
  let currentPage = 1;
  let videosRequestSeq = 0;
  let searchDebounceTimer: number | null = null;
  let hasLoadedModalData = false;
  let reverseOrder = false;
  let showAssociatedVideos = false;
  let currentVideos: Video[] = [];
  let initialSnapshot: RecipeSnapshot | null = null;
  const initialRecipeVideoIds = new Set<string>();
  const selectedVideos = new Map<string, Video>();
  const ingredientRows: IngredientRowRefs[] = [];
  const videoPlayerModal = createVideoPlayerModal({
    navigate: (path) => {
      if (modal.open) {
        modal.close();
      }
      guardedNavigate(path);
    },
  });

  const getCurrentIngredientsSnapshot = (): IngredientSnapshot[] => {
    const list: IngredientSnapshot[] = [];
    for (const row of ingredientRows) {
      const name = row.nameInput.value.trim();
      const quantity = row.quantityInput.value.trim();
      const unit = row.unitInput.value.trim();
      if (!name && !quantity && !unit) continue;
      list.push({ name, quantity, unit });
    }
    return list;
  };

  const getCurrentSnapshot = (): RecipeSnapshot => ({
    title: titleInput.value.trim(),
    description: descInput.value.trim(),
    prepTime: prepInput.value.trim(),
    cookTime: cookInput.value.trim(),
    servings: servingsInput.value.trim(),
    difficulty: difficultySelect.value,
    tags: parseTags(tagsInput.value).map((t) => t.toLowerCase()),
    imageUrl: coverImageUrl.trim(),
    instructions: instructionsInput.value.trim(),
    ingredients: getCurrentIngredientsSnapshot(),
    videoIds: Array.from(selectedVideos.keys()),
  });

  const setFieldModified = (el: HTMLElement, modified: boolean): void => {
    const field = el.closest('.field');
    if (field) {
      field.classList.toggle('field--modified', modified);
    }
  };

  const updateDirtyState = (): void => {
    const current = getCurrentSnapshot();

    if (!isEditMode || !initialSnapshot) {
      hasUnsavedChanges =
        !isEditMode &&
        Boolean(
          current.title ||
          current.description ||
          current.prepTime ||
          current.cookTime ||
          current.servings ||
          current.difficulty ||
          current.tags.length > 0 ||
          current.imageUrl ||
          current.instructions ||
          current.ingredients.length > 0 ||
          current.videoIds.length > 0,
        );
      dirtyFieldCount = 0;
      dirtyBadgeEl.hidden = true;
      return;
    }

    const titleChanged = current.title !== initialSnapshot.title;
    const descChanged = current.description !== initialSnapshot.description;
    const prepChanged = current.prepTime !== initialSnapshot.prepTime;
    const cookChanged = current.cookTime !== initialSnapshot.cookTime;
    const servingsChanged = current.servings !== initialSnapshot.servings;
    const difficultyChanged = current.difficulty !== initialSnapshot.difficulty;
    const tagsChanged =
      JSON.stringify(current.tags) !== JSON.stringify(initialSnapshot.tags);
    const imageUrlChanged = current.imageUrl !== initialSnapshot.imageUrl;
    const instructionsChanged = current.instructions !== initialSnapshot.instructions;
    const videosChanged =
      JSON.stringify(current.videoIds) !== JSON.stringify(initialSnapshot.videoIds);
    const ingredientsChanged =
      JSON.stringify(current.ingredients) !== JSON.stringify(initialSnapshot.ingredients);

    setFieldModified(titleInput, titleChanged);
    setFieldModified(descInput, descChanged);
    setFieldModified(prepInput, prepChanged);
    setFieldModified(cookInput, cookChanged);
    setFieldModified(servingsInput, servingsChanged);
    setFieldModified(difficultySelect, difficultyChanged);
    setFieldModified(tagsInput, tagsChanged);
    setFieldModified(coverPreviewEl, imageUrlChanged);
    setFieldModified(instructionsInput, instructionsChanged);
    videosFieldEl.classList.toggle('recipe-videos-field--modified', videosChanged);
    ingredientsGroupEl.classList.toggle('recipe-ingredients--modified', ingredientsChanged);

    for (const row of ingredientRows) {
      const name = row.nameInput.value.trim();
      const quantity = row.quantityInput.value.trim();
      const unit = row.unitInput.value.trim();
      const hasAnyValue = Boolean(name || quantity || unit);

      const rowChanged = row.initial
        ? name !== row.initial.name ||
          quantity !== row.initial.quantity ||
          unit !== row.initial.unit
        : hasAnyValue;

      row.row.classList.toggle('ingredient-row--modified', rowChanged);
    }

    const flags = [
      titleChanged,
      descChanged,
      prepChanged,
      cookChanged,
      servingsChanged,
      difficultyChanged,
      tagsChanged,
      imageUrlChanged,
      instructionsChanged,
      videosChanged,
      ingredientsChanged,
    ];
    dirtyFieldCount = flags.filter(Boolean).length;
    hasUnsavedChanges = dirtyFieldCount > 0;

    if (dirtyFieldCount > 0) {
      dirtyBadgeEl.textContent =
        dirtyFieldCount === 1
          ? '1 campo alterado'
          : `${dirtyFieldCount} campos alterados`;
      dirtyBadgeEl.hidden = false;
    } else {
      dirtyBadgeEl.hidden = true;
      dirtyBadgeEl.textContent = '';
    }
  };

  openDiscardModal = (path: string): void => {
    pendingNavigationPath = path;
    discardMessageEl.textContent =
      isEditMode && dirtyFieldCount > 0
        ? dirtyFieldCount === 1
          ? 'Você alterou 1 campo e ainda não salvou. Deseja descartar as alterações e sair?'
          : `Você alterou ${dirtyFieldCount} campos e ainda não salvou. Deseja descartar as alterações e sair?`
        : 'Você tem alterações não salvas nesta receita. Deseja descartá-las e sair?';
    if (!discardModal.open) {
      discardModal.showModal();
    }
  };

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

  const renderCoverPreview = (): void => {
    const customUrl = coverImageUrl.trim();
    const firstVideo = selectedVideos.values().next().value as Video | undefined;
    const previewUrl = customUrl || firstVideo?.thumbnail_url || '';

    imageRemoveBtn.hidden = !customUrl;
    if (!isUploadingCover) {
      imageUploadBtn.textContent = customUrl ? 'Trocar foto' : 'Enviar foto';
    }

    if (!previewUrl) {
      const placeholder = document.createElement('span');
      placeholder.className = 'cover-upload__placeholder';
      placeholder.textContent = 'Sem foto de capa';
      coverPreviewEl.replaceChildren(placeholder);
      return;
    }

    const fragment = document.createDocumentFragment();
    const img = document.createElement('img');
    img.className = 'cover-upload__img';
    img.src = previewUrl;
    img.alt = 'Pré-visualização da capa da receita';
    fragment.appendChild(img);

    if (!customUrl && firstVideo?.thumbnail_url) {
      const badge = document.createElement('span');
      badge.className = 'cover-upload__badge';
      badge.textContent = 'Capa do 1º vídeo';
      fragment.appendChild(badge);
    }

    coverPreviewEl.replaceChildren(fragment);
  };

  const renderSelectedVideos = (): void => {
    renderCoverPreview();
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
      link.href = getYouTubeVideoUrl(video);
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.title = `Assistir "${video.title}"`;
      link.addEventListener('click', (event) => {
        if (isPlainLeftClick(event)) {
          event.preventDefault();
          videoPlayerModal.open(video);
        }
      });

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
      if (order === 1 && !coverImageUrl.trim()) metaParts.push('Capa padrão');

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
        updateDirtyState();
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
    updateDirtyState();
  };

  const renderVideoGrid = (): void => {
    if (currentVideos.length === 0) return;

    const fragment = document.createDocumentFragment();
    for (const video of currentVideos) {
      const totalRecipeCount = video.recipe_count ?? 0;
      const ownCount = initialRecipeVideoIds.has(video.id) ? 1 : 0;
      fragment.appendChild(
        createVideoPickerCard(video, {
          selectedOrder: getSelectedOrder(video.id),
          otherRecipeCount: Math.max(0, totalRecipeCount - ownCount),
          onOpenVideo: (target) => videoPlayerModal.open(target),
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
        order: reverseOrder ? 'desc' : 'asc',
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

  const syncIngredientRows = (): void => {
    while (ingredientRows.length > 1) {
      const last = ingredientRows[ingredientRows.length - 1];
      const prev = ingredientRows[ingredientRows.length - 2];
      if (!isIngredientRowEmpty(last) || !isIngredientRowEmpty(prev)) {
        break;
      }
      if (document.activeElement && last.row.contains(document.activeElement)) {
        break;
      }
      ingredientRows.pop();
      last.row.remove();
    }

    if (
      ingredientRows.length === 0 ||
      !isIngredientRowEmpty(ingredientRows[ingredientRows.length - 1])
    ) {
      addIngredientRow(false);
    }

    const lastIdx = ingredientRows.length - 1;
    for (let i = 0; i < ingredientRows.length; i++) {
      const row = ingredientRows[i];
      const isTrailingEmpty = i === lastIdx && isIngredientRowEmpty(row);
      row.removeBtn.classList.toggle('ingredient-row__remove--hidden', isTrailingEmpty);
      row.removeBtn.disabled = isTrailingEmpty;
      row.removeBtn.tabIndex = isTrailingEmpty ? -1 : 0;
    }
  };

  const handleIngredientInput = (): void => {
    syncIngredientRows();
    updateDirtyState();
  };

  const addIngredientRow = (focus = false, initial?: IngredientSnapshot): void => {
    const refs = createIngredientRow(
      (target) => {
        const idx = ingredientRows.indexOf(target);
        if (idx !== -1) {
          ingredientRows.splice(idx, 1);
        }
        target.row.remove();
        syncIngredientRows();
        updateDirtyState();
      },
      handleIngredientInput,
      initial,
    );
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
    imageError.textContent = '';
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

  const handleToggleOrder = (): void => {
    reverseOrder = !reverseOrder;
    toggleOrderBtn.setAttribute('aria-pressed', String(reverseOrder));
    toggleOrderBtn.classList.toggle('video-modal__toggle--active', reverseOrder);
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
      ? 'Exibindo também vídeos já usados (com transparência)'
      : 'Ocultando vídeos já usados';
    void loadVideos(1);
  };

  const handleClearSelected = (): void => {
    selectedVideos.clear();
    renderSelectedVideos();
    renderVideoGrid();
    updateDirtyState();
  };

  const handlePrevPage = (): void => {
    if (currentPage > 1) {
      void loadVideos(currentPage - 1);
    }
  };

  const handleNextPage = (): void => {
    void loadVideos(currentPage + 1);
  };

  const handleImageUploadClick = (): void => {
    imageFileInput.click();
  };

  const handleImageRemoveClick = (): void => {
    imageError.textContent = '';
    coverImageUrl = '';
    imageFileInput.value = '';
    renderSelectedVideos();
    updateDirtyState();
  };

  const uploadCoverFile = async (file: File): Promise<void> => {
    if (isUploadingCover) return;

    imageError.textContent = '';
    if (!ALLOWED_COVER_IMAGE_TYPES.has(file.type)) {
      imageError.textContent = 'Formato inválido. Use JPEG, PNG ou WebP.';
      return;
    }
    if (file.size > MAX_COVER_IMAGE_BYTES) {
      imageError.textContent = 'A imagem deve ter no máximo 5 MB.';
      return;
    }

    isUploadingCover = true;
    imageUploadBtn.disabled = true;
    imageUploadBtn.textContent = 'Enviando...';
    imagePasteBtn.disabled = true;
    imageRemoveBtn.disabled = true;
    submitBtn.disabled = true;

    try {
      const uploaded = await recipeService.uploadCoverImage(file);
      if (isUnmounted) return;

      coverImageUrl = uploaded.image_url;
      renderSelectedVideos();
      updateDirtyState();
    } catch (err) {
      if (isUnmounted || handleAuthError(err)) return;

      if (err instanceof ApiError) {
        imageError.textContent = err.fields?.file ?? err.message;
      } else {
        imageError.textContent = 'Não foi possível enviar a foto.';
      }
    } finally {
      isUploadingCover = false;
      if (!isUnmounted) {
        imageUploadBtn.disabled = false;
        imagePasteBtn.disabled = false;
        imageRemoveBtn.disabled = false;
        submitBtn.disabled = false;
        renderCoverPreview();
      }
    }
  };

  const handleImageFileChange = (): void => {
    const file = imageFileInput.files?.[0];
    imageFileInput.value = '';
    if (!file) return;
    void uploadCoverFile(file);
  };

  const handleImagePasteClick = async (): Promise<void> => {
    imageError.textContent = '';
    if (!navigator.clipboard || typeof navigator.clipboard.read !== 'function') {
      imageError.textContent =
        'Seu navegador não permite leitura direta pelo botão. Use Ctrl+V para colar a imagem.';
      return;
    }

    try {
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const imageType =
          item.types.find((t) => ALLOWED_COVER_IMAGE_TYPES.has(t)) ??
          item.types.find((t) => t.startsWith('image/'));
        if (!imageType) continue;

        const blob = await item.getType(imageType);
        const ext = imageType.split('/')[1] || 'png';
        const file = new File([blob], `capa.${ext}`, { type: imageType });
        await uploadCoverFile(file);
        return;
      }
      imageError.textContent = 'Nenhuma imagem encontrada na área de transferência.';
    } catch {
      imageError.textContent =
        'Não foi possível acessar a área de transferência. Use Ctrl+V para colar a imagem.';
    }
  };

  const handleWindowPaste = (event: ClipboardEvent): void => {
    if (recipeForm.hidden || modal.open || discardModal.open) return;

    const clipboard = event.clipboardData;
    if (!clipboard) return;

    let imageFile: File | null = null;
    for (const item of Array.from(clipboard.items)) {
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        imageFile = item.getAsFile();
        if (imageFile) break;
      }
    }
    if (!imageFile && clipboard.files.length > 0) {
      const candidate = clipboard.files[0];
      if (candidate.type.startsWith('image/')) {
        imageFile = candidate;
      }
    }

    if (!imageFile) return;

    event.preventDefault();
    void uploadCoverFile(imageFile);
  };

  const handleCoverDragOver = (event: DragEvent): void => {
    if (!event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    coverUploadZone.classList.add('cover-upload--dragover');
  };

  const handleCoverDragLeave = (event: DragEvent): void => {
    if (!coverUploadZone.contains(event.relatedTarget as Node | null)) {
      coverUploadZone.classList.remove('cover-upload--dragover');
    }
  };

  const handleCoverDrop = (event: DragEvent): void => {
    event.preventDefault();
    coverUploadZone.classList.remove('cover-upload--dragover');
    const file = event.dataTransfer?.files?.[0];
    if (!file) return;
    void uploadCoverFile(file);
  };

  const handleBack = (): void => {
    guardedNavigate(editRecipeId ? `/recipes/${editRecipeId}` : '/');
  };

  const handleDiscardKeep = (): void => {
    pendingNavigationPath = null;
    if (discardModal.open) {
      discardModal.close();
    }
  };

  const handleDiscardConfirm = (): void => {
    const target = pendingNavigationPath;
    pendingNavigationPath = null;
    bypassDiscardGuard = true;
    hasUnsavedChanges = false;
    if (discardModal.open) {
      discardModal.close();
    }
    if (target) {
      ctx.navigate(target);
    }
  };

  const handleDiscardBackdropClick = (event: MouseEvent): void => {
    if (event.target === discardModal) {
      handleDiscardKeep();
    }
  };

  const handleBeforeUnload = (event: BeforeUnloadEvent): void => {
    if (!bypassDiscardGuard && hasUnsavedChanges) {
      event.preventDefault();
      event.returnValue = '';
    }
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

      const hasAnyField = Boolean(name || quantity || unit);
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
      });
    }

    if (hasError) {
      setAlert('Revise os campos destacados antes de salvar a receita.');
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = 'Salvando...';

    try {
      const payload = {
        title,
        description: descInput.value.trim(),
        instructions: instructionsInput.value.trim(),
        prep_time_minutes: prepTime,
        cook_time_minutes: cookTime,
        servings,
        difficulty: difficultySelect.value,
        tags: parseTags(tagsInput.value),
        image_url: coverImageUrl.trim(),
        ingredients,
        video_ids: Array.from(selectedVideos.keys()),
      };

      const saved = editRecipeId
        ? await recipeService.update(editRecipeId, payload)
        : await recipeService.create(payload);

      if (!isUnmounted) {
        bypassDiscardGuard = true;
        hasUnsavedChanges = false;
        ctx.navigate(`/recipes/${saved.id}`);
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
        submitBtn.textContent = submitLabel;
      }
    }
  };

  const loadExistingRecipe = async (id: string): Promise<void> => {
    try {
      const recipe = await recipeService.getById(id);
      if (isUnmounted) return;

      document.title = `Editar: ${recipe.title} — CookTube`;
      titleInput.value = recipe.title;
      descInput.value = recipe.description;
      prepInput.value = recipe.prep_time_minutes > 0 ? String(recipe.prep_time_minutes) : '';
      cookInput.value = recipe.cook_time_minutes > 0 ? String(recipe.cook_time_minutes) : '';
      servingsInput.value = recipe.servings > 0 ? String(recipe.servings) : '';
      difficultySelect.value = recipe.difficulty ?? '';
      tagsInput.value = recipe.tags.join(', ');
      coverImageUrl = recipe.image_url ?? '';
      instructionsInput.value = recipe.instructions;

      ingredientRows.length = 0;
      ingredientsListEl.replaceChildren();
      const sorted = [...recipe.ingredients].sort((a, b) => a.position - b.position);
      for (const ing of sorted) {
        addIngredientRow(false, {
          name: ing.name,
          quantity: ing.quantity,
          unit: ing.unit,
        });
      }
      syncIngredientRows();

      initialRecipeVideoIds.clear();
      selectedVideos.clear();
      for (const video of recipe.videos) {
        initialRecipeVideoIds.add(video.id);
        selectedVideos.set(video.id, video);
      }
      renderSelectedVideos();

      initialSnapshot = getCurrentSnapshot();
      updateDirtyState();

      loadingEl.hidden = true;
      recipeForm.hidden = false;
    } catch (err) {
      if (isUnmounted || handleAuthError(err)) return;
      loadingEl.hidden = true;
      if (err instanceof ApiError && (err.status === 404 || err.status === 422)) {
        setAlert('Receita não encontrada.');
      } else {
        setAlert(
          err instanceof ApiError ? err.message : 'Não foi possível carregar a receita.',
        );
      }
    }
  };

  backBtn.addEventListener('click', handleBack);
  cancelBtn.addEventListener('click', handleBack);
  discardKeepBtn.addEventListener('click', handleDiscardKeep);
  discardConfirmBtn.addEventListener('click', handleDiscardConfirm);
  discardModal.addEventListener('click', handleDiscardBackdropClick);
  window.addEventListener('beforeunload', handleBeforeUnload);
  titleInput.addEventListener('input', updateDirtyState);
  descInput.addEventListener('input', updateDirtyState);
  prepInput.addEventListener('input', updateDirtyState);
  cookInput.addEventListener('input', updateDirtyState);
  servingsInput.addEventListener('input', updateDirtyState);
  difficultySelect.addEventListener('change', updateDirtyState);
  tagsInput.addEventListener('input', updateDirtyState);
  instructionsInput.addEventListener('input', updateDirtyState);
  openModalBtn.addEventListener('click', handleOpenModal);
  modalCloseBtn.addEventListener('click', handleCloseModal);
  modalDoneBtn.addEventListener('click', handleCloseModal);
  modal.addEventListener('click', handleModalBackdropClick);
  filterForm.addEventListener('submit', handleFilterSubmit);
  searchInput.addEventListener('input', handleSearchInput);
  playlistSelect.addEventListener('change', handlePlaylistChange);
  clearFiltersBtn.addEventListener('click', handleClearFilters);
  toggleOrderBtn.addEventListener('click', handleToggleOrder);
  toggleAssociatedBtn.addEventListener('click', handleToggleAssociated);
  clearSelectedBtn.addEventListener('click', handleClearSelected);
  prevPageBtn.addEventListener('click', handlePrevPage);
  nextPageBtn.addEventListener('click', handleNextPage);
  imageUploadBtn.addEventListener('click', handleImageUploadClick);
  imagePasteBtn.addEventListener('click', handleImagePasteClick);
  imageRemoveBtn.addEventListener('click', handleImageRemoveClick);
  imageFileInput.addEventListener('change', handleImageFileChange);
  coverUploadZone.addEventListener('dragover', handleCoverDragOver);
  coverUploadZone.addEventListener('dragleave', handleCoverDragLeave);
  coverUploadZone.addEventListener('drop', handleCoverDrop);
  window.addEventListener('paste', handleWindowPaste);
  recipeForm.addEventListener('submit', handleFormSubmit);

  if (editRecipeId) {
    void loadExistingRecipe(editRecipeId);
  } else {
    const queuedVideo = consumeQueuedVideoForNewRecipe();
    if (queuedVideo) {
      selectedVideos.set(queuedVideo.id, queuedVideo);
    }
    syncIngredientRows();
    renderSelectedVideos();
    updateDirtyState();
  }

  return () => {
    isUnmounted = true;
    if (searchDebounceTimer !== null) {
      window.clearTimeout(searchDebounceTimer);
      searchDebounceTimer = null;
    }
    if (modal.open) {
      modal.close();
    }
    if (discardModal.open) {
      discardModal.close();
    }
    videoPlayerModal.destroy();
    topbar.destroy();
    backBtn.removeEventListener('click', handleBack);
    cancelBtn.removeEventListener('click', handleBack);
    discardKeepBtn.removeEventListener('click', handleDiscardKeep);
    discardConfirmBtn.removeEventListener('click', handleDiscardConfirm);
    discardModal.removeEventListener('click', handleDiscardBackdropClick);
    window.removeEventListener('beforeunload', handleBeforeUnload);
    titleInput.removeEventListener('input', updateDirtyState);
    descInput.removeEventListener('input', updateDirtyState);
    prepInput.removeEventListener('input', updateDirtyState);
    cookInput.removeEventListener('input', updateDirtyState);
    servingsInput.removeEventListener('input', updateDirtyState);
    difficultySelect.removeEventListener('change', updateDirtyState);
    tagsInput.removeEventListener('input', updateDirtyState);
    instructionsInput.removeEventListener('input', updateDirtyState);
    openModalBtn.removeEventListener('click', handleOpenModal);
    modalCloseBtn.removeEventListener('click', handleCloseModal);
    modalDoneBtn.removeEventListener('click', handleCloseModal);
    modal.removeEventListener('click', handleModalBackdropClick);
    filterForm.removeEventListener('submit', handleFilterSubmit);
    searchInput.removeEventListener('input', handleSearchInput);
    playlistSelect.removeEventListener('change', handlePlaylistChange);
    clearFiltersBtn.removeEventListener('click', handleClearFilters);
    toggleOrderBtn.removeEventListener('click', handleToggleOrder);
    toggleAssociatedBtn.removeEventListener('click', handleToggleAssociated);
    clearSelectedBtn.removeEventListener('click', handleClearSelected);
    prevPageBtn.removeEventListener('click', handlePrevPage);
    nextPageBtn.removeEventListener('click', handleNextPage);
    imageUploadBtn.removeEventListener('click', handleImageUploadClick);
    imagePasteBtn.removeEventListener('click', handleImagePasteClick);
    imageRemoveBtn.removeEventListener('click', handleImageRemoveClick);
    imageFileInput.removeEventListener('change', handleImageFileChange);
    coverUploadZone.removeEventListener('dragover', handleCoverDragOver);
    coverUploadZone.removeEventListener('dragleave', handleCoverDragLeave);
    coverUploadZone.removeEventListener('drop', handleCoverDrop);
    window.removeEventListener('paste', handleWindowPaste);
    recipeForm.removeEventListener('submit', handleFormSubmit);
  };
}

export const mountRecipeCreatePage: PageMount = (container, ctx) =>
  mountRecipeFormPage(container, ctx);

export const mountRecipeEditPage: PageMount = (container, ctx) => {
  const recipeId = ctx.params.id;
  if (!recipeId) {
    ctx.navigate('/');
    return;
  }
  return mountRecipeFormPage(container, ctx, recipeId);
};

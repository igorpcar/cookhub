import './home.css';

import { createTopbar } from '../../components/topbar';
import type { PageMount } from '../../router/router';
import { ApiError } from '../../services/api';
import { authService } from '../../services/auth.service';
import { recipeService } from '../../services/recipe.service';
import { authStorage } from '../../services/storage';
import type { Recipe } from '../../types/recipe';

const PAGE_SIZE = 12;
const FILTER_DEBOUNCE_MS = 300;

const DIFFICULTY_LABELS: Record<string, string> = {
  easy: 'Fácil',
  medium: 'Média',
  hard: 'Difícil',
};

function formatMetaLines(recipe: Recipe): string[] {
  const primary: string[] = [];
  const totalMinutes = recipe.prep_time_minutes + recipe.cook_time_minutes;
  if (totalMinutes > 0) primary.push(`${totalMinutes} min`);
  if (recipe.servings > 0) primary.push(`${recipe.servings} porções`);
  if (recipe.difficulty) {
    primary.push(DIFFICULTY_LABELS[recipe.difficulty] ?? recipe.difficulty);
  }

  const secondary: string[] = [
    `${recipe.ingredients.length} ingredientes`,
    `${recipe.videos.length} vídeo(s)`,
  ];

  const lines: string[] = [];
  if (primary.length > 0) lines.push(primary.join(' • '));
  lines.push(secondary.join(' • '));
  return lines;
}

function createRecipeCard(
  recipe: Recipe,
  onOpen: (recipeId: string) => void,
  onTagClick: (tag: string) => void,
): HTMLElement {
  const article = document.createElement('article');
  article.className = 'card recipe-card stack stack--sm';
  article.addEventListener('click', () => onOpen(recipe.id));

  if (recipe.image_url) {
    const img = document.createElement('img');
    img.className = 'recipe-card__image';
    img.src = recipe.image_url;
    img.alt = recipe.title;
    img.loading = 'lazy';
    article.appendChild(img);
  }

  const title = document.createElement('h2');
  title.className = 'recipe-card__title';
  const link = document.createElement('a');
  link.className = 'recipe-card__title-link';
  link.href = `/recipes/${recipe.id}`;
  link.textContent = recipe.title;
  link.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    onOpen(recipe.id);
  });
  title.appendChild(link);
  article.appendChild(title);

  if (recipe.description) {
    const desc = document.createElement('p');
    desc.className = 'text-muted';
    desc.textContent = recipe.description;
    article.appendChild(desc);
  }

  const meta = document.createElement('p');
  meta.className = 'text-muted';
  const metaLines = formatMetaLines(recipe);
  metaLines.forEach((line, index) => {
    if (index > 0) meta.appendChild(document.createElement('br'));
    meta.appendChild(document.createTextNode(line));
  });
  article.appendChild(meta);

  if (recipe.tags.length > 0) {
    const tagsWrapper = document.createElement('div');
    tagsWrapper.className = 'recipe-card__tags';

    for (const tag of recipe.tags) {
      const tagBtn = document.createElement('button');
      tagBtn.type = 'button';
      tagBtn.className = 'tag recipe-card__tag-btn';
      tagBtn.textContent = `#${tag}`;
      tagBtn.addEventListener('click', (event) => {
        event.stopPropagation();
        onTagClick(tag);
      });
      tagsWrapper.appendChild(tagBtn);
    }

    article.appendChild(tagsWrapper);
  }

  return article;
}

export const mountHomePage: PageMount = (container, ctx) => {
  if (!authStorage.getAccessToken()) {
    ctx.navigate('/login');
    return;
  }

  document.title = 'Minhas Receitas — CookHub';

  const topbar = createTopbar({
    activePath: '/',
    navigate: ctx.navigate,
  });

  const main = document.createElement('main');
  main.className = 'container home-main stack';
  main.innerHTML = `
      <section class="home-header">
        <div class="row">
          <h1 class="home-header__title">Minhas Receitas</h1>
          <span id="home-total" class="text-muted"></span>
        </div>
        <button id="home-new-recipe" type="button" class="btn btn--primary">+ Nova receita</button>
      </section>

      <form id="home-filters" class="home-filters">
        <input
          id="home-search"
          type="search"
          class="field__input"
          placeholder="Buscar por título ou descrição..."
          aria-label="Buscar receitas"
        />
        <input
          id="home-tag"
          type="text"
          class="field__input"
          placeholder="Filtrar por tag (ex: massa)"
          aria-label="Filtrar por tag"
        />
        <input
          id="home-ingredient"
          type="text"
          class="field__input"
          placeholder="Filtrar por ingrediente (ex: queijo, tomate)"
          aria-label="Filtrar por ingrediente"
        />
        <button id="home-clear-filters" type="button" class="btn btn--secondary" hidden>Limpar</button>
      </form>

      <div id="home-alert" class="alert" role="alert" hidden></div>

      <section id="home-recipes" aria-live="polite"></section>

      <nav id="home-pagination" class="home-pagination" aria-label="Paginação de receitas" hidden>
        <span id="home-page-info" class="text-muted"></span>
        <div class="row">
          <button id="home-prev-page" type="button" class="btn btn--secondary">Anterior</button>
          <button id="home-next-page" type="button" class="btn btn--secondary">Próxima</button>
        </div>
      </nav>
  `;

  container.append(topbar.element, main);

  const totalEl = main.querySelector<HTMLSpanElement>('#home-total');
  const newRecipeBtn = main.querySelector<HTMLButtonElement>('#home-new-recipe');
  const filterForm = main.querySelector<HTMLFormElement>('#home-filters');
  const searchInput = main.querySelector<HTMLInputElement>('#home-search');
  const tagInput = main.querySelector<HTMLInputElement>('#home-tag');
  const ingredientInput = main.querySelector<HTMLInputElement>('#home-ingredient');
  const clearFiltersBtn = main.querySelector<HTMLButtonElement>('#home-clear-filters');
  const alertBox = main.querySelector<HTMLDivElement>('#home-alert');
  const recipesContainer = main.querySelector<HTMLElement>('#home-recipes');
  const paginationNav = main.querySelector<HTMLElement>('#home-pagination');
  const pageInfoEl = main.querySelector<HTMLSpanElement>('#home-page-info');
  const prevPageBtn = main.querySelector<HTMLButtonElement>('#home-prev-page');
  const nextPageBtn = main.querySelector<HTMLButtonElement>('#home-next-page');

  if (
    !totalEl ||
    !newRecipeBtn ||
    !filterForm ||
    !searchInput ||
    !tagInput ||
    !ingredientInput ||
    !clearFiltersBtn ||
    !alertBox ||
    !recipesContainer ||
    !paginationNav ||
    !pageInfoEl ||
    !prevPageBtn ||
    !nextPageBtn
  ) {
    topbar.destroy();
    return;
  }

  let currentPage = 1;
  let requestSeq = 0;
  let filterDebounceTimer: number | null = null;
  let isUnmounted = false;

  const cancelDebounce = (): void => {
    if (filterDebounceTimer !== null) {
      window.clearTimeout(filterDebounceTimer);
      filterDebounceTimer = null;
    }
  };

  const syncClearButtonVisibility = (): void => {
    const hasFilters = Boolean(
      searchInput.value.trim() || tagInput.value.trim() || ingredientInput.value.trim(),
    );
    clearFiltersBtn.hidden = !hasFilters;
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

  const renderMessage = (text: string): void => {
    const p = document.createElement('p');
    p.className = 'text-muted';
    p.textContent = text;
    recipesContainer.className = '';
    recipesContainer.replaceChildren(p);
  };

  const loadRecipes = async (page: number): Promise<void> => {
    const seq = ++requestSeq;
    currentPage = page;
    setAlert(null);

    const q = searchInput.value.trim();
    const tag = tagInput.value.trim();
    const ingredient = ingredientInput.value.trim();
    syncClearButtonVisibility();

    renderMessage('Carregando receitas...');
    paginationNav.hidden = true;

    try {
      const result = await recipeService.list({
        page,
        pageSize: PAGE_SIZE,
        q,
        tag,
        ingredient,
      });

      if (isUnmounted || seq !== requestSeq) return;

      totalEl.textContent =
        result.total_items === 1
          ? '1 receita salva'
          : `${result.total_items} receitas salvas`;

      if (result.items.length === 0) {
        renderMessage(
          q || tag || ingredient
            ? 'Nenhuma receita encontrada para os filtros informados.'
            : 'Você ainda não tem receitas salvas.',
        );
        return;
      }

      const fragment = document.createDocumentFragment();
      for (const recipe of result.items) {
        const card = createRecipeCard(
          recipe,
          (recipeId) => ctx.navigate(`/recipes/${recipeId}`),
          (selectedTag) => {
            cancelDebounce();
            tagInput.value = selectedTag;
            void loadRecipes(1);
          },
        );
        fragment.appendChild(card);
      }

      recipesContainer.className = 'recipes-grid';
      recipesContainer.replaceChildren(fragment);

      pageInfoEl.textContent = `Página ${result.page} de ${result.total_pages || 1}`;
      prevPageBtn.disabled = !result.has_prev;
      nextPageBtn.disabled = !result.has_next;
      paginationNav.hidden = result.total_pages <= 1;
    } catch (err) {
      if (isUnmounted || seq !== requestSeq) return;

      if (err instanceof ApiError && err.status === 401) {
        authService.logout();
        ctx.navigate('/login');
        return;
      }

      recipesContainer.replaceChildren();
      setAlert(
        err instanceof ApiError
          ? err.message
          : 'Não foi possível carregar suas receitas.',
      );
    }
  };

  const handleFilterSubmit = (event: SubmitEvent): void => {
    event.preventDefault();
    cancelDebounce();
    void loadRecipes(1);
  };

  const handleFilterInput = (): void => {
    syncClearButtonVisibility();
    cancelDebounce();
    filterDebounceTimer = window.setTimeout(() => {
      filterDebounceTimer = null;
      void loadRecipes(1);
    }, FILTER_DEBOUNCE_MS);
  };

  const handleClearFilters = (): void => {
    cancelDebounce();
    searchInput.value = '';
    tagInput.value = '';
    ingredientInput.value = '';
    void loadRecipes(1);
  };

  const handlePrevPage = (): void => {
    if (currentPage > 1) {
      void loadRecipes(currentPage - 1);
    }
  };

  const handleNextPage = (): void => {
    void loadRecipes(currentPage + 1);
  };

  const handleNewRecipe = (): void => {
    ctx.navigate('/recipes/new');
  };

  newRecipeBtn.addEventListener('click', handleNewRecipe);
  filterForm.addEventListener('submit', handleFilterSubmit);
  searchInput.addEventListener('input', handleFilterInput);
  tagInput.addEventListener('input', handleFilterInput);
  ingredientInput.addEventListener('input', handleFilterInput);
  clearFiltersBtn.addEventListener('click', handleClearFilters);
  prevPageBtn.addEventListener('click', handlePrevPage);
  nextPageBtn.addEventListener('click', handleNextPage);

  void loadRecipes(1);

  return () => {
    isUnmounted = true;
    cancelDebounce();
    topbar.destroy();
    newRecipeBtn.removeEventListener('click', handleNewRecipe);
    filterForm.removeEventListener('submit', handleFilterSubmit);
    searchInput.removeEventListener('input', handleFilterInput);
    tagInput.removeEventListener('input', handleFilterInput);
    ingredientInput.removeEventListener('input', handleFilterInput);
    clearFiltersBtn.removeEventListener('click', handleClearFilters);
    prevPageBtn.removeEventListener('click', handlePrevPage);
    nextPageBtn.removeEventListener('click', handleNextPage);
  };
};

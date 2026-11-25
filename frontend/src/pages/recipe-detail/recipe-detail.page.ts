import './recipe-detail.css';

import { createTopbar } from '../../components/topbar';
import {
  createVideoPlayerModal,
  getYouTubeVideoUrl,
  isPlainLeftClick,
} from '../../components/video-player-modal';
import type { PageMount } from '../../router/router';
import { ApiError } from '../../services/api';
import { authService } from '../../services/auth.service';
import { recipeService } from '../../services/recipe.service';
import { authStorage } from '../../services/storage';
import type { Ingredient, Recipe, Video } from '../../types/recipe';

const DIFFICULTY_LABELS: Record<string, string> = {
  easy: 'Fácil',
  medium: 'Média',
  hard: 'Difícil',
};

function createMetaItem(label: string, value: string): HTMLElement {
  const box = document.createElement('div');
  box.className = 'recipe-detail__meta-item';

  const labelEl = document.createElement('span');
  labelEl.className = 'recipe-detail__meta-label';
  labelEl.textContent = label;

  const valueEl = document.createElement('span');
  valueEl.className = 'recipe-detail__meta-value';
  valueEl.textContent = value;

  box.append(labelEl, valueEl);
  return box;
}

function formatIngredient(ing: Ingredient): string {
  const amount = [ing.quantity, ing.unit].filter(Boolean).join(' ');
  const main = amount ? `${amount} — ${ing.name}` : ing.name;
  return ing.notes ? `${main} (${ing.notes})` : main;
}

function createVideoCard(video: Video, onOpen: (video: Video) => void): HTMLElement {
  const ytUrl = getYouTubeVideoUrl(video);

  const card = document.createElement('a');
  card.className = 'recipe-video stack stack--sm';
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

  if (video.thumbnail_url) {
    const img = document.createElement('img');
    img.className = 'recipe-video__thumb';
    img.src = video.thumbnail_url;
    img.alt = video.title;
    img.loading = 'lazy';
    card.appendChild(img);
  }

  const title = document.createElement('h3');
  title.className = 'recipe-video__title';
  title.textContent = video.title;
  card.appendChild(title);

  if (video.channel_title) {
    const channel = document.createElement('p');
    channel.className = 'text-muted';
    channel.textContent = video.channel_title;
    card.appendChild(channel);
  }

  if (video.is_removed_from_playlist) {
    const badge = document.createElement('span');
    badge.className = 'tag';
    badge.textContent = 'Removido da playlist';
    card.appendChild(badge);
  }

  return card;
}

function renderRecipeContent(
  recipe: Recipe,
  onOpenVideo: (video: Video) => void,
): DocumentFragment {
  const fragment = document.createDocumentFragment();

  // Cabeçalho
  const header = document.createElement('header');
  header.className = 'stack stack--sm';

  const title = document.createElement('h1');
  title.className = 'recipe-detail__title';
  title.textContent = recipe.title;
  header.appendChild(title);

  if (recipe.description) {
    const desc = document.createElement('p');
    desc.className = 'text-muted';
    desc.textContent = recipe.description;
    header.appendChild(desc);
  }

  if (recipe.tags.length > 0) {
    const tagsRow = document.createElement('div');
    tagsRow.className = 'row';
    for (const tag of recipe.tags) {
      const tagEl = document.createElement('span');
      tagEl.className = 'tag';
      tagEl.textContent = `#${tag}`;
      tagsRow.appendChild(tagEl);
    }
    header.appendChild(tagsRow);
  }
  fragment.appendChild(header);

  // Imagem
  if (recipe.image_url) {
    const img = document.createElement('img');
    img.className = 'recipe-detail__image';
    img.src = recipe.image_url;
    img.alt = recipe.title;
    fragment.appendChild(img);
  }

  // Metadados
  const metaGrid = document.createElement('section');
  metaGrid.className = 'recipe-detail__meta';
  metaGrid.setAttribute('aria-label', 'Informações da receita');

  const totalMinutes = recipe.prep_time_minutes + recipe.cook_time_minutes;
  metaGrid.append(
    createMetaItem('Preparo', recipe.prep_time_minutes > 0 ? `${recipe.prep_time_minutes} min` : '—'),
    createMetaItem('Cozimento', recipe.cook_time_minutes > 0 ? `${recipe.cook_time_minutes} min` : '—'),
    createMetaItem('Tempo total', totalMinutes > 0 ? `${totalMinutes} min` : '—'),
    createMetaItem('Porções', recipe.servings > 0 ? String(recipe.servings) : '—'),
    createMetaItem(
      'Dificuldade',
      recipe.difficulty ? (DIFFICULTY_LABELS[recipe.difficulty] ?? recipe.difficulty) : '—',
    ),
  );
  fragment.appendChild(metaGrid);

  // Ingredientes
  const ingredientsSection = document.createElement('section');
  ingredientsSection.className = 'card stack stack--sm';

  const ingredientsTitle = document.createElement('h2');
  ingredientsTitle.className = 'recipe-detail__section-title';
  ingredientsTitle.textContent = 'Ingredientes';
  ingredientsSection.appendChild(ingredientsTitle);

  if (recipe.ingredients.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'text-muted';
    empty.textContent = 'Nenhum ingrediente cadastrado.';
    ingredientsSection.appendChild(empty);
  } else {
    const list = document.createElement('ul');
    list.className = 'recipe-detail__ingredients';
    for (const ing of recipe.ingredients) {
      const li = document.createElement('li');
      li.textContent = formatIngredient(ing);
      list.appendChild(li);
    }
    ingredientsSection.appendChild(list);
  }
  fragment.appendChild(ingredientsSection);

  // Modo de preparo
  const instructionsSection = document.createElement('section');
  instructionsSection.className = 'card stack stack--sm';

  const instructionsTitle = document.createElement('h2');
  instructionsTitle.className = 'recipe-detail__section-title';
  instructionsTitle.textContent = 'Modo de preparo';
  instructionsSection.appendChild(instructionsTitle);

  const instructionsText = document.createElement('p');
  if (recipe.instructions) {
    instructionsText.className = 'recipe-detail__instructions';
    instructionsText.textContent = recipe.instructions;
  } else {
    instructionsText.className = 'text-muted';
    instructionsText.textContent = 'Nenhum modo de preparo cadastrado.';
  }
  instructionsSection.appendChild(instructionsText);
  fragment.appendChild(instructionsSection);

  // Vídeos vinculados
  const videosSection = document.createElement('section');
  videosSection.className = 'card stack stack--sm';

  const videosTitle = document.createElement('h2');
  videosTitle.className = 'recipe-detail__section-title';
  videosTitle.textContent = `Vídeos vinculados (${recipe.videos.length})`;
  videosSection.appendChild(videosTitle);

  if (recipe.videos.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'text-muted';
    empty.textContent = 'Nenhum vídeo vinculado a esta receita.';
    videosSection.appendChild(empty);
  } else {
    const videosGrid = document.createElement('div');
    videosGrid.className = 'recipe-detail__videos';
    for (const video of recipe.videos) {
      videosGrid.appendChild(createVideoCard(video, onOpenVideo));
    }
    videosSection.appendChild(videosGrid);
  }
  fragment.appendChild(videosSection);

  return fragment;
}

export const mountRecipeDetailPage: PageMount = (container, ctx) => {
  if (!authStorage.getAccessToken()) {
    ctx.navigate('/login');
    return;
  }

  const recipeId = ctx.params.id;
  if (!recipeId) {
    ctx.navigate('/');
    return;
  }

  document.title = 'Receita — CookTube';

  const topbar = createTopbar({
    activePath: '/',
    navigate: ctx.navigate,
  });

  const main = document.createElement('main');
  main.className = 'container recipe-detail-main stack';
  main.innerHTML = `
      <div class="recipe-detail-actions">
        <button id="detail-back" type="button" class="btn btn--secondary">← Voltar para receitas</button>
        <div class="row">
          <button id="detail-edit" type="button" class="btn btn--secondary" hidden>Editar receita</button>
          <button id="detail-delete" type="button" class="btn btn--danger" hidden>Excluir receita</button>
        </div>
      </div>

      <div id="detail-alert" class="alert" role="alert" hidden></div>

      <article id="detail-content" class="stack" aria-live="polite"></article>
  `;

  container.append(topbar.element, main);

  const backBtn = main.querySelector<HTMLButtonElement>('#detail-back');
  const editBtn = main.querySelector<HTMLButtonElement>('#detail-edit');
  const deleteBtn = main.querySelector<HTMLButtonElement>('#detail-delete');
  const alertBox = main.querySelector<HTMLDivElement>('#detail-alert');
  const contentEl = main.querySelector<HTMLElement>('#detail-content');

  if (!backBtn || !editBtn || !deleteBtn || !alertBox || !contentEl) {
    topbar.destroy();
    return;
  }

  let isUnmounted = false;
  const videoPlayerModal = createVideoPlayerModal({
    navigate: ctx.navigate,
    onVideoLinked: (_video, updated) => {
      if (updated.id === recipeId) {
        void loadRecipe();
      }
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

  const renderStatusText = (text: string): void => {
    const p = document.createElement('p');
    p.className = 'text-muted';
    p.textContent = text;
    contentEl.replaceChildren(p);
  };

  const loadRecipe = async (): Promise<void> => {
    setAlert(null);
    editBtn.hidden = true;
    deleteBtn.hidden = true;
    renderStatusText('Carregando receita...');

    try {
      const recipe = await recipeService.getById(recipeId);
      if (isUnmounted) return;

      document.title = `${recipe.title} — CookTube`;
      contentEl.replaceChildren(
        renderRecipeContent(recipe, (video) => videoPlayerModal.open(video)),
      );
      editBtn.hidden = false;
      deleteBtn.hidden = false;
    } catch (err) {
      if (isUnmounted) return;

      if (err instanceof ApiError && err.status === 401) {
        authService.logout();
        ctx.navigate('/login');
        return;
      }

      contentEl.replaceChildren();
      if (err instanceof ApiError && (err.status === 404 || err.status === 422)) {
        setAlert('Receita não encontrada.');
      } else {
        setAlert(
          err instanceof ApiError
            ? err.message
            : 'Não foi possível carregar a receita.',
        );
      }
    }
  };

  const handleBack = (): void => {
    ctx.navigate('/');
  };

  const handleEdit = (): void => {
    ctx.navigate(`/recipes/${recipeId}/edit`);
  };

  const handleDelete = async (): Promise<void> => {
    if (!window.confirm('Tem certeza que deseja excluir esta receita?')) {
      return;
    }

    setAlert(null);
    deleteBtn.disabled = true;
    deleteBtn.textContent = 'Excluindo...';

    try {
      await recipeService.delete(recipeId);
      if (!isUnmounted) {
        ctx.navigate('/');
      }
    } catch (err) {
      if (isUnmounted) return;

      if (err instanceof ApiError && err.status === 401) {
        authService.logout();
        ctx.navigate('/login');
        return;
      }

      deleteBtn.disabled = false;
      deleteBtn.textContent = 'Excluir receita';
      setAlert(
        err instanceof ApiError
          ? err.message
          : 'Não foi possível excluir a receita.',
      );
    }
  };

  backBtn.addEventListener('click', handleBack);
  editBtn.addEventListener('click', handleEdit);
  deleteBtn.addEventListener('click', handleDelete);

  void loadRecipe();

  return () => {
    isUnmounted = true;
    topbar.destroy();
    videoPlayerModal.destroy();
    backBtn.removeEventListener('click', handleBack);
    editBtn.removeEventListener('click', handleEdit);
    deleteBtn.removeEventListener('click', handleDelete);
  };
};

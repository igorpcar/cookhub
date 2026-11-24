import './styles/layers.css';
import './styles/tokens.css';
import './styles/reset.css';
import './styles/layout.css';
import './styles/components.css';

import { mountHomePage } from './pages/home/home.page';
import { mountLoginPage } from './pages/login/login.page';
import { mountPlaylistsPage } from './pages/playlists/playlists.page';
import { mountRecipeCreatePage, mountRecipeEditPage } from './pages/recipe-create/recipe-create.page';
import { mountRecipeDetailPage } from './pages/recipe-detail/recipe-detail.page';
import { mountRegisterPage } from './pages/register/register.page';
import { mountVideosPage } from './pages/videos/videos.page';
import { Router } from './router/router';

const root = document.querySelector<HTMLElement>('#app');
if (!root) {
  throw new Error('Elemento #app não encontrado no DOM.');
}

const router = new Router(
  root,
  [
    { path: '/', mount: mountHomePage },
    { path: '/login', mount: mountLoginPage },
    { path: '/register', mount: mountRegisterPage },
    { path: '/videos', mount: mountVideosPage },
    { path: '/playlists', mount: mountPlaylistsPage },
    { path: '/recipes/new', mount: mountRecipeCreatePage },
    { path: '/recipes/:id/edit', mount: mountRecipeEditPage },
    { path: '/recipes/:id', mount: mountRecipeDetailPage },
  ],
  '/',
);

router.start();

import { authService } from '../services/auth.service';
import { authStorage } from '../services/storage';

export interface TopbarOptions {
  activePath: '/' | '/videos' | '/playlists' | '';
  navigate: (path: string) => void;
}

export interface TopbarInstance {
  element: HTMLElement;
  destroy: () => void;
}

const NAV_ITEMS: ReadonlyArray<{ path: '/' | '/videos' | '/playlists'; label: string }> = [
  { path: '/', label: 'Receitas' },
  { path: '/videos', label: 'Vídeos' },
  { path: '/playlists', label: 'Playlists' },
];

export function createTopbar(options: TopbarOptions): TopbarInstance {
  const header = document.createElement('header');
  header.className = 'topbar';

  const inner = document.createElement('div');
  inner.className = 'container topbar__inner';

  const left = document.createElement('div');
  left.className = 'row topbar__left';

  const brand = document.createElement('a');
  brand.href = '/';
  brand.className = 'topbar__brand';

  const brandLogo = document.createElement('img');
  brandLogo.src = '/logo.svg';
  brandLogo.alt = '';
  brandLogo.className = 'topbar__logo';
  brandLogo.setAttribute('aria-hidden', 'true');

  const brandText = document.createElement('span');
  brandText.textContent = 'CookTube';

  brand.append(brandLogo, brandText);

  const nav = document.createElement('nav');
  nav.className = 'topbar__nav';
  nav.setAttribute('aria-label', 'Navegação principal');

  const cleanups: Array<() => void> = [];

  const handleBrandClick = (event: MouseEvent): void => {
    event.preventDefault();
    options.navigate('/');
  };
  brand.addEventListener('click', handleBrandClick);
  cleanups.push(() => brand.removeEventListener('click', handleBrandClick));

  for (const item of NAV_ITEMS) {
    const link = document.createElement('a');
    link.href = item.path;
    link.textContent = item.label;
    link.className =
      item.path === options.activePath
        ? 'topbar__link topbar__link--active'
        : 'topbar__link';
    if (item.path === options.activePath) {
      link.setAttribute('aria-current', 'page');
    }

    const handleClick = (event: MouseEvent): void => {
      event.preventDefault();
      options.navigate(item.path);
    };
    link.addEventListener('click', handleClick);
    cleanups.push(() => link.removeEventListener('click', handleClick));
    nav.appendChild(link);
  }

  left.append(brand, nav);

  const right = document.createElement('div');
  right.className = 'row';

  const user = authStorage.getUser();
  if (user) {
    const userName = document.createElement('span');
    userName.className = 'text-muted';
    userName.textContent = user.name;
    right.appendChild(userName);
  }

  const logoutBtn = document.createElement('button');
  logoutBtn.type = 'button';
  logoutBtn.className = 'btn btn--secondary';
  logoutBtn.textContent = 'Sair';

  const handleLogout = (): void => {
    authService.logout();
    options.navigate('/login');
  };
  logoutBtn.addEventListener('click', handleLogout);
  cleanups.push(() => logoutBtn.removeEventListener('click', handleLogout));

  right.appendChild(logoutBtn);
  inner.append(left, right);
  header.appendChild(inner);

  return {
    element: header,
    destroy: () => {
      for (const cleanup of cleanups) {
        cleanup();
      }
    },
  };
}

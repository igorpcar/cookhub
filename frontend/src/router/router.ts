export interface PageContext {
  navigate: (path: string) => void;
  params: Record<string, string>;
}

export type PageCleanup = () => void;
export type PageMount = (container: HTMLElement, ctx: PageContext) => PageCleanup | void;

export interface RouteDefinition {
  path: string;
  mount: PageMount;
}

interface MatchedRoute {
  mount: PageMount;
  params: Record<string, string>;
}

function splitPath(path: string): string[] {
  return path.replace(/^\/+|\/+$/g, '').split('/').filter(Boolean);
}

function matchPath(pattern: string, pathname: string): Record<string, string> | null {
  const patternParts = splitPath(pattern);
  const pathParts = splitPath(pathname);

  if (patternParts.length !== pathParts.length) {
    return null;
  }

  const params: Record<string, string> = {};
  for (let i = 0; i < patternParts.length; i++) {
    const expected = patternParts[i];
    const actual = pathParts[i];
    if (expected.startsWith(':')) {
      params[expected.slice(1)] = decodeURIComponent(actual);
    } else if (expected !== actual) {
      return null;
    }
  }

  return params;
}

export class Router {
  private readonly root: HTMLElement;
  private readonly routes: RouteDefinition[];
  private readonly fallbackPath: string;
  private currentCleanup: PageCleanup | null = null;

  constructor(root: HTMLElement, routes: RouteDefinition[], fallbackPath = '/login') {
    this.root = root;
    this.routes = routes;
    this.fallbackPath = fallbackPath;
  }

  start(): void {
    window.addEventListener('popstate', this.handlePopState);
    this.render(window.location.pathname);
  }

  navigate = (path: string): void => {
    if (window.location.pathname !== path) {
      window.history.pushState({}, '', path);
    }
    this.render(path);
  };

  private readonly handlePopState = (): void => {
    this.render(window.location.pathname);
  };

  private match(pathname: string): MatchedRoute | null {
    for (const route of this.routes) {
      const params = matchPath(route.path, pathname);
      if (params !== null) {
        return { mount: route.mount, params };
      }
    }
    return null;
  }

  private render(pathname: string): void {
    if (this.currentCleanup) {
      this.currentCleanup();
      this.currentCleanup = null;
    }

    let matched = this.match(pathname);
    if (!matched) {
      matched = this.match(this.fallbackPath);
      if (!matched) {
        this.root.textContent = 'Página não encontrada.';
        return;
      }
      if (pathname !== this.fallbackPath) {
        window.history.replaceState({}, '', this.fallbackPath);
      }
    }

    this.root.replaceChildren();
    const cleanup = matched.mount(this.root, {
      navigate: this.navigate,
      params: matched.params,
    });
    if (typeof cleanup === 'function') {
      this.currentCleanup = cleanup;
    }
  }
}

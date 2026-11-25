import type { Video } from '../types/recipe';

const YOUTUBE_VIDEO_ID_RE = /^[a-zA-Z0-9_-]{11}$/;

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

export interface VideoPlayerModalInstance {
  open: (video: Video) => void;
  close: () => void;
  destroy: () => void;
}

export function createVideoPlayerModal(): VideoPlayerModalInstance {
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
    <footer class="video-player-modal__footer">
      <span class="text-muted" data-role="meta"></span>
      <a
        class="btn btn--primary"
        data-role="youtube-link"
        target="_blank"
        rel="noopener noreferrer"
      >
        Abrir no YouTube
      </a>
    </footer>
  `;

  document.body.appendChild(dialog);

  const titleEl = dialog.querySelector<HTMLHeadingElement>('#video-player-modal-title');
  const closeBtn = dialog.querySelector<HTMLButtonElement>('[data-action="close"]');
  const stageEl = dialog.querySelector<HTMLDivElement>('[data-role="stage"]');
  const descEl = dialog.querySelector<HTMLDivElement>('[data-role="description"]');
  const metaEl = dialog.querySelector<HTMLSpanElement>('[data-role="meta"]');
  const ytLink = dialog.querySelector<HTMLAnchorElement>('[data-role="youtube-link"]');

  const stopPlayback = (): void => {
    stageEl?.replaceChildren();
  };

  const close = (): void => {
    stopPlayback();
    if (dialog.open) {
      dialog.close();
    }
  };

  const open = (video: Video): void => {
    if (!titleEl || !stageEl || !descEl || !metaEl || !ytLink) return;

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

  const handleBackdropClick = (event: MouseEvent): void => {
    if (event.target === dialog) {
      close();
    }
  };

  closeBtn?.addEventListener('click', close);
  dialog.addEventListener('click', handleBackdropClick);
  dialog.addEventListener('close', stopPlayback);

  const destroy = (): void => {
    close();
    closeBtn?.removeEventListener('click', close);
    dialog.removeEventListener('click', handleBackdropClick);
    dialog.removeEventListener('close', stopPlayback);
    dialog.remove();
  };

  return { open, close, destroy };
}

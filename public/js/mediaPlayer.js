// Unified media clip renderer for audio, video, image, and YouTube clips
// Supports start/end clipping, blind audio-only reveal for video, and remote host commands.

import { escapeHtml, formatTime, parseYouTubeId } from './common.js';

export class TriviaMediaPlayer {
  constructor(container, { isHost = false, onTimeUpdate = null } = {}) {
    this.container = container;
    this.isHost = isHost;
    this.onTimeUpdate = onTimeUpdate;
    this.media = null;
    this.mediaKey = null;
    this.el = null; // <audio> or <video>
    this.ytIframe = null;
    this.eqBars = null;
    this.lastCommandAt = 0;
    this.stopTimer = null;
    this.muted = false;
    this.revealVideo = true;
    this.isPlaying = false;
  }

  _clearStopTimer() {
    if (this.stopTimer) {
      clearTimeout(this.stopTimer);
      this.stopTimer = null;
    }
  }

  destroy() {
    this._clearStopTimer();
    if (this.el) {
      try { this.el.pause(); } catch (_) {}
      this.el = null;
    }
    this.ytIframe = null;
    this.eqBars = null;
    this.media = null;
    this.mediaKey = null;
    this.container.innerHTML = '';
  }

  render(media, { revealVideo = true, muted = false } = {}) {
    if (!media || !media.url) {
      this.destroy();
      return;
    }
    const nextKey = `${media.kind}|${media.url}|${media.startTime || 0}|${media.endTime ?? ''}|${Boolean(media.hideVideoInitially)}`;
    this.muted = muted;
    this.revealVideo = revealVideo;

    if (nextKey === this.mediaKey) {
      this._applyRevealState();
      if (this.el) this.el.muted = muted;
      return;
    }

    this.destroy();
    this.media = media;
    this.mediaKey = nextKey;

    const start = Math.max(0, Number(media.startTime) || 0);
    const end = media.endTime !== null && media.endTime !== undefined && media.endTime !== '' ? Number(media.endTime) : null;
    const label = media.label || (media.kind === 'audio' ? 'Audio Clip' : media.kind === 'video' ? 'Film / Video Clip' : media.kind === 'youtube' ? 'YouTube Clip' : 'Image Clue');
    const clipBadge = end !== null && end > start ? `${formatTime(start)} → ${formatTime(end)}` : start > 0 ? `From ${formatTime(start)}` : '';

    if (media.kind === 'image') {
      this.container.innerHTML = `
        <div class="media-frame">
          <img src="${escapeHtml(media.url)}" alt="${escapeHtml(label)}" />
          ${label ? `<div class="row-between" style="padding:8px 12px;background:#171613;font-size:0.78rem;color:#aba395;"><span class="mono">IMG · ${escapeHtml(label)}</span></div>` : ''}
        </div>
      `;
      return;
    }

    if (media.kind === 'audio') {
      this.container.innerHTML = `
        <div class="media-frame">
          <div class="audio-visualizer">
            <div class="eq-bars" data-eq>
              <span></span><span></span><span></span><span></span><span></span><span></span><span></span><span></span>
            </div>
            <div class="row-wrap" style="justify-content:center;">
              <span class="badge" style="background:#2d2a23;color:#f3eee4;border-color:#4c463b;">AUDIO · ${escapeHtml(label)}</span>
              ${clipBadge ? `<span class="badge mono" style="background:#3d3013;color:#f4c85a;border-color:#785a1c;">${escapeHtml(clipBadge)}</span>` : ''}
            </div>
            <audio ${this.isHost ? 'controls' : ''} preload="metadata" src="${escapeHtml(media.url)}" style="width:100%;max-width:480px;${this.isHost ? '' : 'display:none;'}"></audio>
          </div>
        </div>
      `;
      this.el = this.container.querySelector('audio');
      this.eqBars = this.container.querySelector('[data-eq]');
      this._bindMediaElement(start, end);
      return;
    }

    if (media.kind === 'video') {
      this.container.innerHTML = `
        <div class="media-frame">
          <div class="audio-visualizer hidden" data-blind-cover>
            <div class="eq-bars" data-eq>
              <span></span><span></span><span></span><span></span><span></span><span></span><span></span><span></span>
            </div>
            <span class="badge" style="background:#2d2a23;color:#f3eee4;border-color:#4c463b;">Audio Only — Video Hidden</span>
            ${clipBadge ? `<span class="badge mono" style="background:#3d3013;color:#f4c85a;border-color:#785a1c;">${escapeHtml(clipBadge)}</span>` : ''}
          </div>
          <video ${this.isHost ? 'controls' : ''} playsinline preload="metadata" src="${escapeHtml(media.url)}"></video>
          <div class="row-between" style="padding:8px 12px;background:#171613;font-size:0.78rem;color:#aba395;">
            <span class="mono">VIDEO · ${escapeHtml(label)}</span>
            ${clipBadge ? `<span class="mono" style="color:#e0aa3a;">${escapeHtml(clipBadge)}</span>` : ''}
          </div>
        </div>
      `;
      this.el = this.container.querySelector('video');
      this.eqBars = this.container.querySelector('[data-eq]');
      this._bindMediaElement(start, end);
      this._applyRevealState();
      return;
    }

    if (media.kind === 'youtube') {
      const videoId = parseYouTubeId(media.url);
      if (!videoId) {
        this.container.innerHTML = `<div class="panel-solid text-sm muted">Invalid YouTube URL.</div>`;
        return;
      }
      const params = new URLSearchParams({
        enablejsapi: '1',
        rel: '0',
        modestbranding: '1',
        playsinline: '1',
        start: String(Math.floor(start)),
      });
      if (end !== null && end > start) params.set('end', String(Math.ceil(end)));
      const embedUrl = `https://www.youtube.com/embed/${encodeURIComponent(videoId)}?${params.toString()}`;
      this.container.innerHTML = `
        <div class="media-frame">
          <div class="audio-visualizer hidden" data-blind-cover>
            <div class="eq-bars" data-eq>
              <span></span><span></span><span></span><span></span><span></span><span></span><span></span><span></span>
            </div>
            <span class="badge" style="background:#2d2a23;color:#f3eee4;border-color:#4c463b;">Audio Only — Video Hidden</span>
            ${clipBadge ? `<span class="badge mono" style="background:#3d3013;color:#f4c85a;border-color:#785a1c;">${escapeHtml(clipBadge)}</span>` : ''}
          </div>
          <iframe
            src="${escapeHtml(embedUrl)}"
            allow="autoplay; encrypted-media; picture-in-picture"
            allowfullscreen
            data-yt-frame
            style="${this.revealVideo ? '' : 'height:1px;opacity:0;pointer-events:none;'}"
          ></iframe>
          <div class="row-between" style="padding:8px 12px;background:#171613;font-size:0.78rem;color:#aba395;">
            <span class="mono">YT · ${escapeHtml(label)}</span>
            ${clipBadge ? `<span class="mono" style="color:#e0aa3a;">${escapeHtml(clipBadge)}</span>` : ''}
          </div>
        </div>
      `;
      this.ytIframe = this.container.querySelector('[data-yt-frame]');
      this.eqBars = this.container.querySelector('[data-eq]');
      this._applyRevealState();
    }
  }

  _applyRevealState() {
    if (!this.media) return;
    const cover = this.container.querySelector('[data-blind-cover]');
    if (this.media.kind === 'video' && this.el) {
      if (this.revealVideo || this.isHost) {
        this.el.style.display = 'block';
        if (cover) cover.classList.add('hidden');
      } else {
        this.el.style.display = 'none';
        if (cover) cover.classList.remove('hidden');
      }
    }
    if (this.media.kind === 'youtube' && this.ytIframe) {
      if (this.revealVideo || this.isHost) {
        this.ytIframe.style.height = '';
        this.ytIframe.style.opacity = '1';
        this.ytIframe.style.pointerEvents = 'auto';
        if (cover) cover.classList.add('hidden');
      } else {
        this.ytIframe.style.height = '1px';
        this.ytIframe.style.opacity = '0';
        this.ytIframe.style.pointerEvents = 'none';
        if (cover) cover.classList.remove('hidden');
      }
    }
  }

  _bindMediaElement(start, end) {
    if (!this.el) return;
    this.el.muted = this.muted;
    this.el.addEventListener('loadedmetadata', () => {
      if (start > 0 && start < this.el.duration) {
        try { this.el.currentTime = start; } catch (_) {}
      }
    });
    this.el.addEventListener('play', () => {
      this.isPlaying = true;
      this.eqBars?.classList.add('playing');
    });
    this.el.addEventListener('pause', () => {
      this.isPlaying = false;
      this.eqBars?.classList.remove('playing');
    });
    this.el.addEventListener('ended', () => {
      this.isPlaying = false;
      this.eqBars?.classList.remove('playing');
    });
    this.el.addEventListener('timeupdate', () => {
      if (end !== null && end > start && this.el.currentTime >= end) {
        this.el.pause();
        this.isPlaying = false;
        this.eqBars?.classList.remove('playing');
      }
      if (this.onTimeUpdate) this.onTimeUpdate(this.el.currentTime);
    });
  }

  _postYT(func, args = []) {
    if (!this.ytIframe?.contentWindow) return;
    this.ytIframe.contentWindow.postMessage(
      JSON.stringify({ event: 'command', func, args }),
      '*'
    );
  }

  applyRemoteState(mediaState) {
    if (!mediaState || !this.media) return;
    this.revealVideo = Boolean(mediaState.revealVideo);
    this.muted = Boolean(mediaState.muted);
    this._applyRevealState();
    if (this.el) this.el.muted = this.muted;
    if (this.media.kind === 'youtube') {
      this._postYT(this.muted ? 'mute' : 'unMute');
    }

    const cmd = mediaState.command;
    if (!cmd || cmd.at === this.lastCommandAt) return;
    this.lastCommandAt = cmd.at;

    const start = Math.max(0, Number(this.media.startTime) || 0);
    const end =
      this.media.endTime !== null && this.media.endTime !== undefined && this.media.endTime !== ''
        ? Number(this.media.endTime)
        : null;

    if (cmd.action === 'play') {
      this._clearStopTimer();
      if (this.el) {
        if (end !== null && this.el.currentTime >= end - 0.1) this.el.currentTime = start;
        else if (this.el.currentTime < start) this.el.currentTime = start;
        this.el.play().catch((err) => {
          console.warn('Autoplay blocked until user clicks stage:', err?.message);
        });
      } else if (this.media.kind === 'youtube') {
        this._postYT('playVideo');
        this.eqBars?.classList.add('playing');
        if (end !== null && end > start) {
          this.stopTimer = setTimeout(() => {
            this._postYT('pauseVideo');
            this.eqBars?.classList.remove('playing');
          }, (end - start) * 1000);
        }
      }
    } else if (cmd.action === 'pause' || cmd.action === 'stop') {
      this._clearStopTimer();
      if (this.el) this.el.pause();
      if (this.media.kind === 'youtube') {
        this._postYT('pauseVideo');
        this.eqBars?.classList.remove('playing');
      }
    } else if (cmd.action === 'replay') {
      this._clearStopTimer();
      if (this.el) {
        this.el.currentTime = start;
        this.el.play().catch(() => {});
      } else if (this.media.kind === 'youtube') {
        this._postYT('seekTo', [start, true]);
        this._postYT('playVideo');
        this.eqBars?.classList.add('playing');
        if (end !== null && end > start) {
          this.stopTimer = setTimeout(() => {
            this._postYT('pauseVideo');
            this.eqBars?.classList.remove('playing');
          }, (end - start) * 1000);
        }
      }
    } else if (cmd.action === 'reset') {
      this._clearStopTimer();
      if (this.el) {
        this.el.pause();
        try { this.el.currentTime = start; } catch (_) {}
      } else if (this.media.kind === 'youtube') {
        this._postYT('seekTo', [start, true]);
        this._postYT('pauseVideo');
        this.eqBars?.classList.remove('playing');
      }
    }
  }
}

(() => {
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const currentUrl = new URL(location.href);
  const directoryPath = new URL('./', currentUrl).pathname;
  const homePath = new URL('index.html', currentUrl).pathname;
  const pagePaths = new Set(['index.html', 'codex.html', 'board.html', 'section.html', 'saveus.html', './'].map(path => new URL(path, currentUrl).pathname));
  let navigating = false;
  let navigationTimer;
  let entranceTimer = setTimeout(() => document.body.classList.remove('page-transition-in'), reducedMotion.matches ? 200 : 800);
  document.addEventListener('click', (event) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target.closest?.('a[href]');
    if (!link || link.hasAttribute('download') || (link.target && link.target !== '_self')) return;
    const destination = new URL(link.href, currentUrl);
    if (destination.protocol !== currentUrl.protocol || destination.host !== currentUrl.host || !pagePaths.has(destination.pathname)) return;
    const currentPath = currentUrl.pathname === directoryPath ? homePath : currentUrl.pathname;
    const destinationPath = destination.pathname === directoryPath ? homePath : destination.pathname;
    if (destinationPath === currentPath) return;
    event.preventDefault();
    if (navigating) return;
    navigating = true;
    clearTimeout(entranceTimer);
    document.querySelectorAll('dialog[open]').forEach(dialog => dialog.close());
    document.body.classList.remove('page-transition-in');
    document.body.classList.add('page-transition-out');
    navigationTimer = setTimeout(() => {
      window.location.assign(destination.href);
    }, reducedMotion.matches ? 180 : 780);
  });
  window.addEventListener('pageshow', (event) => {
    if (!event.persisted) return;
    clearTimeout(navigationTimer);
    clearTimeout(entranceTimer);
    navigating = false;
    document.body.classList.remove('page-transition-out', 'page-transition-in');
  });

  const header = document.querySelector('.site-header');
  const menu = document.querySelector('.menu-toggle');
  if (!header || !menu) return;
  const closeMenu = () => {
    header.classList.remove('menu-open');
    menu.setAttribute('aria-expanded', 'false');
    menu.setAttribute('aria-label', '메뉴 열기');
  };
  menu.addEventListener('click', () => {
    const open = header.classList.toggle('menu-open');
    menu.setAttribute('aria-expanded', String(open));
    menu.setAttribute('aria-label', open ? '메뉴 닫기' : '메뉴 열기');
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && header.classList.contains('menu-open')) {
      closeMenu();
      menu.focus();
    }
  });
  matchMedia('(min-width: 641px)').addEventListener('change', closeMenu);
  document.querySelectorAll('[data-close-dialog]').forEach((button) => {
    button.addEventListener('click', () => button.closest('dialog').close());
  });
  document.querySelectorAll('dialog').forEach((dialog) => {
    dialog.addEventListener('click', (event) => {
      const bounds = dialog.getBoundingClientRect();
      if (event.target === dialog && (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom)) dialog.close();
    });
  });

  const playlist = [
    { title: 'Blackout', artist: 'ShootingCat', src: 'mp3/Blackout.mp3' },
    { title: 'Spill', artist: 'Geneburn', src: 'mp3/Spill.mp3' },
    { title: 'Kletka', artist: 'Molchat Doma', src: 'mp3/Molchat Doma - Kletka (Official Lyrics Video) Молчат Дома - Клетка.mp3' },
    { title: 'Awakening', artist: 'Positively Dark', src: 'mp3/Awakening.mp3' },
    { title: 'Lights out', artist: 'ShootingCat', src: 'mp3/Lights out.mp3' },
    { title: 'Outrun The Nightmare', artist: 'Potoe', src: 'mp3/OutrunTheNightmare.mp3' },
    { title: '???', artist: '???', src: 'mp3/random_noise.mp3' }
  ];
  const storageKey = 'project-pestilence-player-state';
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(storageKey)); } catch {}
  let index = Number.isInteger(saved?.trackIndex) ? ((saved.trackIndex % playlist.length) + playlist.length) % playlist.length : 0;
  const audio = new Audio();
  audio.preload = 'metadata';
  const widget = document.getElementById('music-widget');
  const title = document.getElementById('music-title');
  const artist = document.getElementById('music-artist');
  const play = document.getElementById('music-play');
  const progress = document.getElementById('music-progress');
  const time = document.getElementById('music-time');
  const status = document.getElementById('music-status');
  const playIcon = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="m8 4 13 8-13 8z"/></svg>';
  const pauseIcon = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6 4h4v16H6zM14 4h4v16h-4z"/></svg>';
  let restoreTime = Number.isFinite(saved?.currentTime) && saved.currentTime > 0 ? saved.currentTime : 0;
  let lastSavedSecond = -1;
  function save() {
    try {
      localStorage.setItem(storageKey, JSON.stringify({ trackIndex: index, isPlaying: !audio.paused, currentTime: audio.currentTime }));
    } catch {}
  }
  function syncState() {
    const playing = !audio.paused;
    widget.classList.toggle('is-playing', playing);
    play.innerHTML = playing ? pauseIcon : playIcon;
    play.setAttribute('aria-label', playing ? '음악 일시 정지' : '음악 재생');
    status.textContent = playing ? '재생 중' : '일시 정지';
    save();
  }
  function formatTime(seconds) {
    if (!Number.isFinite(seconds)) return '0:00';
    return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
  }
  function updateProgress() {
    const duration = Number.isFinite(audio.duration) ? audio.duration : 0;
    progress.value = duration ? audio.currentTime / duration * 100 : 0;
    progress.setAttribute('aria-valuetext', `전체 ${formatTime(duration)} 중 ${formatTime(audio.currentTime)}`);
    time.textContent = `${formatTime(audio.currentTime)} / ${formatTime(duration)}`;
    const second = Math.floor(audio.currentTime);
    if (second !== lastSavedSecond && second % 5 === 0) { lastSavedSecond = second; save(); }
  }
  async function startPlayback() {
    try { await audio.play(); } catch {
      status.textContent = audio.error ? '곡을 불러올 수 없습니다. 다음 곡을 선택해 주세요.' : '재생 버튼을 눌러 계속 들으세요';
    }
  }
  function loadTrack(nextIndex, resume = false) {
    audio.pause();
    index = (nextIndex + playlist.length) % playlist.length;
    title.textContent = playlist[index].title;
    artist.textContent = playlist[index].artist;
    audio.src = encodeURI(playlist[index].src);
    audio.load();
    progress.value = 0;
    time.textContent = '0:00';
    if (resume) startPlayback();
  }
  audio.addEventListener('loadedmetadata', () => {
    if (restoreTime && Number.isFinite(audio.duration)) audio.currentTime = Math.min(restoreTime, audio.duration);
    restoreTime = 0;
    updateProgress();
  });
  audio.addEventListener('play', syncState);
  audio.addEventListener('pause', syncState);
  audio.addEventListener('timeupdate', updateProgress);
  audio.addEventListener('error', () => { status.textContent = '곡을 불러올 수 없습니다. 다음 곡을 선택해 주세요.'; });
  audio.addEventListener('ended', () => { restoreTime = 0; loadTrack(index + 1, true); });
  play.addEventListener('click', () => audio.paused ? startPlayback() : audio.pause());
  document.getElementById('music-prev').addEventListener('click', () => { restoreTime = 0; loadTrack(index - 1, !audio.paused); save(); });
  document.getElementById('music-next').addEventListener('click', () => { restoreTime = 0; loadTrack(index + 1, !audio.paused); save(); });
  progress.addEventListener('input', () => {
    if (Number.isFinite(audio.duration)) { audio.currentTime = Number(progress.value) / 100 * audio.duration; updateProgress(); save(); }
  });
  window.addEventListener('pagehide', save);
  loadTrack(index);
  if (saved?.isPlaying) startPlayback();
})();

(() => {
  const secretCode = '62831853071795';
  let typedCode = '';
  let secretOpened = false;
  document.addEventListener('keydown', (event) => {
    const target = event.target;
    if (event.defaultPrevented || event.isComposing || event.repeat || event.ctrlKey || event.metaKey || event.altKey
        || target?.isContentEditable || target?.closest?.('input, textarea, select, [contenteditable]')) {
      typedCode = '';
      return;
    }
    if (!/^\d$/.test(event.key)) {
      typedCode = '';
      return;
    }
    typedCode = (typedCode + event.key).slice(-secretCode.length);
    if (typedCode === secretCode && !secretOpened) {
      event.preventDefault();
      secretOpened = true;
      typedCode = '';
      document.getElementById('saveus-link').click();
    }
  });
  window.addEventListener('pageshow', () => { typedCode = ''; secretOpened = false; });

  const dialog = document.getElementById('trailer-dialog');
  const player = document.getElementById('trailer-player');
  document.querySelectorAll('[data-open-trailer]').forEach((button) => {
    button.addEventListener('click', () => {
      const videoId = button.dataset.videoId || 'qIxnS2lE6c4';
      const videoTitle = button.dataset.videoTitle || 'Project: Pestilence 게임 예고편';
      const iframe = document.createElement('iframe');
      iframe.className = 'video-frame';
      iframe.src = `https://www.youtube.com/embed/${encodeURIComponent(videoId)}?autoplay=1`;
      iframe.title = videoTitle;
      iframe.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
      iframe.referrerPolicy = 'strict-origin-when-cross-origin';
      iframe.allowFullscreen = true;
      player.replaceChildren(iframe);
      document.getElementById('trailer-title').textContent = videoTitle;
      dialog.showModal();
    });
  });
  dialog.addEventListener('close', () => player.replaceChildren());
  const posts = document.getElementById('board-posts');
  const categories = { announcement: '공지사항', 'off-topic': '자유게시판', help: '질문·도움', information: '정보' };
  async function loadPosts() {
    posts.textContent = '최근 게시물을 불러오는 중입니다…';
    posts.classList.add('status-message');
    try {
      const response = await fetch('/api/posts?limit=3');
      if (!response.ok) throw new Error('Unable to load posts');
      const result = await response.json();
      if (!Array.isArray(result.posts)) throw new Error('Invalid posts response');
      posts.replaceChildren();
      posts.classList.remove('status-message');
      if (!result.posts.length) {
        const empty = document.createElement('p');
        empty.className = 'status-message';
        empty.textContent = '아직 게시물이 없습니다. 게시판에 첫 이야기를 남겨 보세요.';
        posts.append(empty);
      }
      for (const post of result.posts) {
        const row = document.createElement('a');
        row.className = 'latest-row';
        row.href = `board.html?post=${encodeURIComponent(post.post_id)}#community`;
        const category = document.createElement('span');
        category.className = 'latest-category';
        category.textContent = categories[post.category] || '자유게시판';
        const title = document.createElement('span');
        title.className = 'latest-title';
        title.textContent = post.title;
        const date = document.createElement('time');
        date.className = 'latest-date';
        const created = new Date(post.created_at);
        if (!Number.isNaN(created.getTime())) {
          date.dateTime = created.toISOString();
          date.textContent = created.toLocaleDateString('ko-KR', { day: 'numeric', month: 'short', year: 'numeric' });
        }
        row.append(category, title, date);
        posts.append(row);
      }
    } catch {
      const text = document.createElement('p');
      text.textContent = '지금은 커뮤니티 게시물을 불러올 수 없습니다.';
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.className = 'button button-small';
      retry.textContent = '다시 시도';
      retry.addEventListener('click', loadPosts);
      posts.replaceChildren(text, retry);
    }
  }
  loadPosts();
})();

(() => {
  const loginDialog = document.getElementById('login-dialog');
  const loginForm = document.getElementById('login-form');
  const loginError = document.getElementById('login-error');
  const postDialog = document.getElementById('post-dialog');
  const postForm = document.getElementById('post-form');
  const postError = document.getElementById('post-error');
  const postList = document.getElementById('post-list');
  const sessionMessage = document.getElementById('board-session-message');
  const currentUser = document.getElementById('board-current-user');
  const createPostButton = document.getElementById('create-post-button');
  const logoutButton = document.getElementById('logout-button');
  let authenticatedUser = null;
  let typedUnlockSequence = '';
  const postCategories = {
    announcement: { name: '공지사항', color: '#e9c2b7' },
    'off-topic': { name: '자유게시판', color: '#c5d5ce' },
    help: { name: '질문·도움', color: '#d8ccaa' },
    information: { name: '정보', color: '#becadc' }
  };
  const categoryFilter = document.getElementById('category-filter');
  const signInButton = document.getElementById('sign-in-button');
  const searchInput = document.getElementById('board-search');
  let loadedPosts = [];
  let loadSequence = 0;
  let highlightedPost = false;
  function filterPosts() {
    const query = searchInput.value.trim().toLocaleLowerCase();
    renderPosts(loadedPosts.filter(post => `${post.title} ${post.content} ${post.username}`.toLocaleLowerCase().includes(query)));
  }
  searchInput.addEventListener('input', filterPosts);
  document.querySelectorAll('[data-category]').forEach(button => {
    button.addEventListener('click', () => {
      categoryFilter.value = button.dataset.category;
      document.querySelectorAll('[data-category]').forEach(tab => tab.setAttribute('aria-pressed', String(tab === button)));
      loadPosts().catch(showBoardLoadError);
    });
  });
  signInButton.addEventListener('click', () => {
    loginError.classList.add('hidden');
    loginDialog.showModal();
  });
  
  async function apiRequest(url, options) {
    const response = await fetch(url, {
      credentials: 'same-origin',
      ...options
    });
    if (response.status === 204) return null;
  
    let result;
    try {
      result = await response.json();
    } catch {
      throw new Error('서버에 연결할 수 없습니다. 잠시 후 다시 시도해 주세요.');
    }
    if (!response.ok) {
      throw new Error(result.error === 'Post not found.' ? '게시물을 찾을 수 없습니다.' : result.error || '요청을 처리하지 못했습니다.');
    }
    return result;
  }
  
  function showError(element, error) {
    element.textContent = error.message;
    element.classList.remove('hidden');
  }
  
  function setAuthenticatedUser(user) {
    authenticatedUser = user;
    const loggedIn = Boolean(user);
    sessionMessage.textContent = loggedIn
      ? '로그인되었습니다. 글을 작성하거나 댓글로 이야기를 나눠 보세요.'
      : '다양한 이야기를 둘러보세요. 로그인하면 함께 참여할 수 있습니다.';
    currentUser.textContent = loggedIn ? user.username : '';
    currentUser.classList.toggle('hidden', !loggedIn);
    createPostButton.classList.toggle('hidden', !loggedIn);
    logoutButton.classList.toggle('hidden', !loggedIn);
    signInButton.classList.toggle('hidden', loggedIn);
  }
  
  function makeActionButton(label, className, handler) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = className;
    button.textContent = label;
    button.addEventListener('click', handler);
    return button;
  }
  
  function openPostEditor(post) {
    postForm.reset();
    postError.textContent = '';
    postError.classList.add('hidden');
    document.getElementById('post-dialog-title').textContent = post ? '글 수정' : '글 작성';
    postForm.dataset.postId = post ? String(post.post_id) : '';
    document.getElementById('post-title').value = post ? post.title : '';
    document.getElementById('post-content').value = post ? post.content : '';
    const announcementOption = document.getElementById('announcement-option');
    announcementOption.hidden = authenticatedUser?.isAdmin !== true;
    announcementOption.disabled = authenticatedUser?.isAdmin !== true;
    document.getElementById('post-category').value = post?.category || 'off-topic';
    postDialog.showModal();
  }
  
  function renderPosts(posts) {
    postList.replaceChildren();
    if (posts.length === 0) {
      const emptyMessage = document.createElement('p');
      emptyMessage.className = 'status-message';
      emptyMessage.textContent = searchInput.value.trim()
        ? '검색 결과가 없습니다.'
        : '아직 게시물이 없습니다. 첫 이야기를 남겨 보세요.';
      postList.append(emptyMessage);
      return;
    }
  
    for (const post of posts) {
      const article = document.createElement('article');
      article.className = 'board-post';
      article.id = `post-${post.post_id}`;
  
      const header = document.createElement('div');
      header.className = 'post-header';
      const heading = document.createElement('h2');
      heading.className = 'post-title';
      heading.textContent = post.title;
  
      const metadata = document.createElement('p');
      metadata.className = 'post-meta';
      const createdAt = new Date(post.created_at);
      const source = post.source === 'roblox' ? ' · Roblox' : post.show_in_roblox ? ' · 게임 내 공지' : '';
      metadata.textContent = `${post.username}${source} · ${Number.isNaN(createdAt.getTime()) ? '' : createdAt.toLocaleString('ko-KR')}`;
      header.append(heading, metadata);
      article.append(header);
      const category = postCategories[post.category] || postCategories['off-topic'];
      const badge = document.createElement('p');
      badge.className = 'post-category';
      badge.style.color = category.color;
      badge.textContent = category.name + (post.updated_at ? ' · 수정됨' : '');
      article.append(badge);
  
      const content = document.createElement('p');
      content.className = 'post-content';
      content.textContent = post.content;
      article.append(content);
  
      addComments(article, post);
      if (authenticatedUser && (authenticatedUser.isAdmin || (post.source !== 'roblox'
          && post.username === authenticatedUser.username && post.category !== 'announcement'))) {
        const actions = document.createElement('div');
        actions.className = 'post-actions';
        if (post.source !== 'roblox') {
          actions.append(makeActionButton(
            '수정',
            'quiet-button',
            () => openPostEditor(post)
          ));
        }
        actions.append(
          makeActionButton(
            '삭제',
            'quiet-button danger',
            async () => {
              if (!window.confirm('이 게시물을 삭제할까요?')) return;
              try {
                await apiRequest(`/api/posts/${encodeURIComponent(post.post_id)}`, { method: 'DELETE' });
                await loadPosts();
              } catch (error) {
                window.alert(error.message);
              }
            }
          )
        );
        article.append(actions);
      }
  
      postList.append(article);
    }
  }
  
  async function loadPosts() {
    const sequence = ++loadSequence;
    postList.setAttribute('aria-busy', 'true');
    try {
      const result = await apiRequest('/api/posts?category=' + encodeURIComponent(categoryFilter.value));
      if (sequence !== loadSequence) return;
      loadedPosts = result.posts;
      filterPosts();
      const selected = new URLSearchParams(location.search).get('post');
      const target = selected && document.getElementById(`post-${selected}`);
      if (target && !highlightedPost) {
        target.scrollIntoView({ block: 'center' });
        highlightedPost = true;
      }
    } catch (error) {
      if (sequence === loadSequence) throw error;
    } finally {
      if (sequence === loadSequence) postList.removeAttribute('aria-busy');
    }
  }
  
  function addComments(article, post) {
    const panel = document.createElement('section');
    panel.className = 'comments-panel';
    panel.hidden = true;
    const toggle = makeActionButton('댓글', 'quiet-button comments-toggle', async () => {
      panel.hidden = !panel.hidden;
      toggle.setAttribute('aria-expanded', String(!panel.hidden));
      if (!panel.hidden) await refreshComments();
    });
    toggle.setAttribute('aria-expanded', 'false');
    const entries = document.createElement('div');
    entries.className = 'comments-list';
    const message = document.createElement('p');
    message.className = 'form-help';
    const older = makeActionButton('이전 댓글', 'quiet-button', () => refreshComments(nextCursor));
    older.hidden = true;
    let nextCursor = null;
    const base = `/api/posts/${encodeURIComponent(post.post_id)}/comments`;
    async function refreshComments(cursor) {
      try {
        const result = await apiRequest(base + (cursor ? '?cursor=' + encodeURIComponent(cursor) : ''));
        if (!cursor) entries.replaceChildren();
        const fragment = document.createDocumentFragment();
        for (const comment of result.comments) {
          const entry = document.createElement('div');
          entry.className = 'comment-entry';
          const meta = document.createElement('p');
          meta.className = 'comment-meta';
          meta.textContent = `${comment.authorName} · ${new Date(comment.createdAt).toLocaleString('ko-KR')}`
            + (comment.moderation === 'pending' ? ' · 승인 대기 중' : '')
            + (comment.robloxFiltered ? ' · Roblox 필터 적용' : ' · 웹사이트 전용');
          const body = document.createElement('p');
          body.className = 'comment-body';
          body.textContent = comment.content;
          entry.append(meta, body);
          if (authenticatedUser?.isAdmin) {
            for (const state of comment.moderation === 'pending' ? ['approved', 'rejected'] : ['rejected']) {
              entry.append(makeActionButton(state === 'approved' ? '승인' : '삭제', 'quiet-button', async () => {
                try {
                  await apiRequest(`${base}/${comment.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ moderation: state }) });
                  await refreshComments();
                } catch (error) { message.textContent = error.message; }
              }));
            }
          }
          fragment.append(entry);
        }
        if (cursor) entries.prepend(fragment); else entries.append(fragment);
        nextCursor = result.nextCursor;
        older.hidden = !nextCursor;
        message.textContent = entries.childElementCount ? '' : '아직 댓글이 없습니다.';
      } catch (error) { message.textContent = error.message; }
    }
    panel.append(entries, older, message);
    if (authenticatedUser) {
      const form = document.createElement('form');
      form.className = 'comment-form';
      const input = document.createElement('textarea');
      input.className = 'field';
      input.maxLength = 1000; input.rows = 3; input.required = true;
      input.placeholder = '댓글을 입력해 주세요 (최대 1,000자)';
      input.setAttribute('aria-label', '댓글');
      const help = document.createElement('p');
      help.className = 'form-help';
      help.textContent = '댓글은 관리자 승인 후 웹사이트에만 표시됩니다. 1분에 한 번 작성할 수 있습니다.';
      const submit = document.createElement('button');
      submit.type = 'submit'; submit.className = 'button button-small'; submit.textContent = '댓글 등록';
      form.append(input, help, submit);
      let receipt = null;
      input.addEventListener('input', () => { receipt = null; });
      form.addEventListener('submit', async (event) => {
        event.preventDefault(); submit.disabled = true;
        receipt ||= crypto.randomUUID();
        try {
          const result = await apiRequest(base, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({content: input.value, requestId: receipt}) });
          input.value = ''; receipt = null;
          await refreshComments();
          message.textContent = result.pending ? '댓글이 등록되었습니다. 관리자 승인 후 웹사이트에만 표시됩니다.' : result.message;
        } catch (error) { message.textContent = error.message; }
        finally { submit.disabled = false; }
      });
      panel.append(form);
    }
    article.append(toggle, panel);
  }
  categoryFilter.addEventListener('change', () => loadPosts().catch(showBoardLoadError));
  
  function showBoardLoadError(error) {
    console.error('Unable to load the community board.', error);
    postList.replaceChildren();
    const errorMessage = document.createElement('p');
    errorMessage.className = 'status-message form-error';
    errorMessage.textContent = '게시물을 불러올 수 없습니다. 잠시 후 다시 시도해 주세요.';
    postList.append(errorMessage);
    const retry = makeActionButton('다시 시도', 'button button-small', () => loadPosts().catch(showBoardLoadError));
    errorMessage.append(document.createElement('br'), retry);
  }
  
  document.addEventListener('keydown', (event) => {
    if (loginDialog.open || postDialog.open) return;
    if (event.ctrlKey || event.altKey || event.metaKey) {
      typedUnlockSequence = '';
      return;
    }
    if (event.target instanceof HTMLElement &&
        (event.target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(event.target.tagName))) {
      typedUnlockSequence = '';
      return;
    }
    if (event.key.length !== 1) return;
  
    const unlockPhrase = 'rlawjsdmsEhdajrdmfkdi';
    typedUnlockSequence = (typedUnlockSequence + event.key).slice(-unlockPhrase.length);
    if (typedUnlockSequence === unlockPhrase) {
      event.preventDefault();
      typedUnlockSequence = '';
      if (!authenticatedUser) {
        loginError.classList.add('hidden');
        loginDialog.showModal();
        document.getElementById('login-username').focus();
      }
    }
  });
  
  loginForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    loginError.classList.add('hidden');
    const formData = new FormData(loginForm);
    try {
      const result = await apiRequest('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: formData.get('username'),
          password: formData.get('password')
        })
      });
      setAuthenticatedUser(result.user);
      loginDialog.close();
      loginForm.reset();
    } catch (error) {
      showError(loginError, error);
      return;
    }
    try {
      await loadPosts();
    } catch (error) {
      showBoardLoadError(error);
    }
  });
  
  document.getElementById('cancel-login-button').addEventListener('click', () => loginDialog.close());
  createPostButton.addEventListener('click', () => openPostEditor(null));
  document.getElementById('cancel-post-button').addEventListener('click', () => postDialog.close());
  
  postForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    postError.classList.add('hidden');
    const postId = postForm.dataset.postId;
    const method = postId ? 'PATCH' : 'POST';
    const url = postId ? `/api/posts/${encodeURIComponent(postId)}` : '/api/posts';
    try {
      await apiRequest(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: document.getElementById('post-title').value,
          content: document.getElementById('post-content').value,
          category: document.getElementById('post-category').value
        })
      });
      postDialog.close();
      await loadPosts();
    } catch (error) {
      showError(postError, error);
    }
  });
  
  logoutButton.addEventListener('click', async () => {
    try {
      await apiRequest('/api/logout', { method: 'POST' });
      setAuthenticatedUser(null);
      await loadPosts();
    } catch (error) {
      window.alert(error.message);
    }
  });
  
  async function initializeBoard() {
    try {
      const result = await apiRequest('/api/session');
      setAuthenticatedUser(result.user);
    } catch {
      setAuthenticatedUser(null);
    }
    try { await loadPosts(); } catch (error) { showBoardLoadError(error); }
  }
  
  initializeBoard();
})();

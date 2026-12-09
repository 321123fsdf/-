const errors = {
  unavailable: '이 서버에는 Roblox 로그인이 설정되어 있지 않습니다.',
  invalid: '로그인 요청이 만료되었거나 확인할 수 없습니다. 다시 시도해 주세요.',
  cancelled: 'Roblox 로그인이 취소되었습니다.',
  provider: 'Roblox 로그인을 완료하지 못했습니다. 다시 시도해 주세요.',
  denied: '이 Roblox 계정에는 관리자 콘솔 접근 권한이 없습니다.'
};
const form = document.querySelector('#admin-login-form');
const submit = document.querySelector('#login-submit');
const feedback = document.querySelector('#feedback');
function showError(message) {
  feedback.textContent = message;
  feedback.hidden = false;
}
fetch('/api/admin-login-options', { cache: 'no-store' })
  .then(async (response) => {
    if (!response.ok) throw new Error('로그인 설정을 불러오지 못했습니다.');
    const { mode } = await response.json();
    form.hidden = mode === 'roblox';
    document.querySelector('#roblox-login').hidden = mode !== 'roblox';
  }).catch((error) => showError(error.message));

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (submit.disabled) return;
  submit.disabled = true;
  feedback.hidden = true;
  try {
    const response = await fetch('/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: document.querySelector('#username').value.trim(),
        password: document.querySelector('#password').value
      })
    });
    const result = await response.json();
    document.querySelector('#password').value = '';
    if (!response.ok) throw new Error(result.error || '로그인하지 못했습니다.');
    if (!result.user?.isAdmin) throw new Error('이 계정은 관리자 목록(ADMIN_USERNAMES)에 등록되어 있지 않습니다.');
    window.location.replace('/admin');
  } catch (error) {
    showError(error.message);
  } finally {
    submit.disabled = false;
  }
});
const errorCode = new URLSearchParams(window.location.search).get('error');
if (Object.hasOwn(errors, errorCode)) {
  const notice = document.querySelector('#feedback');
  notice.textContent = errors[errorCode];
  notice.hidden = false;
}

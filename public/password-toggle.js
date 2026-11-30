const password = document.querySelector('#admin-password');
const toggle = document.querySelector('.password-toggle');

if (password && toggle) {
  const openEye = toggle.querySelector('.eye-open');
  const closedEye = toggle.querySelector('.eye-closed');

  toggle.addEventListener('click', () => {
    const show = password.type === 'password';
    password.type = show ? 'text' : 'password';
    toggle.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    toggle.setAttribute('aria-pressed', String(show));
    openEye.hidden = show;
    closedEye.hidden = !show;
    password.focus();
  });
}

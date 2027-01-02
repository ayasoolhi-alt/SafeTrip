document.addEventListener('DOMContentLoaded', async () => {
  const alertBox = document.getElementById('auth-alert');
  const loginForm = document.getElementById('login-form');
  const registerForm = document.getElementById('register-form');
  const activePage = loginForm && !registerForm
    ? 'login'
    : (registerForm && !loginForm ? 'register' : 'auth');

  const currentUser = await window.SafeTripNavbar.init({ activePage });
  if (currentUser) {
    window.location.href = '/index.html';
    return;
  }

  if (loginForm) {
    loginForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      window.SafeTripDom.showAlert(alertBox, '', '');
      try {
        await window.SafeTripApi.post('/api/auth/login', {
          email: document.getElementById('login-email').value,
          password: document.getElementById('login-password').value,
        });
        window.location.href = '/index.html';
      } catch (error) {
        window.SafeTripDom.showAlert(alertBox, 'danger', error.message);
      }
    });
  }

  if (registerForm) {
    const nextCta = document.getElementById('register-next-cta');
    registerForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      window.SafeTripDom.showAlert(alertBox, '', '');
      if (nextCta) {
        nextCta.classList.add('d-none');
      }
      try {
        await window.SafeTripApi.post('/api/auth/register', {
          name: document.getElementById('reg-name').value,
          email: document.getElementById('reg-email').value,
          password: document.getElementById('reg-password').value,
        });
        window.SafeTripDom.showAlert(
          alertBox,
          'success',
          'Compte créé avec succès. Vous pouvez maintenant vous connecter.'
        );
        registerForm.reset();
        if (nextCta) {
          nextCta.classList.remove('d-none');
        }
      } catch (error) {
        window.SafeTripDom.showAlert(alertBox, 'danger', error.message);
      }
    });
  }
});

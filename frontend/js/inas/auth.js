document.addEventListener('DOMContentLoaded', async () => {
  const alertBox = document.getElementById('auth-alert');
  const currentUser = await window.SafeTripNavbar.init({ activePage: 'auth' });
  if (currentUser) {
    window.location.href = '/dashboard.html';
    return;
  }

  document.getElementById('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    window.SafeTripDom.showAlert(alertBox, '', '');
    try {
      await window.SafeTripApi.post('/api/auth/login', {
        email: document.getElementById('login-email').value,
        password: document.getElementById('login-password').value,
      });
      window.location.href = '/dashboard.html';
    } catch (error) {
      window.SafeTripDom.showAlert(alertBox, 'danger', error.message);
    }
  });

  document.getElementById('register-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    window.SafeTripDom.showAlert(alertBox, '', '');
    try {
      await window.SafeTripApi.post('/api/auth/register', {
        name: document.getElementById('reg-name').value,
        email: document.getElementById('reg-email').value,
        password: document.getElementById('reg-password').value,
      });
      window.SafeTripDom.showAlert(alertBox, 'success', 'Compte créé avec succès. Vous pouvez maintenant vous connecter.');
      document.getElementById('register-form').reset();
    } catch (error) {
      window.SafeTripDom.showAlert(alertBox, 'danger', error.message);
    }
  });
});

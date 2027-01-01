document.addEventListener('DOMContentLoaded', async () => {
  const alertBox = document.getElementById('profile-alert');
  const user = await window.SafeTripNavbar.init({ requireAuth: true, activePage: 'profile' });
  if (!user) return;

  document.getElementById('prof-email').value = user.email;
  document.getElementById('prof-name').value = user.name;
  document.getElementById('prof-phone').value = user.phone || '';

  document.getElementById('profile-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    window.SafeTripDom.showAlert(alertBox, '', '');
    try {
      const res = await window.SafeTripApi.put('/api/users/me', {
        name: document.getElementById('prof-name').value,
        phone: document.getElementById('prof-phone').value,
      });
      document.getElementById('prof-name').value = res.data.name;
      document.getElementById('prof-phone').value = res.data.phone || '';
      window.SafeTripDom.showAlert(alertBox, 'success', 'Profil mis à jour.');
    } catch (error) {
      window.SafeTripDom.showAlert(alertBox, 'danger', error.message);
    }
  });
});

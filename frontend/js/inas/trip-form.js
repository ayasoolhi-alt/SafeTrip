document.addEventListener('DOMContentLoaded', async () => {
  const { getQueryParam, parseEurosOrUnitsToCents, showAlert } = window.SafeTripDom;
  const alertBox = document.getElementById('trip-form-alert');
  const user = await window.SafeTripNavbar.init({ requireAuth: true, activePage: 'trips' });
  if (!user) return;

  const tripId = getQueryParam('tripId');
  if (tripId) {
    document.getElementById('form-title').textContent = 'Modifier le voyage';
    try {
      const res = await window.SafeTripApi.get(`/api/trips/${encodeURIComponent(tripId)}`);
      const t = res.data;
      if (t.ownerId !== user.id) {
        showAlert(alertBox, 'danger', 'Seul le propriétaire du voyage peut modifier ses paramètres.');
        document.getElementById('trip-form').querySelectorAll('input, textarea, button').forEach((el) => {
          el.disabled = true;
        });
        return;
      }
      document.getElementById('trip-title').value = t.title;
      document.getElementById('trip-destination').value = t.destination;
      document.getElementById('trip-start').value = t.startDate;
      document.getElementById('trip-end').value = t.endDate;
      document.getElementById('trip-budget').value = (t.budgetCents / 100).toFixed(2);
      document.getElementById('trip-currency').value = t.currency;
      document.getElementById('trip-description').value = t.description || '';
    } catch (error) {
      showAlert(alertBox, 'danger', error.message);
    }
  }

  document.getElementById('trip-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    showAlert(alertBox, '', '');

    const budgetCents = parseEurosOrUnitsToCents(document.getElementById('trip-budget').value);
    if (budgetCents === null) {
      showAlert(alertBox, 'danger', 'Budget invalide (exemple : 1500.00).');
      return;
    }

    const payload = {
      title: document.getElementById('trip-title').value,
      destination: document.getElementById('trip-destination').value,
      startDate: document.getElementById('trip-start').value,
      endDate: document.getElementById('trip-end').value,
      budgetCents,
      currency: document.getElementById('trip-currency').value,
      description: document.getElementById('trip-description').value,
    };

    try {
      const res = tripId
        ? await window.SafeTripApi.put(`/api/trips/${encodeURIComponent(tripId)}`, payload)
        : await window.SafeTripApi.post('/api/trips', payload);
      window.location.href = `/trip.html?tripId=${encodeURIComponent(res.data.id)}`;
    } catch (error) {
      showAlert(alertBox, 'danger', error.message);
    }
  });
});

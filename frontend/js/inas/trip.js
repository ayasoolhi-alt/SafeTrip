document.addEventListener('DOMContentLoaded', async () => {
  const { escapeHtml, formatCents, getQueryParam, showAlert } = window.SafeTripDom;
  const alertBox = document.getElementById('trip-alert');
  const user = await window.SafeTripNavbar.init({ requireAuth: true, activePage: 'trips' });
  if (!user) return;

  const tripId = getQueryParam('tripId');
  if (!tripId) {
    showAlert(alertBox, 'danger', 'Paramètre tripId manquant.');
    return;
  }

  window.SafeTripNavbar.renderTripSubnav(tripId, 'trip');

  try {
    const res = await window.SafeTripApi.get(`/api/trips/${encodeURIComponent(tripId)}`);
    const trip = res.data;

    document.getElementById('trip-heading').textContent = trip.title;
    document.getElementById('trip-meta').textContent =
      `${trip.destination} · ${trip.startDate} → ${trip.endDate} · Budget : ${formatCents(trip.budgetCents, trip.currency)}`;
    document.getElementById('trip-desc').textContent = trip.description || 'Aucune description.';

    const isOwner = trip.ownerId === user.id;
    if (isOwner) {
      document.getElementById('trip-owner-actions').innerHTML = `
        <a class="btn btn-sm btn-outline-primary" href="/trip-form.html?tripId=${encodeURIComponent(tripId)}">Modifier</a>
        <button class="btn btn-sm btn-outline-danger" type="button" data-bs-toggle="modal" data-bs-target="#deleteTripModal">Supprimer</button>
      `;
    } else {
      const detailsForm = document.getElementById('details-form');
      detailsForm.querySelectorAll('input, textarea, button').forEach((el) => {
        el.disabled = true;
      });
    }

    if (trip.detailsUnavailable) {
      document.getElementById('details-status').innerHTML =
        '<div class="alert alert-warning">MongoDB indisponible : les détails complémentaires ne sont pas accessibles pour le moment.</div>';
    } else if (trip.details) {
      document.getElementById('details-tags').value = (trip.details.tags || []).join(', ');
      document.getElementById('details-transport').value = (trip.details.practicalInfo && trip.details.practicalInfo.transport) || '';
      document.getElementById('details-hebergement').value = (trip.details.practicalInfo && trip.details.practicalInfo.hebergement) || '';
      document.getElementById('details-checklist').value = (trip.details.checklist || [])
        .map((c) => `${c.done ? '[x]' : '[ ]'} ${c.label}`)
        .join('\n');
    }
  } catch (error) {
    showAlert(alertBox, 'danger', error.message);
  }

  document.getElementById('confirm-delete-trip').addEventListener('click', async () => {
    try {
      await window.SafeTripApi.del(`/api/trips/${encodeURIComponent(tripId)}`);
      window.location.href = '/trips.html';
    } catch (error) {
      showAlert(alertBox, 'danger', error.message);
    }
  });

  document.getElementById('details-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    showAlert(alertBox, '', '');

    const tags = document.getElementById('details-tags').value
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    const checklist = document.getElementById('details-checklist').value
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        if (line.startsWith('[x]') || line.startsWith('[X]')) {
          return { label: line.slice(3).trim(), done: true };
        }
        if (line.startsWith('[ ]')) {
          return { label: line.slice(3).trim(), done: false };
        }
        return { label: line, done: false };
      });

    try {
      await window.SafeTripApi.put(`/api/trips/${encodeURIComponent(tripId)}/details`, {
        tags,
        practicalInfo: {
          transport: document.getElementById('details-transport').value,
          hebergement: document.getElementById('details-hebergement').value,
        },
        checklist,
      });
      showAlert(alertBox, 'success', 'Détails complémentaires enregistrés.');
    } catch (error) {
      showAlert(alertBox, 'danger', error.message);
    }
  });
});

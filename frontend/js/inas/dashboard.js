document.addEventListener('DOMContentLoaded', async () => {
  const { escapeHtml, formatCents, showAlert } = window.SafeTripDom;
  const alertBox = document.getElementById('dash-alert');
  const user = await window.SafeTripNavbar.init({ requireAuth: true, activePage: 'dashboard' });
  if (!user) return;

  function renderTripList(container, trips, emptyLabel) {
    if (!trips || trips.length === 0) {
      container.innerHTML = `<p class="text-muted mb-0">${escapeHtml(emptyLabel)}</p>`;
      return;
    }

    container.innerHTML = trips.map((t) => `
      <div class="border rounded p-3 bg-light">
        <div class="d-flex justify-content-between align-items-start gap-2">
          <div>
            <h3 class="h6 mb-1">${escapeHtml(t.title)}</h3>
            <p class="small text-muted mb-1">${escapeHtml(t.destination)} · ${escapeHtml(t.startDate)} → ${escapeHtml(t.endDate)}</p>
            <p class="small mb-0">Budget : ${formatCents(t.budgetCents, t.currency)}</p>
          </div>
          <span class="badge ${t.role === 'OWNER' ? 'badge-role-owner' : 'badge-role-member'}">${escapeHtml(t.role || 'MEMBER')}</span>
        </div>
        <div class="mt-2">
          <a class="btn btn-sm btn-outline-primary" href="/trip.html?tripId=${encodeURIComponent(t.id)}">Ouvrir</a>
        </div>
      </div>
    `).join('');
  }

  async function loadTrips() {
    try {
      const [upcomingRes, pastRes] = await Promise.all([
        window.SafeTripApi.get('/api/trips?period=upcoming&limit=10'),
        window.SafeTripApi.get('/api/trips?period=past&limit=10'),
      ]);
      renderTripList(document.getElementById('upcoming-trips'), upcomingRes.data, 'Aucun voyage à venir.');
      renderTripList(document.getElementById('past-trips'), pastRes.data, 'Aucun voyage passé.');
    } catch (error) {
      showAlert(alertBox, 'danger', error.message);
    }
  }

  const previewBox = document.getElementById('dash-inv-preview');
  document.getElementById('dash-verify-btn').addEventListener('click', async () => {
    showAlert(alertBox, '', '');
    previewBox.innerHTML = '';
    const code = document.getElementById('dash-inv-code').value.trim();
    if (!code) {
      showAlert(alertBox, 'warning', 'Veuillez saisir un code d’invitation.');
      return;
    }

    try {
      const res = await window.SafeTripApi.post('/api/invitations/verify', { code });
      const inv = res.data;
      previewBox.innerHTML = `
        <div class="alert alert-info mb-0">
          <div class="fw-semibold">${escapeHtml(inv.tripTitle)} (${escapeHtml(inv.destination)})</div>
          <div class="small mb-2">Dates : ${escapeHtml(inv.startDate)} → ${escapeHtml(inv.endDate)}</div>
          <div class="d-flex gap-2">
            <button id="dash-accept-btn" type="button" class="btn btn-sm btn-success">Accepter</button>
            <button id="dash-refuse-btn" type="button" class="btn btn-sm btn-outline-danger">Refuser</button>
          </div>
        </div>
      `;

      document.getElementById('dash-accept-btn').addEventListener('click', async () => {
        try {
          await window.SafeTripApi.post('/api/invitations/accept', { code });
          previewBox.innerHTML = '';
          document.getElementById('dash-inv-code').value = '';
          showAlert(alertBox, 'success', 'Invitation acceptée ! Vous êtes maintenant participant du voyage.');
          await loadTrips();
        } catch (err) {
          showAlert(alertBox, 'danger', err.message);
        }
      });

      document.getElementById('dash-refuse-btn').addEventListener('click', async () => {
        try {
          await window.SafeTripApi.post('/api/invitations/refuse', { code });
          previewBox.innerHTML = '';
          document.getElementById('dash-inv-code').value = '';
          showAlert(alertBox, 'info', 'Invitation refusée.');
        } catch (err) {
          showAlert(alertBox, 'danger', err.message);
        }
      });
    } catch (error) {
      showAlert(alertBox, 'danger', error.message);
    }
  });

  await loadTrips();
});

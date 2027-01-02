document.addEventListener('DOMContentLoaded', async () => {
  const { escapeHtml, formatCents, showAlert } = window.SafeTripDom;
  const alertBox = document.getElementById('home-alert');
  const guestView = document.getElementById('home-guest-view');
  const authView = document.getElementById('home-auth-view');

  const user = await window.SafeTripNavbar.init({ activePage: 'home' });

  if (!user) {
    guestView.classList.remove('d-none');
    return;
  }

  authView.classList.remove('d-none');
  document.getElementById('home-greeting').textContent = `Bonjour, ${user.name}`;

  const upcomingBox = document.getElementById('home-upcoming-trips');
  const pastBox = document.getElementById('home-past-trips');
  const statsSummary = document.getElementById('home-stats-summary');
  const previewBox = document.getElementById('home-inv-preview');
  const codeInput = document.getElementById('home-inv-code');

  function renderUpcomingTrips(trips) {
    if (!trips || trips.length === 0) {
      upcomingBox.innerHTML = `
        <div class="col-12">
          <div class="card">
            <div class="card-body p-4 d-flex flex-wrap justify-content-between align-items-center gap-3">
              <div>
                <div class="fw-semibold mb-1">Aucun voyage à venir pour le moment</div>
                <div class="text-muted small">Créez votre prochain voyage ou rejoignez un groupe via un code d’invitation.</div>
              </div>
              <a href="/trip-form.html" class="btn btn-sm btn-primary">+ Créer un voyage</a>
            </div>
          </div>
        </div>
      `;
      return;
    }

    upcomingBox.innerHTML = trips.map((t) => {
      const safeId = encodeURIComponent(t.id);
      return `
        <div class="col-md-6 col-lg-4">
          <div class="card h-100 trip-card-surface">
            <div class="card-body p-4 d-flex flex-column">
              <div class="d-flex justify-content-between align-items-start gap-2 mb-2">
                <h3 class="h5 card-title mb-0">${escapeHtml(t.title)}</h3>
                <span class="badge ${t.role === 'OWNER' ? 'badge-role-owner' : 'badge-role-member'}">${escapeHtml(t.role || 'MEMBER')}</span>
              </div>
              <div class="text-muted small mb-1">${escapeHtml(t.destination)}</div>
              <div class="text-muted small mb-3">${escapeHtml(t.startDate)} → ${escapeHtml(t.endDate)}</div>
              <div class="mt-auto pt-3 border-top">
                <div class="d-flex justify-content-between align-items-center mb-3">
                  <span class="small text-muted">Budget</span>
                  <span class="fw-semibold small">${formatCents(t.budgetCents, t.currency)}</span>
                </div>
                <div class="d-flex flex-wrap gap-2">
                  <a class="btn btn-sm btn-primary flex-grow-1" href="/trip.html?tripId=${safeId}">Ouvrir</a>
                  <a class="btn btn-sm btn-outline-secondary" href="/itinerary.html?tripId=${safeId}">Itinéraire</a>
                  <a class="btn btn-sm btn-outline-secondary" href="/expenses.html?tripId=${safeId}">Dépenses</a>
                </div>
              </div>
            </div>
          </div>
        </div>
      `;
    }).join('');
  }

  function renderPastTrips(trips) {
    if (!trips || trips.length === 0) {
      pastBox.innerHTML = '<p class="text-muted small mb-0">Aucun voyage passé enregistré.</p>';
      return;
    }

    pastBox.innerHTML = trips.map((t) => {
      const safeId = encodeURIComponent(t.id);
      return `
        <div class="border rounded p-3 bg-light d-flex flex-wrap justify-content-between align-items-center gap-2">
          <div>
            <div class="fw-semibold small">${escapeHtml(t.title)} <span class="badge ${t.role === 'OWNER' ? 'badge-role-owner' : 'badge-role-member'} ms-1">${escapeHtml(t.role || 'MEMBER')}</span></div>
            <div class="text-muted small">${escapeHtml(t.destination)} · ${escapeHtml(t.startDate)} → ${escapeHtml(t.endDate)}</div>
          </div>
          <div class="d-flex gap-2">
            <a class="btn btn-sm btn-outline-primary" href="/trip.html?tripId=${safeId}">Ouvrir</a>
            <a class="btn btn-sm btn-outline-secondary" href="/payments.html?tripId=${safeId}">Paiements</a>
          </div>
        </div>
      `;
    }).join('');
  }

  async function loadHomeTrips() {
    try {
      const [upcomingRes, pastRes] = await Promise.all([
        window.SafeTripApi.get('/api/trips?period=upcoming&limit=6'),
        window.SafeTripApi.get('/api/trips?period=past&limit=5'),
      ]);

      const upcomingTotal = upcomingRes.total || 0;
      const pastTotal = pastRes.total || 0;
      statsSummary.textContent = `${upcomingTotal} voyage${upcomingTotal > 1 ? 's' : ''} à venir · ${pastTotal} voyage${pastTotal > 1 ? 's' : ''} passé${pastTotal > 1 ? 's' : ''}`;

      renderUpcomingTrips(upcomingRes.data);
      renderPastTrips(pastRes.data);
    } catch (error) {
      showAlert(alertBox, 'danger', error.message);
    }
  }

  document.getElementById('home-verify-btn').addEventListener('click', async () => {
    showAlert(alertBox, '', '');
    previewBox.innerHTML = '';
    const code = codeInput.value.trim();
    if (!code) {
      showAlert(alertBox, 'warning', 'Veuillez saisir un code d’invitation.');
      return;
    }

    try {
      const res = await window.SafeTripApi.post('/api/invitations/verify', { code });
      const inv = res.data;
      previewBox.innerHTML = `
        <div class="border rounded p-3 bg-light">
          <div class="fw-semibold small">${escapeHtml(inv.tripTitle)} (${escapeHtml(inv.destination)})</div>
          <div class="text-muted small mb-3">${escapeHtml(inv.startDate)} → ${escapeHtml(inv.endDate)}</div>
          <div class="d-flex gap-2">
            <button id="home-accept-btn" type="button" class="btn btn-sm btn-success">Accepter</button>
            <button id="home-refuse-btn" type="button" class="btn btn-sm btn-outline-danger">Refuser</button>
          </div>
        </div>
      `;

      document.getElementById('home-accept-btn').addEventListener('click', async () => {
        try {
          await window.SafeTripApi.post('/api/invitations/accept', { code });
          previewBox.innerHTML = '';
          codeInput.value = '';
          showAlert(alertBox, 'success', 'Invitation acceptée ! Le voyage apparaît désormais sur votre accueil.');
          await loadHomeTrips();
        } catch (err) {
          showAlert(alertBox, 'danger', err.message);
        }
      });

      document.getElementById('home-refuse-btn').addEventListener('click', async () => {
        try {
          await window.SafeTripApi.post('/api/invitations/refuse', { code });
          previewBox.innerHTML = '';
          codeInput.value = '';
          showAlert(alertBox, 'info', 'Invitation refusée.');
        } catch (err) {
          showAlert(alertBox, 'danger', err.message);
        }
      });
    } catch (error) {
      showAlert(alertBox, 'danger', error.message);
    }
  });

  await loadHomeTrips();
});

document.addEventListener('DOMContentLoaded', async () => {
  const { escapeHtml, formatCents, showAlert } = window.SafeTripDom;
  const alertBox = document.getElementById('trips-alert');
  const grid = document.getElementById('trips-grid');
  const pagination = document.getElementById('trips-pagination');
  const periodSelect = document.getElementById('trips-period');

  const user = await window.SafeTripNavbar.init({ requireAuth: true, activePage: 'trips' });
  if (!user) return;

  let currentPage = 1;
  const limit = 12;

  async function loadTrips() {
    showAlert(alertBox, '', '');
    try {
      const res = await window.SafeTripApi.get(
        `/api/trips?period=${encodeURIComponent(periodSelect.value)}&page=${currentPage}&limit=${limit}`
      );
      if (!res.data || res.data.length === 0) {
        grid.innerHTML = '<div class="col-12"><p class="text-muted">Aucun voyage trouvé.</p></div>';
      } else {
        grid.innerHTML = res.data.map((t) => `
          <div class="col-md-6 col-lg-4">
            <div class="card h-100">
              <div class="card-body d-flex flex-column">
                <div class="d-flex justify-content-between align-items-start mb-2">
                  <h2 class="h5 card-title mb-0">${escapeHtml(t.title)}</h2>
                  <span class="badge ${t.role === 'OWNER' ? 'badge-role-owner' : 'badge-role-member'}">${escapeHtml(t.role || 'MEMBER')}</span>
                </div>
                <p class="text-muted small mb-1">${escapeHtml(t.destination)}</p>
                <p class="text-muted small mb-2">${escapeHtml(t.startDate)} → ${escapeHtml(t.endDate)}</p>
                <p class="small flex-grow-1">${escapeHtml(t.description || '')}</p>
                <div class="d-flex justify-content-between align-items-center pt-2 border-top">
                  <span class="fw-semibold small">${formatCents(t.budgetCents, t.currency)}</span>
                  <a class="btn btn-sm btn-outline-primary" href="/trip.html?tripId=${encodeURIComponent(t.id)}">Détails</a>
                </div>
              </div>
            </div>
          </div>
        `).join('');
      }

      const totalPages = Math.max(1, Math.ceil((res.total || 0) / limit));
      pagination.innerHTML = `
        <button id="prev-page-btn" type="button" class="btn btn-sm btn-outline-secondary" ${currentPage <= 1 ? 'disabled' : ''}>Précédent</button>
        <span class="small text-muted">Page ${currentPage} / ${totalPages} (${res.total} voyage(s))</span>
        <button id="next-page-btn" type="button" class="btn btn-sm btn-outline-secondary" ${currentPage >= totalPages ? 'disabled' : ''}>Suivant</button>
      `;
      document.getElementById('prev-page-btn').addEventListener('click', () => {
        if (currentPage > 1) { currentPage -= 1; loadTrips(); }
      });
      document.getElementById('next-page-btn').addEventListener('click', () => {
        if (currentPage < totalPages) { currentPage += 1; loadTrips(); }
      });
    } catch (error) {
      showAlert(alertBox, 'danger', error.message);
    }
  }

  periodSelect.addEventListener('change', () => {
    currentPage = 1;
    loadTrips();
  });

  await loadTrips();
});

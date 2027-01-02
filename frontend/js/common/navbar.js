window.SafeTripNavbar = (() => {
  const { escapeHtml } = window.SafeTripDom;

  async function init({ requireAuth = false, activePage = '' } = {}) {
    const navMount = document.getElementById('app-navbar');
    let currentUser = null;

    try {
      const res = await window.SafeTripApi.get('/api/users/me');
      currentUser = res.data;
    } catch (error) {
      if (requireAuth && error.status === 401) {
        window.location.href = '/login.html';
        return null;
      }
    }

    if (navMount) {
      const authLinks = currentUser
        ? `
          <li class="nav-item"><a class="nav-link ${activePage === 'trips' ? 'active' : ''}" href="/trips.html">Mes voyages</a></li>
          <li class="nav-item"><a class="nav-link ${activePage === 'profile' ? 'active' : ''}" href="/profile.html">Profil (${escapeHtml(currentUser.name)})</a></li>
          <li class="nav-item"><button id="nav-logout-btn" type="button" class="btn btn-outline-danger btn-sm ms-lg-2 mt-2 mt-lg-0">Déconnexion</button></li>
        `
        : `
          <li class="nav-item"><a class="nav-link ${activePage === 'login' || activePage === 'auth' ? 'active' : ''}" href="/login.html">Connexion</a></li>
          <li class="nav-item"><a class="nav-link ${activePage === 'register' ? 'active' : ''}" href="/register.html">Inscription</a></li>
        `;

      navMount.innerHTML = `
        <nav class="navbar navbar-expand-lg navbar-light bg-white border-bottom shadow-sm">
          <div class="container">
            <a class="navbar-brand" href="/index.html">✦ SafeTrip</a>
            <button class="navbar-toggler" type="button" data-bs-toggle="collapse" data-bs-target="#safeTripNav" aria-controls="safeTripNav" aria-expanded="false" aria-label="Menu">
              <span class="navbar-toggler-icon"></span>
            </button>
            <div class="collapse navbar-collapse" id="safeTripNav">
              <ul class="navbar-nav ms-auto align-items-lg-center">
                <li class="nav-item"><a class="nav-link ${activePage === 'home' ? 'active' : ''}" href="/index.html">Accueil</a></li>
                ${authLinks}
              </ul>
            </div>
          </div>
        </nav>
      `;

      const logoutBtn = document.getElementById('nav-logout-btn');
      if (logoutBtn) {
        logoutBtn.addEventListener('click', async () => {
          try {
            await window.SafeTripApi.post('/api/auth/logout');
          } catch {
            // ignore error and redirect
          }
          window.location.href = '/login.html';
        });
      }
    }

    return currentUser;
  }

  function renderTripSubnav(tripId, activeTab) {
    const mount = document.getElementById('trip-subnav');
    if (!mount || !tripId) return;
    const safeId = encodeURIComponent(tripId);
    const tabs = [
      ['trip', `/trip.html?tripId=${safeId}`, 'Détails'],
      ['members', `/members.html?tripId=${safeId}`, 'Participants'],
      ['itinerary', `/itinerary.html?tripId=${safeId}`, 'Itinéraire'],
      ['expenses', `/expenses.html?tripId=${safeId}`, 'Dépenses'],
      ['payments', `/payments.html?tripId=${safeId}`, 'Paiements'],
    ];

    mount.innerHTML = `
      <ul class="nav nav-pills trip-subnav flex-wrap gap-2 mb-4">
        ${tabs.map(([key, href, label]) => `
          <li class="nav-item">
            <a class="nav-link ${activeTab === key ? 'active' : 'bg-white border'}" href="${href}">${escapeHtml(label)}</a>
          </li>
        `).join('')}
      </ul>
    `;
  }

  return { init, renderTripSubnav };
})();

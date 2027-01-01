document.addEventListener('DOMContentLoaded', async () => {
  const { escapeHtml, getQueryParam, showAlert } = window.SafeTripDom;
  const alertBox = document.getElementById('itin-alert');
  const listEl = document.getElementById('itin-list');
  const user = await window.SafeTripNavbar.init({ requireAuth: true, activePage: 'trips' });
  if (!user) return;

  const tripId = getQueryParam('tripId');
  if (!tripId) {
    showAlert(alertBox, 'danger', 'Paramètre tripId manquant.');
    return;
  }

  window.SafeTripNavbar.renderTripSubnav(tripId, 'itinerary');

  async function loadItineraries() {
    try {
      const res = await window.SafeTripApi.get(`/api/trips/${encodeURIComponent(tripId)}/itineraries`);
      const items = res.data || [];
      if (items.length === 0) {
        listEl.innerHTML = '<p class="text-muted">Aucun itinéraire créé pour ce voyage.</p>';
        return;
      }

      listEl.innerHTML = items.map((it) => `
        <div class="card" data-it-id="${escapeHtml(it.id)}" data-version="${escapeHtml(it.version)}">
          <div class="card-body">
            <div class="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
              <div class="d-flex align-items-center gap-2">
                <h2 class="h5 mb-0">${escapeHtml(it.title)}</h2>
                <span class="badge bg-light text-dark border">v${escapeHtml(it.version)}</span>
              </div>
              <div class="d-flex gap-2">
                <button class="btn btn-sm btn-outline-secondary rename-itin-btn" data-it-id="${escapeHtml(it.id)}" data-version="${escapeHtml(it.version)}" data-title="${escapeHtml(it.title)}" type="button">Renommer</button>
                <button class="btn btn-sm btn-outline-danger del-itin-btn" data-it-id="${escapeHtml(it.id)}" data-version="${escapeHtml(it.version)}" type="button">Supprimer</button>
              </div>
            </div>

            <form class="row g-2 mb-3 add-step-form" data-it-id="${escapeHtml(it.id)}" data-version="${escapeHtml(it.version)}">
              <div class="col-md-3"><input class="form-control form-control-sm step-date" type="date" required></div>
              <div class="col-md-4"><input class="form-control form-control-sm step-title" type="text" placeholder="Titre de l'étape" required></div>
              <div class="col-md-3"><input class="form-control form-control-sm step-place" type="text" placeholder="Lieu"></div>
              <div class="col-md-2"><button class="btn btn-sm btn-outline-primary w-100" type="submit">+ Étape</button></div>
            </form>

            <div class="vstack gap-3 mb-3">
              ${(it.steps || []).map((step) => `
                <div class="border rounded p-3 bg-light">
                  <div class="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-2">
                    <div>
                      <strong>${escapeHtml(step.date)}</strong> — ${escapeHtml(step.title)}
                      ${step.place ? `<span class="text-muted small">(${escapeHtml(step.place)})</span>` : ''}
                    </div>
                    <div class="d-flex gap-2">
                      <button class="btn btn-sm btn-outline-secondary edit-step-btn" data-it-id="${escapeHtml(it.id)}" data-step-id="${escapeHtml(step.stepId)}" data-version="${escapeHtml(it.version)}" data-date="${escapeHtml(step.date)}" data-title="${escapeHtml(step.title)}" data-place="${escapeHtml(step.place || '')}" type="button">Modifier</button>
                      <button class="btn btn-sm btn-outline-danger del-step-btn" data-it-id="${escapeHtml(it.id)}" data-step-id="${escapeHtml(step.stepId)}" data-version="${escapeHtml(it.version)}" type="button">Supprimer étape</button>
                    </div>
                  </div>

                  <ul class="list-group mb-2">
                    ${(step.activities || []).map((act) => `
                      <li class="list-group-item d-flex flex-wrap justify-content-between align-items-center gap-2 py-1">
                        <span class="small"><strong>${escapeHtml(act.start)}–${escapeHtml(act.end)}</strong> ${escapeHtml(act.title)} ${act.description ? `· ${escapeHtml(act.description)}` : ''}</span>
                        <span class="d-flex gap-2">
                          <button class="btn btn-sm btn-link text-secondary p-0 edit-act-btn" data-it-id="${escapeHtml(it.id)}" data-step-id="${escapeHtml(step.stepId)}" data-act-id="${escapeHtml(act.activityId)}" data-version="${escapeHtml(it.version)}" data-start="${escapeHtml(act.start)}" data-end="${escapeHtml(act.end)}" data-title="${escapeHtml(act.title)}" data-desc="${escapeHtml(act.description || '')}" type="button">Modifier</button>
                          <button class="btn btn-sm btn-link text-danger p-0 del-act-btn" data-it-id="${escapeHtml(it.id)}" data-step-id="${escapeHtml(step.stepId)}" data-act-id="${escapeHtml(act.activityId)}" data-version="${escapeHtml(it.version)}" type="button">Retirer</button>
                        </span>
                      </li>
                    `).join('')}
                  </ul>

                  <form class="row g-2 add-act-form" data-it-id="${escapeHtml(it.id)}" data-step-id="${escapeHtml(step.stepId)}" data-version="${escapeHtml(it.version)}">
                    <div class="col-6 col-md-2"><input class="form-control form-control-sm act-start" type="time" required></div>
                    <div class="col-6 col-md-2"><input class="form-control form-control-sm act-end" type="time" required></div>
                    <div class="col-md-3"><input class="form-control form-control-sm act-title" type="text" placeholder="Activité" required></div>
                    <div class="col-md-3"><input class="form-control form-control-sm act-desc" type="text" placeholder="Description"></div>
                    <div class="col-md-2"><button class="btn btn-sm btn-outline-secondary w-100" type="submit">+ Activité</button></div>
                  </form>
                </div>
              `).join('')}
            </div>

            <div>
              <h3 class="h6">Notes partagées</h3>
              <ul class="list-group mb-2">
                ${(it.notes || []).map((n) => `
                  <li class="list-group-item d-flex flex-wrap justify-content-between align-items-center gap-2 py-1">
                    <span class="small">${escapeHtml(n.text)}</span>
                    <span class="d-flex gap-2">
                      <button class="btn btn-sm btn-link text-secondary p-0 edit-note-btn" data-it-id="${escapeHtml(it.id)}" data-note-id="${escapeHtml(n.noteId)}" data-version="${escapeHtml(it.version)}" data-text="${escapeHtml(n.text)}" type="button">Modifier</button>
                      <button class="btn btn-sm btn-link text-danger p-0 del-note-btn" data-it-id="${escapeHtml(it.id)}" data-note-id="${escapeHtml(n.noteId)}" data-version="${escapeHtml(it.version)}" type="button">Supprimer</button>
                    </span>
                  </li>
                `).join('')}
              </ul>
              <form class="row g-2 add-note-form" data-it-id="${escapeHtml(it.id)}" data-version="${escapeHtml(it.version)}">
                <div class="col"><input class="form-control form-control-sm note-text" type="text" placeholder="Ajouter une note..." required></div>
                <div class="col-auto"><button class="btn btn-sm btn-outline-primary" type="submit">Ajouter note</button></div>
              </form>
            </div>
          </div>
        </div>
      `).join('');

      bindDynamicEvents();
    } catch (error) {
      showAlert(alertBox, 'danger', error.message);
    }
  }

  function bindDynamicEvents() {
    listEl.querySelectorAll('.rename-itin-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const nextTitle = window.prompt('Nouveau titre de l’itinéraire :', btn.dataset.title);
        if (!nextTitle || nextTitle.trim() === '') return;
        showAlert(alertBox, '', '');
        try {
          await window.SafeTripApi.put(
            `/api/trips/${encodeURIComponent(tripId)}/itineraries/${encodeURIComponent(btn.dataset.itId)}`,
            { title: nextTitle.trim(), version: Number(btn.dataset.version) }
          );
          await loadItineraries();
        } catch (error) {
          showAlert(alertBox, 'danger', error.message);
        }
      });
    });

    listEl.querySelectorAll('.del-itin-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        showAlert(alertBox, '', '');
        try {
          await window.SafeTripApi.del(
            `/api/trips/${encodeURIComponent(tripId)}/itineraries/${encodeURIComponent(btn.dataset.itId)}`,
            { version: Number(btn.dataset.version) }
          );
          await loadItineraries();
        } catch (error) {
          showAlert(alertBox, 'danger', error.message);
        }
      });
    });

    listEl.querySelectorAll('.add-step-form').forEach((form) => {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        showAlert(alertBox, '', '');
        try {
          await window.SafeTripApi.post(
            `/api/trips/${encodeURIComponent(tripId)}/itineraries/${encodeURIComponent(form.dataset.itId)}/steps`,
            {
              date: form.querySelector('.step-date').value,
              title: form.querySelector('.step-title').value,
              place: form.querySelector('.step-place').value,
              version: Number(form.dataset.version),
            }
          );
          await loadItineraries();
        } catch (error) {
          showAlert(alertBox, 'danger', error.message);
        }
      });
    });

    listEl.querySelectorAll('.edit-step-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const nextDate = window.prompt('Date de l’étape (AAAA-MM-JJ) :', btn.dataset.date);
        if (!nextDate) return;
        const nextTitle = window.prompt('Titre de l’étape :', btn.dataset.title);
        if (!nextTitle) return;
        const nextPlace = window.prompt('Lieu :', btn.dataset.place || '');
        if (nextPlace === null) return;
        showAlert(alertBox, '', '');
        try {
          await window.SafeTripApi.put(
            `/api/trips/${encodeURIComponent(tripId)}/itineraries/${encodeURIComponent(btn.dataset.itId)}/steps/${encodeURIComponent(btn.dataset.stepId)}`,
            {
              date: nextDate.trim(),
              title: nextTitle.trim(),
              place: nextPlace.trim(),
              version: Number(btn.dataset.version),
            }
          );
          await loadItineraries();
        } catch (error) {
          showAlert(alertBox, 'danger', error.message);
        }
      });
    });

    listEl.querySelectorAll('.del-step-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        showAlert(alertBox, '', '');
        try {
          await window.SafeTripApi.del(
            `/api/trips/${encodeURIComponent(tripId)}/itineraries/${encodeURIComponent(btn.dataset.itId)}/steps/${encodeURIComponent(btn.dataset.stepId)}`,
            { version: Number(btn.dataset.version) }
          );
          await loadItineraries();
        } catch (error) {
          showAlert(alertBox, 'danger', error.message);
        }
      });
    });

    listEl.querySelectorAll('.add-act-form').forEach((form) => {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        showAlert(alertBox, '', '');
        try {
          await window.SafeTripApi.post(
            `/api/trips/${encodeURIComponent(tripId)}/itineraries/${encodeURIComponent(form.dataset.itId)}/steps/${encodeURIComponent(form.dataset.stepId)}/activities`,
            {
              start: form.querySelector('.act-start').value,
              end: form.querySelector('.act-end').value,
              title: form.querySelector('.act-title').value,
              description: form.querySelector('.act-desc').value,
              version: Number(form.dataset.version),
            }
          );
          await loadItineraries();
        } catch (error) {
          showAlert(alertBox, 'danger', error.message);
        }
      });
    });

    listEl.querySelectorAll('.edit-act-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const nextStart = window.prompt('Heure de début (HH:MM) :', btn.dataset.start);
        if (!nextStart) return;
        const nextEnd = window.prompt('Heure de fin (HH:MM) :', btn.dataset.end);
        if (!nextEnd) return;
        const nextTitle = window.prompt('Titre de l’activité :', btn.dataset.title);
        if (!nextTitle) return;
        const nextDesc = window.prompt('Description :', btn.dataset.desc || '');
        if (nextDesc === null) return;
        showAlert(alertBox, '', '');
        try {
          await window.SafeTripApi.put(
            `/api/trips/${encodeURIComponent(tripId)}/itineraries/${encodeURIComponent(btn.dataset.itId)}/steps/${encodeURIComponent(btn.dataset.stepId)}/activities/${encodeURIComponent(btn.dataset.actId)}`,
            {
              start: nextStart.trim(),
              end: nextEnd.trim(),
              title: nextTitle.trim(),
              description: nextDesc.trim(),
              version: Number(btn.dataset.version),
            }
          );
          await loadItineraries();
        } catch (error) {
          showAlert(alertBox, 'danger', error.message);
        }
      });
    });

    listEl.querySelectorAll('.del-act-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        showAlert(alertBox, '', '');
        try {
          await window.SafeTripApi.del(
            `/api/trips/${encodeURIComponent(tripId)}/itineraries/${encodeURIComponent(btn.dataset.itId)}/steps/${encodeURIComponent(btn.dataset.stepId)}/activities/${encodeURIComponent(btn.dataset.actId)}`,
            { version: Number(btn.dataset.version) }
          );
          await loadItineraries();
        } catch (error) {
          showAlert(alertBox, 'danger', error.message);
        }
      });
    });

    listEl.querySelectorAll('.add-note-form').forEach((form) => {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        showAlert(alertBox, '', '');
        try {
          await window.SafeTripApi.post(
            `/api/trips/${encodeURIComponent(tripId)}/itineraries/${encodeURIComponent(form.dataset.itId)}/notes`,
            {
              text: form.querySelector('.note-text').value,
              version: Number(form.dataset.version),
            }
          );
          await loadItineraries();
        } catch (error) {
          showAlert(alertBox, 'danger', error.message);
        }
      });
    });

    listEl.querySelectorAll('.edit-note-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const nextText = window.prompt('Modifier la note :', btn.dataset.text);
        if (!nextText || nextText.trim() === '') return;
        showAlert(alertBox, '', '');
        try {
          await window.SafeTripApi.put(
            `/api/trips/${encodeURIComponent(tripId)}/itineraries/${encodeURIComponent(btn.dataset.itId)}/notes/${encodeURIComponent(btn.dataset.noteId)}`,
            {
              text: nextText.trim(),
              version: Number(btn.dataset.version),
            }
          );
          await loadItineraries();
        } catch (error) {
          showAlert(alertBox, 'danger', error.message);
        }
      });
    });

    listEl.querySelectorAll('.del-note-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        showAlert(alertBox, '', '');
        try {
          await window.SafeTripApi.del(
            `/api/trips/${encodeURIComponent(tripId)}/itineraries/${encodeURIComponent(btn.dataset.itId)}/notes/${encodeURIComponent(btn.dataset.noteId)}`,
            { version: Number(btn.dataset.version) }
          );
          await loadItineraries();
        } catch (error) {
          showAlert(alertBox, 'danger', error.message);
        }
      });
    });
  }

  document.getElementById('create-itin-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    showAlert(alertBox, '', '');
    try {
      await window.SafeTripApi.post(`/api/trips/${encodeURIComponent(tripId)}/itineraries`, {
        title: document.getElementById('itin-title').value,
      });
      document.getElementById('create-itin-form').reset();
      await loadItineraries();
    } catch (error) {
      showAlert(alertBox, 'danger', error.message);
    }
  });

  await loadItineraries();
});

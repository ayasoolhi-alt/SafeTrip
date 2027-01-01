document.addEventListener('DOMContentLoaded', async () => {
  const { escapeHtml, getQueryParam, showAlert } = window.SafeTripDom;
  const alertBox = document.getElementById('members-alert');
  const user = await window.SafeTripNavbar.init({ requireAuth: true, activePage: 'trips' });
  if (!user) return;

  const tripId = getQueryParam('tripId');
  const membersCard = document.getElementById('trip-members-card');
  const invitationsCol = document.getElementById('trip-invitations-col');
  const inviteForm = document.getElementById('invite-form');
  const inviteOwnerNote = document.getElementById('invite-owner-note');
  let isOwner = false;

  if (tripId) {
    window.SafeTripNavbar.renderTripSubnav(tripId, 'members');
  } else {
    if (membersCard) membersCard.classList.add('d-none');
    if (invitationsCol) invitationsCol.classList.add('d-none');
    showAlert(alertBox, 'info', 'Aucun voyage sélectionné : gestion de vos contacts uniquement.');
  }

  function applyOwnerInviteUi(ownerFlag) {
    if (!inviteForm) return;
    inviteForm.querySelectorAll('input, button').forEach((el) => {
      el.disabled = !ownerFlag;
    });
    if (inviteOwnerNote) {
      inviteOwnerNote.classList.toggle('d-none', ownerFlag);
    }
  }

  async function loadMembers() {
    if (!tripId) return;
    const res = await window.SafeTripApi.get(`/api/trips/${encodeURIComponent(tripId)}/members`);
    isOwner = res.data.some((m) => m.userId === user.id && m.role === 'OWNER');
    applyOwnerInviteUi(isOwner);

    const tbody = document.getElementById('members-tbody');
    tbody.innerHTML = res.data.map((m) => `
      <tr>
        <td>
          <div class="fw-semibold">${escapeHtml(m.name)}</div>
          <div class="small text-muted">${escapeHtml(m.email || '')}</div>
        </td>
        <td><span class="badge ${m.role === 'OWNER' ? 'badge-role-owner' : 'badge-role-member'}">${escapeHtml(m.role)}</span></td>
        <td><span class="badge bg-success">${escapeHtml(m.status)}</span></td>
        <td>
          ${isOwner && m.role !== 'OWNER'
            ? `<button class="btn btn-sm btn-outline-danger remove-member-btn" data-user-id="${escapeHtml(m.userId)}" type="button">Retirer</button>`
            : '<span class="text-muted small">—</span>'}
        </td>
      </tr>
    `).join('');

    tbody.querySelectorAll('.remove-member-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        showAlert(alertBox, '', '');
        try {
          await window.SafeTripApi.del(
            `/api/trips/${encodeURIComponent(tripId)}/members/${encodeURIComponent(btn.dataset.userId)}`
          );
          showAlert(alertBox, 'success', 'Participant retiré (statut LEFT).');
          await loadMembers();
        } catch (error) {
          showAlert(alertBox, 'danger', error.message);
        }
      });
    });
  }

  async function loadContacts() {
    const res = await window.SafeTripApi.get('/api/contacts');
    const list = document.getElementById('contacts-list');
    if (!res.data || res.data.length === 0) {
      list.innerHTML = '<li class="list-group-item text-muted small">Aucun contact enregistré.</li>';
      return;
    }
    list.innerHTML = res.data.map((c) => `
      <li class="list-group-item d-flex justify-content-between align-items-center px-0">
        <div>
          <span class="fw-semibold">${escapeHtml(c.name)}</span>
          <span class="small text-muted ms-1">(${escapeHtml(c.email)})</span>
        </div>
        <div class="d-flex gap-1">
          ${tripId && isOwner
            ? `<button class="btn btn-sm btn-outline-secondary use-contact-btn" data-email="${escapeHtml(c.email)}" type="button">Inviter</button>`
            : ''}
          <button class="btn btn-sm btn-outline-danger del-contact-btn" data-user-id="${escapeHtml(c.userId)}" type="button">×</button>
        </div>
      </li>
    `).join('');

    list.querySelectorAll('.use-contact-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.getElementById('invite-email').value = btn.dataset.email;
      });
    });

    list.querySelectorAll('.del-contact-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          await window.SafeTripApi.del(`/api/contacts/${encodeURIComponent(btn.dataset.userId)}`);
          await loadContacts();
        } catch (error) {
          showAlert(alertBox, 'danger', error.message);
        }
      });
    });
  }

  async function loadInvitations() {
    const tbody = document.getElementById('invitations-tbody');
    try {
      const res = await window.SafeTripApi.get(`/api/trips/${encodeURIComponent(tripId)}/invitations`);
      if (!res.data || res.data.length === 0) {
        tbody.innerHTML = '<tr><td colspan="4" class="text-muted small">Aucune invitation envoyée.</td></tr>';
        return;
      }
      tbody.innerHTML = res.data.map((inv) => `
        <tr>
          <td class="small">${escapeHtml(inv.email)}</td>
          <td><span class="badge bg-secondary">${escapeHtml(inv.status)}</span></td>
          <td class="small">${escapeHtml(String(inv.expiresAt).slice(0, 16).replace('T', ' '))}</td>
          <td>
            ${inv.status === 'PENDING'
              ? `<button class="btn btn-sm btn-outline-danger cancel-inv-btn" data-inv-id="${escapeHtml(inv.id)}" type="button">Annuler</button>`
              : '<span class="text-muted small">—</span>'}
          </td>
        </tr>
      `).join('');

      tbody.querySelectorAll('.cancel-inv-btn').forEach((btn) => {
        btn.addEventListener('click', async () => {
          try {
            await window.SafeTripApi.del(
              `/api/trips/${encodeURIComponent(tripId)}/invitations/${encodeURIComponent(btn.dataset.invId)}`
            );
            await loadInvitations();
          } catch (error) {
            showAlert(alertBox, 'danger', error.message);
          }
        });
      });
    } catch (error) {
      if (error.status === 403) {
        tbody.innerHTML = '<tr><td colspan="4" class="text-muted small">Gestion des invitations réservée au propriétaire.</td></tr>';
      } else {
        showAlert(alertBox, 'danger', error.message);
      }
    }
  }

  document.getElementById('contact-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    showAlert(alertBox, '', '');
    try {
      await window.SafeTripApi.post('/api/contacts', {
        email: document.getElementById('contact-email').value,
      });
      document.getElementById('contact-form').reset();
      await loadContacts();
    } catch (error) {
      showAlert(alertBox, 'danger', error.message);
    }
  });

  document.getElementById('invite-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    showAlert(alertBox, '', '');
    try {
      const res = await window.SafeTripApi.post(`/api/trips/${encodeURIComponent(tripId)}/invitations`, {
        email: document.getElementById('invite-email').value,
        ttlHours: Number(document.getElementById('invite-ttl').value),
      });
      document.getElementById('generated-code-box').innerHTML = `
        <div class="alert alert-success">
          Code généré pour <strong>${escapeHtml(res.data.email)}</strong> :
          <code class="fs-5 ms-1">${escapeHtml(res.data.code)}</code>
        </div>
      `;
      document.getElementById('invite-form').reset();
      document.getElementById('invite-ttl').value = '24';
      await loadInvitations();
    } catch (error) {
      showAlert(alertBox, 'danger', error.message);
    }
  });

  try {
    if (tripId) {
      await loadMembers();
      await Promise.all([loadContacts(), loadInvitations()]);
    } else {
      await loadContacts();
    }
  } catch (error) {
    showAlert(alertBox, 'danger', error.message);
  }
});

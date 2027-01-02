document.addEventListener('DOMContentLoaded', async () => {
  const { escapeHtml, formatCents, getQueryParam, showAlert } = window.SafeTripDom;

  const alertBox = document.getElementById('payments-alert');
  const historyAlertBox = document.getElementById('history-alert');
  const subtitleEl = document.getElementById('trip-subtitle');
  const currencyUnitLabel = document.getElementById('currency-unit-label');

  const formEl = document.getElementById('payment-form');
  const typeSelect = document.getElementById('payment-type');
  const fromGroupEl = document.getElementById('payment-from-group');
  const fromUserSelect = document.getElementById('payment-from-user');
  const toUserSelect = document.getElementById('payment-to-user');
  const amountInput = document.getElementById('payment-amount');
  const noteInput = document.getElementById('payment-note');
  const submitBtn = document.getElementById('payment-submit-btn');

  const balancesTbodyEl = document.getElementById('balances-tbody');
  const paymentsTbodyEl = document.getElementById('payments-tbody');
  const paymentsPageInfoEl = document.getElementById('payments-page-info');
  const paymentsPrevBtn = document.getElementById('payments-prev-btn');
  const paymentsNextBtn = document.getElementById('payments-next-btn');

  const historyTbodyEl = document.getElementById('history-tbody');
  const historyPageInfoEl = document.getElementById('history-page-info');
  const historyPrevBtn = document.getElementById('history-prev-btn');
  const historyNextBtn = document.getElementById('history-next-btn');

  const user = await window.SafeTripNavbar.init({ requireAuth: true, activePage: 'trips' });
  if (!user) return;

  const tripId = getQueryParam('tripId');
  if (!tripId) {
    showAlert(alertBox, 'danger', 'Paramètre tripId manquant.');
    return;
  }

  window.SafeTripNavbar.renderTripSubnav(tripId, 'payments');

  let currency = 'MAD';
  let myRole = 'MEMBER';
  let activeMembers = [];
  let currentBalances = [];
  let paymentsPage = 1;
  let totalPayments = 0;
  let historyPage = 1;
  let totalHistory = 0;
  const pageSize = 20;

  function generateIdempotencyKey() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return window.crypto.randomUUID();
    }
    return `idem-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  }

  function parsePositiveDecimalToCents(raw) {
    const str = String(raw ?? '').trim().replace(',', '.');
    if (!/^\d+(\.\d{1,2})?$/.test(str)) {
      return null;
    }
    const [whole, frac = ''] = str.split('.');
    const cents = Number(whole) * 100 + Number(frac.padEnd(2, '0'));
    if (!Number.isSafeInteger(cents) || cents <= 0) {
      return null;
    }
    return cents;
  }

  function formatDateTime(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso);
    return d.toLocaleString('fr-FR', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  function renderMemberSelectors() {
    fromUserSelect.innerHTML = activeMembers.map((m) => `
      <option value="${escapeHtml(m.userId)}">${escapeHtml(m.name)}</option>
    `).join('');

    if (activeMembers.some((m) => m.userId === user.id)) {
      fromUserSelect.value = user.id;
    }

    if (myRole === 'OWNER') {
      fromGroupEl.classList.remove('d-none');
    } else {
      fromGroupEl.classList.add('d-none');
    }

    updateRecipientOptions();
  }

  function updateRecipientOptions() {
    const senderId = myRole === 'OWNER' ? fromUserSelect.value : user.id;
    const balanceByUser = new Map(currentBalances.map((b) => [b.userId, b]));
    const recipients = activeMembers.filter((m) => m.userId !== senderId);

    if (recipients.length === 0) {
      toUserSelect.innerHTML = '<option value="">Aucun autre participant actif</option>';
      submitBtn.disabled = true;
      return;
    }

    submitBtn.disabled = false;
    const prevValue = toUserSelect.value;
    toUserSelect.innerHTML = recipients.map((m) => {
      const bal = balanceByUser.get(m.userId);
      let hint = '';
      if (bal) {
        const prefix = bal.netCents > 0 ? '+' : '';
        hint = ` (solde : ${prefix}${formatCents(bal.netCents, currency)})`;
      }
      return `<option value="${escapeHtml(m.userId)}">${escapeHtml(m.name + hint)}</option>`;
    }).join('');

    if (recipients.some((r) => r.userId === prevValue)) {
      toUserSelect.value = prevValue;
    }
  }

  async function loadBalances() {
    const res = await window.SafeTripApi.get(`/api/trips/${encodeURIComponent(tripId)}/balances`);
    currentBalances = res.data || [];

    if (currentBalances.length === 0) {
      balancesTbodyEl.innerHTML = '<tr><td colspan="6" class="text-muted small">Aucun solde disponible.</td></tr>';
    } else {
      balancesTbodyEl.innerHTML = currentBalances.map((b) => {
        const netClass = b.netCents > 0
          ? 'balance-positive'
          : (b.netCents < 0 ? 'balance-negative' : 'balance-zero');
        const prefix = b.netCents > 0 ? '+' : '';
        const roleBadge = b.role === 'OWNER'
          ? '<span class="badge badge-role-owner ms-1">OWNER</span>'
          : '<span class="badge badge-role-member ms-1">MEMBER</span>';
        const leftBadge = b.status === 'LEFT'
          ? '<span class="badge bg-secondary ms-1">LEFT</span>'
          : '';

        return `
          <tr>
            <td>${escapeHtml(b.name)}${roleBadge}${leftBadge}</td>
            <td class="text-end">${escapeHtml(formatCents(b.paidCents, currency))}</td>
            <td class="text-end">${escapeHtml(formatCents(b.shareCents, currency))}</td>
            <td class="text-end">${escapeHtml(formatCents(b.sentPaymentsCents, currency))}</td>
            <td class="text-end">${escapeHtml(formatCents(b.receivedPaymentsCents, currency))}</td>
            <td class="text-end ${netClass}">${escapeHtml(prefix + formatCents(b.netCents, currency))}</td>
          </tr>
        `;
      }).join('');
    }

    updateRecipientOptions();
  }

  async function loadPaymentsList() {
    const params = new URLSearchParams({
      page: String(paymentsPage),
      limit: String(pageSize),
    });
    const res = await window.SafeTripApi.get(`/api/trips/${encodeURIComponent(tripId)}/payments?${params.toString()}`);
    const payments = res.data || [];
    totalPayments = res.total || 0;

    if (payments.length === 0) {
      paymentsTbodyEl.innerHTML = '<tr><td colspan="7" class="text-muted small">Aucun paiement actif enregistré.</td></tr>';
    } else {
      paymentsTbodyEl.innerHTML = payments.map((p) => {
        const canCancel = p.fromUserId === user.id || myRole === 'OWNER';
        const typeBadge = p.type === 'REIMBURSEMENT'
          ? '<span class="badge bg-info-subtle text-info-emphasis border">REIMBURSEMENT</span>'
          : '<span class="badge bg-light text-dark border">PAYMENT</span>';

        return `
          <tr>
            <td class="text-nowrap small">${escapeHtml(formatDateTime(p.createdAt))}</td>
            <td>${typeBadge}</td>
            <td>${escapeHtml(p.fromUserName)}</td>
            <td>${escapeHtml(p.toUserName)}</td>
            <td class="small text-muted">${escapeHtml(p.note || '—')}</td>
            <td class="text-end fw-semibold text-nowrap">${escapeHtml(formatCents(p.amountCents, currency))}</td>
            <td class="text-end">
              ${canCancel ? `<button class="btn btn-sm btn-link text-danger p-0 cancel-pay-btn" data-pay-id="${escapeHtml(p.id)}" type="button">Annuler</button>` : '—'}
            </td>
          </tr>
        `;
      }).join('');
    }

    const totalPages = Math.max(1, Math.ceil(totalPayments / pageSize));
    paymentsPageInfoEl.textContent = `Page ${paymentsPage} / ${totalPages} (${totalPayments} paiement${totalPayments > 1 ? 's' : ''})`;
    paymentsPrevBtn.disabled = paymentsPage <= 1;
    paymentsNextBtn.disabled = paymentsPage >= totalPages;

    paymentsTbodyEl.querySelectorAll('.cancel-pay-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        showAlert(alertBox, '', '');
        try {
          await window.SafeTripApi.del(
            `/api/trips/${encodeURIComponent(tripId)}/payments/${encodeURIComponent(btn.dataset.payId)}`
          );
          showAlert(alertBox, 'success', 'Paiement annulé et soldes mis à jour.');
          await refreshFinanceViews();
        } catch (error) {
          showAlert(alertBox, 'danger', error.message);
        }
      });
    });
  }

  async function loadHistory() {
    showAlert(historyAlertBox, '', '');
    const params = new URLSearchParams({
      page: String(historyPage),
      limit: String(pageSize),
    });

    try {
      const res = await window.SafeTripApi.get(`/api/trips/${encodeURIComponent(tripId)}/history?${params.toString()}`);
      const events = res.data || [];
      totalHistory = res.total || 0;

      if (events.length === 0) {
        historyTbodyEl.innerHTML = '<tr><td colspan="5" class="text-muted small">Aucun événement financier enregistré.</td></tr>';
      } else {
        historyTbodyEl.innerHTML = events.map((ev) => {
          const snap = ev.snapshot || {};
          const actionBadge = ev.action === 'PAYMENT_CANCELLED'
            ? '<span class="badge bg-danger-subtle text-danger-emphasis border">Annulation</span>'
            : '<span class="badge bg-success-subtle text-success-emphasis border">Paiement</span>';
          const flowText = `${snap.fromUserName || snap.fromUserId || ''} → ${snap.toUserName || snap.toUserId || ''} (${snap.type || ''})`;
          const amountText = typeof snap.amountCents === 'number'
            ? formatCents(snap.amountCents, currency)
            : '—';

          return `
            <tr>
              <td class="text-nowrap small">${escapeHtml(formatDateTime(ev.at))}</td>
              <td>${actionBadge}</td>
              <td class="small">${escapeHtml(flowText)}</td>
              <td class="small text-muted">${escapeHtml(snap.note || '—')}</td>
              <td class="text-end fw-semibold text-nowrap">${escapeHtml(amountText)}</td>
            </tr>
          `;
        }).join('');
      }

      const totalPages = Math.max(1, Math.ceil(totalHistory / pageSize));
      historyPageInfoEl.textContent = `Page ${historyPage} / ${totalPages} (${totalHistory} événement${totalHistory > 1 ? 's' : ''})`;
      historyPrevBtn.disabled = historyPage <= 1;
      historyNextBtn.disabled = historyPage >= totalPages;
    } catch (error) {
      historyTbodyEl.innerHTML = '<tr><td colspan="5" class="text-muted small">Journal temporairement indisponible.</td></tr>';
      showAlert(historyAlertBox, 'warning', error.message);
    }
  }

  async function refreshFinanceViews() {
    await Promise.all([loadBalances(), loadPaymentsList(), loadHistory()]);
  }

  fromUserSelect.addEventListener('change', updateRecipientOptions);

  paymentsPrevBtn.addEventListener('click', async () => {
    if (paymentsPage <= 1) return;
    paymentsPage -= 1;
    await loadPaymentsList();
  });

  paymentsNextBtn.addEventListener('click', async () => {
    const totalPages = Math.max(1, Math.ceil(totalPayments / pageSize));
    if (paymentsPage >= totalPages) return;
    paymentsPage += 1;
    await loadPaymentsList();
  });

  historyPrevBtn.addEventListener('click', async () => {
    if (historyPage <= 1) return;
    historyPage -= 1;
    await loadHistory();
  });

  historyNextBtn.addEventListener('click', async () => {
    const totalPages = Math.max(1, Math.ceil(totalHistory / pageSize));
    if (historyPage >= totalPages) return;
    historyPage += 1;
    await loadHistory();
  });

  formEl.addEventListener('submit', async (e) => {
    e.preventDefault();
    showAlert(alertBox, '', '');

    const amountCents = parsePositiveDecimalToCents(amountInput.value);
    if (amountCents === null) {
      showAlert(alertBox, 'danger', 'Le montant doit être un nombre positif valide (max 2 décimales).');
      return;
    }

    const toUserId = toUserSelect.value;
    if (!toUserId) {
      showAlert(alertBox, 'danger', 'Sélectionnez un bénéficiaire.');
      return;
    }

    const payload = {
      toUserId,
      amountCents,
      type: typeSelect.value,
      note: noteInput.value.trim(),
    };
    if (myRole === 'OWNER' && fromUserSelect.value) {
      payload.fromUserId = fromUserSelect.value;
    }

    submitBtn.disabled = true;
    try {
      await window.SafeTripApi.post(
        `/api/trips/${encodeURIComponent(tripId)}/payments`,
        payload,
        { 'Idempotency-Key': generateIdempotencyKey() }
      );
      showAlert(alertBox, 'success', 'Paiement enregistré et soldes mis à jour.');
      amountInput.value = '';
      noteInput.value = '';
      paymentsPage = 1;
      historyPage = 1;
      await refreshFinanceViews();
    } catch (error) {
      showAlert(alertBox, 'danger', error.message);
    } finally {
      submitBtn.disabled = false;
    }
  });

  try {
    const [tripRes, membersRes] = await Promise.all([
      window.SafeTripApi.get(`/api/trips/${encodeURIComponent(tripId)}`),
      window.SafeTripApi.get(`/api/trips/${encodeURIComponent(tripId)}/members`),
    ]);

    const trip = tripRes.data;
    currency = trip.currency || 'MAD';
    myRole = trip.ownerId === user.id ? 'OWNER' : 'MEMBER';
    subtitleEl.textContent = `${trip.title} — ${trip.destination} (${currency})`;
    currencyUnitLabel.textContent = currency;

    activeMembers = membersRes.data || [];
    renderMemberSelectors();
    await refreshFinanceViews();
  } catch (error) {
    showAlert(alertBox, 'danger', error.message);
  }
});

(function () {
  const {
    DEFAULT_LOGO,
    PAYMENT_METHOD_LABELS,
    STATUS_LABELS,
    escapeHtml,
    safeHttpUrl,
    safeReceiptDataUrl,
    formatPrice,
    formatDateTime,
    showToast,
    createOrderChannel,
  } = window.BeboShared;

  const state = {
    authenticated: false,
    needsSetup: false,
    authToken: '',
    currentTab: 'active', // 'active' | 'archive' | 'analytics' | 'settings'
    activeStatusFilter: 'all', // 'all' | 'pending' | 'in_progress' | 'finished' | 'rejected'
    orders: [],
    knownOrderIds: new Set(),
    firstOrdersLoad: true,
    selectedArchiveIds: new Set(),
    analyticsPeriod: 'today', // 'today' | '7d' | '30d'
    analyticsSubTab: 'orders', // 'orders' | 'products'
    analyticsData: null,
    settings: null,
    settingsDirty: false,
    catalog: { categories: [], products: [] },
    soundEnabled: true,
    audioUnlocked: false,
    audioCtx: null,
    rejectTargetOrderId: null,
    confirmCallback: null,
  };

  const ordersChannel = createOrderChannel();

  const el = {
    authView: document.getElementById('chef-auth-view'),
    dashboardView: document.getElementById('chef-dashboard-view'),
    authCardTitle: document.getElementById('auth-card-title'),
    authCardSubtitle: document.getElementById('auth-card-subtitle'),
    chefAuthForm: document.getElementById('chef-auth-form'),
    chefPinLabel: document.getElementById('chef-pin-label'),
    chefPinInput: document.getElementById('chef-pin-input'),
    togglePinVisBtn: document.getElementById('toggle-pin-vis-btn'),
    chefAuthError: document.getElementById('chef-auth-error'),
    chefAuthSubmitBtn: document.getElementById('chef-auth-submit-btn'),
    chefLogoutBtn: document.getElementById('chef-logout-btn'),
    soundToggleBtn: document.getElementById('sound-toggle-btn'),
    chefStoreStatusMini: document.getElementById('chef-store-status-mini'),
    tabBadgeActive: document.getElementById('tab-badge-active'),
    tabBadgeArchive: document.getElementById('tab-badge-archive'),
    chefTabPanel: document.getElementById('chef-tab-panel'),
    rejectModal: document.getElementById('reject-modal'),
    rejectReasonInput: document.getElementById('reject-reason-input'),
    rejectCloseBtn: document.getElementById('reject-close-btn'),
    rejectCancelBtn: document.getElementById('reject-cancel-btn'),
    rejectConfirmBtn: document.getElementById('reject-confirm-btn'),
    receiptModal: document.getElementById('receipt-modal'),
    receiptModalBody: document.getElementById('receipt-modal-body'),
    receiptCloseBtn: document.getElementById('receipt-close-btn'),
    confirmModal: document.getElementById('confirm-modal'),
    confirmModalTitle: document.getElementById('confirm-modal-title'),
    confirmModalMessage: document.getElementById('confirm-modal-message'),
    confirmCloseBtn: document.getElementById('confirm-close-btn'),
    confirmCancelBtn: document.getElementById('confirm-cancel-btn'),
    confirmOkBtn: document.getElementById('confirm-ok-btn'),
    printableReceiptContainer: document.getElementById('printable-receipt-container'),
  };

  // =========================================
  // WEB AUDIO API REAL-TIME CHIME
  // =========================================
  function unlockAudio() {
    if (!state.audioCtx) {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (AudioContextClass) {
        state.audioCtx = new AudioContextClass();
      }
    }
    if (state.audioCtx && state.audioCtx.state === 'suspended') {
      state.audioCtx.resume().catch(() => {});
    }
    state.audioUnlocked = true;
  }

  function playNotificationChime() {
    if (!state.soundEnabled) return;
    try {
      unlockAudio();
      if (!state.audioCtx) return;
      const ctx = state.audioCtx;
      const now = ctx.currentTime;

      const osc1 = ctx.createOscillator();
      const gain1 = ctx.createGain();
      osc1.type = 'sine';
      osc1.frequency.setValueAtTime(587.33, now); // D5
      gain1.gain.setValueAtTime(0.001, now);
      gain1.gain.exponentialRampToValueAtTime(0.22, now + 0.02);
      gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
      osc1.connect(gain1);
      gain1.connect(ctx.destination);
      osc1.start(now);
      osc1.stop(now + 0.23);

      const osc2 = ctx.createOscillator();
      const gain2 = ctx.createGain();
      osc2.type = 'sine';
      osc2.frequency.setValueAtTime(880, now + 0.16); // A5
      gain2.gain.setValueAtTime(0.001, now + 0.16);
      gain2.gain.exponentialRampToValueAtTime(0.25, now + 0.19);
      gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.45);
      osc2.connect(gain2);
      gain2.connect(ctx.destination);
      osc2.start(now + 0.16);
      osc2.stop(now + 0.46);
    } catch {
      // Ignore audio autoplay block until user interacts
    }
  }

  document.addEventListener('pointerdown', unlockAudio, { once: true });
  document.addEventListener('keydown', unlockAudio, { once: true });

  // =========================================
  // AUTHENTICATION & API HELPER
  // =========================================
  async function chefFetch(url, options = {}) {
    const headers = {
      'X-Requested-With': 'XMLHttpRequest',
      ...(options.headers || {}),
    };
    if (state.authToken) {
      headers.Authorization = `Bearer ${state.authToken}`;
    }
    const res = await fetch(url, {
      ...options,
      headers,
      credentials: 'include',
    });
    if (res.status === 401) {
      state.authenticated = false;
      state.authToken = '';
      showAuthView();
    }
    return res;
  }

  async function checkAuthStatus() {
    try {
      const res = await fetch('/api/chef/status', { credentials: 'include' });
      const data = await res.json();
      state.authenticated = Boolean(data.authenticated);
      state.needsSetup = Boolean(data.needsSetup);
      if (state.authenticated) {
        showDashboardView();
      } else {
        showAuthView();
      }
    } catch {
      showAuthView();
    }
  }

  function showAuthView() {
    el.dashboardView.style.display = 'none';
    el.authView.style.display = 'flex';
    el.chefAuthError.style.display = 'none';
    el.chefPinInput.value = '';
    if (state.needsSetup) {
      el.authCardTitle.textContent = 'إعداد رمز دخول الإدارة لأول مرة';
      el.authCardSubtitle.textContent = 'اختر رمز دخول آمن (4 أحرف أو أرقام على الأقل) لحماية لوحة التحكم.';
      el.chefPinLabel.textContent = 'تعيين رمز الدخول الجديد (PIN)';
      el.chefAuthSubmitBtn.textContent = 'حفظ رمز الدخول والدخول';
    } else {
      el.authCardTitle.textContent = 'بوابة إدارة المتجر';
      el.authCardSubtitle.textContent = 'أدخل رمز الدخول للوصول إلى الطلبات والإعدادات';
      el.chefPinLabel.textContent = 'رمز الدخول (PIN)';
      el.chefAuthSubmitBtn.textContent = 'دخول للوحة التحكم';
    }
  }

  function showDashboardView() {
    el.authView.style.display = 'none';
    el.dashboardView.style.display = 'block';
    loadAllChefData();
  }

  el.togglePinVisBtn?.addEventListener('click', () => {
    const isPwd = el.chefPinInput.type === 'password';
    el.chefPinInput.type = isPwd ? 'text' : 'password';
    el.togglePinVisBtn.textContent = isPwd ? 'إخفاء' : 'إظهار';
  });

  el.chefAuthForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    unlockAudio();
    const pin = el.chefPinInput.value.trim();
    if (!pin) return;

    el.chefAuthError.style.display = 'none';
    el.chefAuthSubmitBtn.disabled = true;

    try {
      const endpoint = state.needsSetup ? '/api/chef/setup' : '/api/chef/auth';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        credentials: 'include',
        body: JSON.stringify({ pin }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (data.needsSetup) state.needsSetup = true;
        throw new Error(data.error || 'تعذر التحقق من رمز الدخول');
      }
      state.authToken = data.token || '';
      state.authenticated = true;
      state.needsSetup = false;
      showDashboardView();
    } catch (err) {
      el.chefAuthError.textContent = err.message;
      el.chefAuthError.style.display = 'block';
    } finally {
      el.chefAuthSubmitBtn.disabled = false;
    }
  });

  el.chefLogoutBtn?.addEventListener('click', async () => {
    await chefFetch('/api/chef/logout', { method: 'POST' });
    state.authenticated = false;
    state.authToken = '';
    showAuthView();
  });

  el.soundToggleBtn?.addEventListener('click', () => {
    state.soundEnabled = !state.soundEnabled;
    el.soundToggleBtn.textContent = state.soundEnabled ? '🔔 التنبيه الصوتي: مفعل' : '🔕 التنبيه الصوتي: صامت';
    if (state.soundEnabled) {
      playNotificationChime();
      showToast('تم تفعيل التنبيه الصوتي');
    }
  });

  // =========================================
  // DATA LOADING & POLLING (4s)
  // =========================================
  async function loadAllChefData() {
    await Promise.all([fetchChefOrders(), fetchChefSettings(), fetchChefCatalog(false), fetchAnalytics()]);
    renderActiveTab();
  }

  async function fetchChefOrders() {
    if (!state.authenticated) return;
    try {
      const res = await chefFetch('/api/chef/orders');
      if (!res.ok) return;
      const data = await res.json();
      const incoming = Array.isArray(data.orders) ? data.orders : [];

      if (state.firstOrdersLoad) {
        incoming.forEach((o) => state.knownOrderIds.add(o.id));
        state.firstOrdersLoad = false;
      } else {
        const newlyArrived = incoming.filter((o) => !state.knownOrderIds.has(o.id));
        if (newlyArrived.length > 0) {
          newlyArrived.forEach((o) => state.knownOrderIds.add(o.id));
          playNotificationChime();
          showToast(`وصل طلب جديد: ${newlyArrived[0].orderCode}`);
        }
      }

      state.orders = incoming;
      updateTabBadges();
      if (state.currentTab === 'active' || state.currentTab === 'archive') {
        renderActiveTab();
      }
    } catch {
      // Retry next poll
    }
  }

  async function fetchChefSettings() {
    try {
      const res = await fetch('/api/settings');
      if (!res.ok) return;
      const data = await res.json();
      if (!state.settingsDirty) {
        state.settings = data;
        if (state.currentTab === 'settings') renderActiveTab();
      }
      el.chefStoreStatusMini.textContent =
        data.isOpen !== false
          ? `المتجر مفتوح الآن • رسوم التوصيل ${formatPrice(data.deliveryFee)} ج.م`
          : `المتجر مغلق حالياً • يفتح ${data.openTime}`;
    } catch {
      // Ignore
    }
  }

  async function fetchChefCatalog(fresh = false) {
    if (!state.authenticated) return;
    try {
      const res = await chefFetch(fresh ? '/api/chef/catalog?fresh=1' : '/api/chef/catalog');
      if (!res.ok) return;
      const data = await res.json();
      state.catalog = {
        categories: data.categories || [],
        products: data.products || [],
      };
      if (state.currentTab === 'settings') renderActiveTab();
      if (fresh) showToast('تم تحديث الكتالوج من Google Sheets');
    } catch {
      if (fresh) showToast('تعذر تحديث الكتالوج', 'error');
    }
  }

  async function fetchAnalytics() {
    if (!state.authenticated) return;
    try {
      const res = await chefFetch(`/api/chef/analytics?period=${encodeURIComponent(state.analyticsPeriod)}`);
      if (!res.ok) return;
      state.analyticsData = await res.json();
      if (state.currentTab === 'analytics') renderActiveTab();
    } catch {
      // Ignore
    }
  }

  function updateTabBadges() {
    const activeCount = state.orders.filter((o) => !o.isArchived).length;
    const archiveCount = state.orders.filter((o) => o.isArchived).length;
    el.tabBadgeActive.textContent = String(activeCount);
    el.tabBadgeArchive.textContent = String(archiveCount);
  }

  // =========================================
  // TAB SWITCHING
  // =========================================
  document.querySelectorAll('[data-chef-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-chef-tab]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.currentTab = btn.getAttribute('data-chef-tab');
      if (state.currentTab === 'analytics') fetchAnalytics();
      renderActiveTab();
    });
  });

  function renderActiveTab() {
    if (state.currentTab === 'active') renderActiveOrdersTab();
    else if (state.currentTab === 'archive') renderArchivedOrdersTab();
    else if (state.currentTab === 'analytics') renderAnalyticsTab();
    else if (state.currentTab === 'settings') renderSettingsTab();
  }

  // =========================================
  // TAB 1: ACTIVE ORDERS
  // =========================================
  function renderActiveOrdersTab() {
    const activeOrders = state.orders.filter((o) => !o.isArchived);
    const counts = {
      all: activeOrders.length,
      pending: activeOrders.filter((o) => o.status === 'pending').length,
      in_progress: activeOrders.filter((o) => o.status === 'in_progress').length,
      finished: activeOrders.filter((o) => o.status === 'finished').length,
      rejected: activeOrders.filter((o) => o.status === 'rejected').length,
    };

    const filtersHtml = [
      { key: 'all', label: 'الكل' },
      { key: 'pending', label: 'قيد الانتظار' },
      { key: 'in_progress', label: 'جاري التجهيز' },
      { key: 'finished', label: 'مكتمل' },
      { key: 'rejected', label: 'مرفوض' },
    ]
      .map(
        (f) => `
        <button class="cat-pill-btn ${state.activeStatusFilter === f.key ? 'active' : ''}" type="button" data-order-filter="${f.key}">
          ${f.label} (<span class="tabular-nums">${counts[f.key]}</span>)
        </button>`
      )
      .join('');

    const visibleOrders =
      state.activeStatusFilter === 'all'
        ? activeOrders
        : activeOrders.filter((o) => o.status === state.activeStatusFilter);

    const cardsHtml =
      visibleOrders.length === 0
        ? `<div class="empty-state-box"><h3>لا توجد طلبات في هذا القسم</h3><p>ستظهر الطلبات الجديدة هنا تلقائياً فور وصولها.</p></div>`
        : `<div class="chef-orders-grid">${visibleOrders.map(renderChefOrderCard).join('')}</div>`;

    el.chefTabPanel.innerHTML = `
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:18px">${filtersHtml}</div>
      ${cardsHtml}`;

    el.chefTabPanel.querySelectorAll('[data-order-filter]').forEach((b) => {
      b.addEventListener('click', () => {
        state.activeStatusFilter = b.getAttribute('data-order-filter');
        renderActiveOrdersTab();
      });
    });

    bindOrderCardActions();
  }

  function renderChefOrderCard(order) {
    const payLabel = PAYMENT_METHOD_LABELS[order.paymentMethod] || order.paymentMethod;
    const statusLabel = STATUS_LABELS[order.status] || order.status;
    const isCod = order.paymentMethod === 'cod';
    const hasReceipt = Boolean(safeReceiptDataUrl(order.receiptImage));

    const paymentVerificationHtml = isCod
      ? `<span class="status-badge" style="background:#f3f4f6;color:#374151">دفع عند الاستلام (COD)</span>`
      : hasReceipt
      ? `<button class="btn btn-outline-green btn-sm" type="button" data-inspect-receipt="${escapeHtml(order.id)}">معاينة الإيصال</button>`
      : `<span class="status-badge status-rejected">إيصال غير مرفق</span>`;

    const itemsHtml = (order.items || [])
      .map(
        (it) => `
        <div style="display:flex;justify-content:space-between;font-size:0.86rem;padding:4px 0;border-bottom:1px dashed #e5e7eb">
          <span>${escapeHtml(it.name)} × <strong class="tabular-nums">${it.quantity}</strong></span>
          <strong class="tabular-nums">${formatPrice(it.lineTotal)} ج.م</strong>
        </div>`
      )
      .join('');

    let actionButtonsHtml = '';
    if (order.status === 'pending') {
      actionButtonsHtml = `
        <button class="btn btn-primary-green btn-sm" type="button" data-order-action="start_preparing" data-order-id="${escapeHtml(order.id)}">بدء التجهيز</button>
        <button class="btn btn-danger btn-sm" type="button" data-order-reject="${escapeHtml(order.id)}">رفض الطلب</button>`;
    } else if (order.status === 'in_progress') {
      actionButtonsHtml = `
        <button class="btn btn-primary-green btn-sm" type="button" data-order-action="finish" data-order-id="${escapeHtml(order.id)}">تأكيد الاكتمال والتسليم</button>
        <button class="btn btn-danger btn-sm" type="button" data-order-reject="${escapeHtml(order.id)}">رفض الطلب</button>`;
    } else {
      actionButtonsHtml = `
        <button class="btn btn-outline-neutral btn-sm" type="button" data-order-action="archive" data-order-id="${escapeHtml(order.id)}">أرشفة الطلب</button>`;
    }

    return `
      <article class="chef-order-card">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px">
          <div>
            <strong class="tabular-nums" style="font-size:1.12rem">${escapeHtml(order.orderCode)}</strong>
            <div style="font-size:0.78rem;color:#6b7280">${formatDateTime(order.createdAt)}</div>
          </div>
          <span class="status-badge status-${escapeHtml(order.status)}">${escapeHtml(statusLabel)}</span>
        </div>

        <div style="font-size:0.88rem;display:grid;gap:4px">
          <div>العميل: <strong>${escapeHtml(order.customerName)}</strong> — <a href="tel:${escapeHtml(order.customerPhone)}" class="tabular-nums" style="color:var(--accent-green);font-weight:800;text-decoration:none">${escapeHtml(order.customerPhone)}</a></div>
          <div>العنوان: <strong>${escapeHtml(order.deliveryAddress)}</strong></div>
          ${order.deliveryNotes ? `<div>ملاحظات العميل: <strong>${escapeHtml(order.deliveryNotes)}</strong></div>` : ''}
          ${order.status === 'rejected' && order.rejectionReason ? `<div class="rejection-reason-box">سبب الرفض: ${escapeHtml(order.rejectionReason)}</div>` : ''}
        </div>

        <div style="background:#f8f9fa;border-radius:10px;padding:10px">
          ${itemsHtml}
          <div style="display:flex;justify-content:space-between;font-size:0.84rem;margin-top:6px;color:#4b5563">
            <span>رسوم التوصيل</span>
            <span class="tabular-nums">${formatPrice(order.deliveryFee)} ج.م</span>
          </div>
          <div style="display:flex;justify-content:space-between;font-size:1rem;font-weight:900;margin-top:4px;color:var(--accent-green)">
            <span>الإجمالي النهائي</span>
            <span class="tabular-nums">${formatPrice(order.grandTotal)} ج.م</span>
          </div>
        </div>

        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
          <div style="font-size:0.84rem">
            الدفع: <strong>${escapeHtml(payLabel)}</strong>
            ${order.senderWalletPhone ? ` (<span class="tabular-nums">${escapeHtml(order.senderWalletPhone)}</span>)` : ''}
          </div>
          ${paymentVerificationHtml}
        </div>

        <div style="display:flex;gap:8px;flex-wrap:wrap;padding-top:8px;border-top:1px solid #e5e7eb">
          ${actionButtonsHtml}
          <button class="btn btn-outline-neutral btn-sm" type="button" data-print-order="${escapeHtml(order.id)}" style="margin-right:auto">🖨 طباعة الفاتورة</button>
        </div>
      </article>`;
  }

  function bindOrderCardActions() {
    el.chefTabPanel.querySelectorAll('[data-order-action]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const orderId = btn.getAttribute('data-order-id');
        const action = btn.getAttribute('data-order-action');
        await performOrderAction(orderId, action);
      });
    });

    el.chefTabPanel.querySelectorAll('[data-order-reject]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.rejectTargetOrderId = btn.getAttribute('data-order-reject');
        el.rejectReasonInput.value = '';
        el.rejectModal.classList.add('open');
      });
    });

    el.chefTabPanel.querySelectorAll('[data-inspect-receipt]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const orderId = btn.getAttribute('data-inspect-receipt');
        const order = state.orders.find((o) => o.id === orderId);
        if (order) openReceiptModal(order);
      });
    });

    el.chefTabPanel.querySelectorAll('[data-print-order]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const orderId = btn.getAttribute('data-print-order');
        const order = state.orders.find((o) => o.id === orderId);
        if (order) printThermalReceipt(order);
      });
    });
  }

  async function performOrderAction(orderId, action, extraBody = {}) {
    try {
      const res = await chefFetch(`/api/chef/orders/${encodeURIComponent(orderId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, ...extraBody }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'تعذر تحديث الطلب');
      showToast('تم تحديث حالة الطلب بنجاح');
      if (ordersChannel) ordersChannel.postMessage({ type: 'ORDER_UPDATED', orderId });
      await fetchChefOrders();
      if (action === 'finish') fetchAnalytics();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  // Reject Modal Handlers
  el.rejectCloseBtn?.addEventListener('click', () => el.rejectModal.classList.remove('open'));
  el.rejectCancelBtn?.addEventListener('click', () => el.rejectModal.classList.remove('open'));
  el.rejectConfirmBtn?.addEventListener('click', async () => {
    const reason = el.rejectReasonInput.value.trim();
    if (!reason) {
      showToast('يرجى كتابة سبب الرفض أولاً', 'error');
      return;
    }
    const targetId = state.rejectTargetOrderId;
    el.rejectModal.classList.remove('open');
    if (targetId) {
      await performOrderAction(targetId, 'reject', { rejectionReason: reason });
    }
  });

  // Receipt Inspector Modal
  function openReceiptModal(order) {
    const safeReceipt = safeReceiptDataUrl(order.receiptImage);
    const payLabel = PAYMENT_METHOD_LABELS[order.paymentMethod] || order.paymentMethod;
    el.receiptModalBody.innerHTML = `
      <div style="display:grid;gap:8px;margin-bottom:14px;font-size:0.9rem;background:#f8f9fa;padding:12px;border-radius:10px">
        <div>رقم الطلب: <strong class="tabular-nums">${escapeHtml(order.orderCode)}</strong></div>
        <div>طريقة التحويل: <strong>${escapeHtml(payLabel)}</strong> — محفظة المرسل: <strong class="tabular-nums">${escapeHtml(order.senderWalletPhone || '-')}</strong></div>
        <div>المبلغ المطلوب: <strong class="tabular-nums" style="color:var(--accent-green)">${formatPrice(order.grandTotal)} ج.م</strong></div>
      </div>
      ${
        safeReceipt
          ? `<div style="max-height:60vh;overflow:auto;border:1px solid #e5e7eb;border-radius:10px;padding:8px;text-align:center;background:#fafafa">
              <img src="${safeReceipt}" alt="إيصال التحويل" style="max-width:100%;height:auto;margin-inline:auto" />
            </div>
            <div style="margin-top:12px;display:flex;justify-content:flex-end">
              <a class="btn btn-primary-green btn-sm" href="${safeReceipt}" download="receipt-${escapeHtml(order.orderCode)}.png" style="text-decoration:none">تحميل صورة الإيصال</a>
            </div>`
          : `<p style="color:#dc2626;font-weight:700">لا توجد صورة إيصال صالحة لهذا الطلب.</p>`
      }`;
    el.receiptModal.classList.add('open');
  }

  el.receiptCloseBtn?.addEventListener('click', () => el.receiptModal.classList.remove('open'));

  // =========================================
  // TAB 2: ARCHIVED ORDERS
  // =========================================
  function renderArchivedOrdersTab() {
    const archived = state.orders.filter((o) => o.isArchived);
    const allSelected = archived.length > 0 && archived.every((o) => state.selectedArchiveIds.has(o.id));

    if (archived.length === 0) {
      el.chefTabPanel.innerHTML = `
        <div class="empty-state-box">
          <h3>الأرشيف فارغ</h3>
          <p>يمكنك أرشفة الطلبات المكتملة أو المرفوضة من تبويب الطلبات النشطة.</p>
        </div>`;
      return;
    }

    const rowsHtml = archived
      .map((order) => {
        const payLabel = PAYMENT_METHOD_LABELS[order.paymentMethod] || order.paymentMethod;
        const statusLabel = STATUS_LABELS[order.status] || order.status;
        const checked = state.selectedArchiveIds.has(order.id) ? 'checked' : '';
        return `
          <tr>
            <td><input type="checkbox" data-arch-check="${escapeHtml(order.id)}" ${checked} /></td>
            <td class="tabular-nums"><strong>${escapeHtml(order.orderCode)}</strong></td>
            <td>${escapeHtml(order.customerName)}<br><small class="tabular-nums" style="color:#6b7280">${escapeHtml(order.customerPhone)}</small></td>
            <td><span class="status-badge status-${escapeHtml(order.status)}">${escapeHtml(statusLabel)}</span></td>
            <td>${escapeHtml(payLabel)}${order.senderWalletPhone ? `<br><small class="tabular-nums">${escapeHtml(order.senderWalletPhone)}</small>` : ''}</td>
            <td class="tabular-nums"><strong>${formatPrice(order.grandTotal)} ج.م</strong></td>
            <td style="white-space:nowrap">${formatDateTime(order.createdAt)}</td>
            <td style="white-space:nowrap">
              <div style="display:flex;gap:6px">
                ${order.receiptImage ? `<button class="btn btn-outline-green btn-sm" type="button" data-inspect-receipt="${escapeHtml(order.id)}">الإيصال</button>` : ''}
                <button class="btn btn-outline-neutral btn-sm" type="button" data-print-order="${escapeHtml(order.id)}">طباعة</button>
                <button class="btn btn-danger btn-sm" type="button" data-delete-archive="${escapeHtml(order.id)}">حذف</button>
              </div>
            </td>
          </tr>`;
      })
      .join('');

    el.chefTabPanel.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:14px">
        <div style="display:flex;align-items:center;gap:10px">
          <label style="display:inline-flex;align-items:center;gap:6px;font-weight:700;cursor:pointer">
            <input id="arch-select-all" type="checkbox" ${allSelected ? 'checked' : ''} />
            <span>تحديد الكل</span>
          </label>
          <button id="arch-delete-selected" class="btn btn-danger btn-sm" type="button" ${state.selectedArchiveIds.size === 0 ? 'disabled' : ''}>
            حذف المحدد (<span class="tabular-nums">${state.selectedArchiveIds.size}</span>)
          </button>
        </div>
        <button id="arch-clear-all" class="btn btn-outline-neutral btn-sm" type="button" style="color:#dc2626;border-color:#fecaca">مسح كل الأرشيف نهائياً</button>
      </div>
      <div class="data-table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th></th>
              <th>كود الطلب</th>
              <th>العميل</th>
              <th>الحالة</th>
              <th>الدفع / المحفظة</th>
              <th>الإجمالي</th>
              <th>التاريخ</th>
              <th>إجراءات</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>`;

    document.getElementById('arch-select-all')?.addEventListener('change', (e) => {
      if (e.target.checked) archived.forEach((o) => state.selectedArchiveIds.add(o.id));
      else state.selectedArchiveIds.clear();
      renderArchivedOrdersTab();
    });

    el.chefTabPanel.querySelectorAll('[data-arch-check]').forEach((cb) => {
      cb.addEventListener('change', () => {
        const id = cb.getAttribute('data-arch-check');
        if (cb.checked) state.selectedArchiveIds.add(id);
        else state.selectedArchiveIds.delete(id);
        renderArchivedOrdersTab();
      });
    });

    document.getElementById('arch-delete-selected')?.addEventListener('click', () => {
      const ids = Array.from(state.selectedArchiveIds);
      openConfirmModal('حذف الطلبات المحددة', `هل أنت متأكد من حذف ${ids.length} طلب نهائياً من الأرشيف ومن سجل العملاء؟`, async () => {
        const res = await chefFetch('/api/chef/orders/bulk-delete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ids }),
        });
        if (res.ok) {
          state.selectedArchiveIds.clear();
          showToast('تم الحذف النهائي بنجاح');
          if (ordersChannel) ordersChannel.postMessage({ type: 'ORDER_UPDATED' });
          fetchChefOrders();
        }
      });
    });

    document.getElementById('arch-clear-all')?.addEventListener('click', () => {
      openConfirmModal('مسح الأرشيف بالكامل', 'هل أنت متأكد من حذف جميع الطلبات المؤرشفة نهائياً؟ لا يمكن التراجع عن هذا الإجراء.', async () => {
        const res = await chefFetch('/api/chef/orders/bulk-delete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ clearAllArchive: true }),
        });
        if (res.ok) {
          state.selectedArchiveIds.clear();
          showToast('تم مسح الأرشيف بالكامل');
          if (ordersChannel) ordersChannel.postMessage({ type: 'ORDER_UPDATED' });
          fetchChefOrders();
        }
      });
    });

    el.chefTabPanel.querySelectorAll('[data-delete-archive]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-delete-archive');
        openConfirmModal('حذف الطلب نهائياً', 'سيتم حذف هذا الطلب نهائياً من الأرشيف ومن قائمة طلبات العميل.', async () => {
          const res = await chefFetch(`/api/chef/orders/${encodeURIComponent(id)}`, { method: 'DELETE' });
          if (res.ok) {
            state.selectedArchiveIds.delete(id);
            showToast('تم حذف الطلب نهائياً');
            if (ordersChannel) ordersChannel.postMessage({ type: 'ORDER_UPDATED' });
            fetchChefOrders();
          }
        });
      });
    });

    bindOrderCardActions();
  }

  // =========================================
  // TAB 3: SALES & PROFITS ANALYTICS
  // =========================================
  function renderAnalyticsTab() {
    const data = state.analyticsData;
    const kpis = data?.kpis || {
      totalRevenue: 0,
      totalNetProfit: 0,
      profitMarginPct: 0,
      completedOrdersCount: 0,
      totalItemsSold: 0,
    };

    const periodsHtml = [
      { key: 'today', label: 'اليوم' },
      { key: '7d', label: 'آخر 7 أيام' },
      { key: '30d', label: 'آخر 30 يوم' },
    ]
      .map(
        (p) =>
          `<button class="cat-pill-btn ${state.analyticsPeriod === p.key ? 'active' : ''}" type="button" data-an-period="${p.key}">${p.label}</button>`
      )
      .join('');

    const completedRows = (data?.completedOrders || [])
      .map((o) => {
        const itemsSummary = (o.items || []).map((i) => `${escapeHtml(i.name)} (×${i.quantity})`).join('، ');
        const payLabel = PAYMENT_METHOD_LABELS[o.paymentMethod] || o.paymentMethod;
        return `
          <tr>
            <td class="tabular-nums"><strong>${escapeHtml(o.orderCode)}</strong></td>
            <td>${escapeHtml(o.customerName)}<br><small class="tabular-nums">${escapeHtml(o.customerPhone)}</small></td>
            <td>${itemsSummary}</td>
            <td>${escapeHtml(payLabel)}${o.senderWalletPhone ? `<br><small class="tabular-nums">${escapeHtml(o.senderWalletPhone)}</small>` : ''}</td>
            <td class="tabular-nums"><strong>${formatPrice(o.grandTotal)} ج.م</strong></td>
            <td style="white-space:nowrap">${formatDateTime(o.completedAt || o.updatedAt)}</td>
            <td><button class="btn btn-outline-neutral btn-sm" type="button" data-print-order="${escapeHtml(o.id)}">طباعة</button></td>
          </tr>`;
      })
      .join('');

    const logRows = data?.soldProductsLog || [];
    const totalLogQty = logRows.reduce((s, r) => s + (Number(r.quantity) || 0), 0);
    const totalLogRev = logRows.reduce((s, r) => s + (Number(r.lineTotal) || 0), 0);
    const totalLogProfit = logRows.reduce((s, r) => s + (Number(r.totalProfit) || 0), 0);

    const logRowsHtml = logRows
      .map(
        (r) => `
        <tr>
          <td><strong>${escapeHtml(r.productName)}</strong></td>
          <td>${escapeHtml(r.category)}</td>
          <td class="tabular-nums">${r.quantity}</td>
          <td class="tabular-nums">${formatPrice(r.unitPrice)} ج.م</td>
          <td class="tabular-nums">${formatPrice(r.lineTotal)} ج.م</td>
          <td class="tabular-nums">${formatPrice(r.unitProfit)} ج.م</td>
          <td class="tabular-nums" style="color:var(--accent-green);font-weight:800">${formatPrice(r.totalProfit)} ج.م</td>
          <td class="tabular-nums">${escapeHtml(r.orderCode)}</td>
          <td style="white-space:nowrap">${formatDateTime(r.saleTime)}</td>
        </tr>`
      )
      .join('');

    const subTableHtml =
      state.analyticsSubTab === 'orders'
        ? `
        <div class="data-table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>كود الطلب</th>
                <th>العميل</th>
                <th>الأصناف المباعة</th>
                <th>الدفع / المحفظة</th>
                <th>الإجمالي</th>
                <th>تاريخ الاكتمال</th>
                <th>الفاتورة</th>
              </tr>
            </thead>
            <tbody>
              ${completedRows || '<tr><td colspan="7" style="text-align:center;color:#6b7280;padding:24px">لا توجد طلبات مكتملة في هذه الفترة</td></tr>'}
            </tbody>
          </table>
        </div>`
        : `
        <div class="data-table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>اسم المنتج</th>
                <th>القسم</th>
                <th>الكمية</th>
                <th>سعر الوحدة</th>
                <th>إجمالي السطر</th>
                <th>ربح الوحدة</th>
                <th>إجمالي الربح</th>
                <th>كود الطلب</th>
                <th>وقت البيع</th>
              </tr>
            </thead>
            <tbody>
              ${logRowsHtml || '<tr><td colspan="9" style="text-align:center;color:#6b7280;padding:24px">لا توجد مبيعات منتجات في هذه الفترة</td></tr>'}
            </tbody>
            <tfoot>
              <tr>
                <td colspan="2">الإجمالي</td>
                <td class="tabular-nums">${totalLogQty}</td>
                <td>-</td>
                <td class="tabular-nums">${formatPrice(totalLogRev)} ج.م</td>
                <td>-</td>
                <td class="tabular-nums" style="color:var(--accent-green)">${formatPrice(totalLogProfit)} ج.م</td>
                <td colspan="2"></td>
              </tr>
            </tfoot>
          </table>
        </div>`;

    el.chefTabPanel.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:18px">
        <div style="display:flex;gap:8px;flex-wrap:wrap">${periodsHtml}</div>
        <button id="reset-analytics-btn" class="btn btn-outline-neutral btn-sm" type="button">تصفير نقطة بداية الإحصائيات</button>
      </div>

      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-label">إجمالي المبيعات (الطلبات المكتملة)</div>
          <div class="kpi-value tabular-nums">${formatPrice(kpis.totalRevenue)} <small>ج.م</small></div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">صافي ربح المتجر</div>
          <div class="kpi-value tabular-nums" style="color:var(--accent-green)">${formatPrice(kpis.totalNetProfit)} <small>ج.م</small></div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">نسبة هامش الربح</div>
          <div class="kpi-value tabular-nums">${kpis.profitMarginPct}%</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">عدد الطلبات المكتملة</div>
          <div class="kpi-value tabular-nums">${kpis.completedOrdersCount}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">إجمالي القطع المباعة</div>
          <div class="kpi-value tabular-nums">${kpis.totalItemsSold}</div>
        </div>
      </div>

      <div style="display:flex;gap:8px;margin-bottom:14px">
        <button class="cat-pill-btn ${state.analyticsSubTab === 'orders' ? 'active' : ''}" type="button" data-an-sub="orders">جدول الطلبات المكتملة</button>
        <button class="cat-pill-btn ${state.analyticsSubTab === 'products' ? 'active' : ''}" type="button" data-an-sub="products">سجل المنتجات المباعة</button>
      </div>

      ${subTableHtml}`;

    el.chefTabPanel.querySelectorAll('[data-an-period]').forEach((b) => {
      b.addEventListener('click', () => {
        state.analyticsPeriod = b.getAttribute('data-an-period');
        fetchAnalytics();
      });
    });

    el.chefTabPanel.querySelectorAll('[data-an-sub]').forEach((b) => {
      b.addEventListener('click', () => {
        state.analyticsSubTab = b.getAttribute('data-an-sub');
        renderAnalyticsTab();
      });
    });

    document.getElementById('reset-analytics-btn')?.addEventListener('click', () => {
      openConfirmModal('تصفير عداد الإحصائيات', 'سيتم بدء حساب المبيعات والأرباح من هذه اللحظة فصاعداً دون حذف الطلبات.', async () => {
        const res = await chefFetch('/api/chef/sales-profits/reset', { method: 'POST' });
        if (res.ok) {
          showToast('تم تصفير نقطة البداية للإحصائيات');
          fetchAnalytics();
        }
      });
    });

    bindOrderCardActions();
  }

  // =========================================
  // TAB 4: STORE SETTINGS & CATALOG PREVIEW
  // =========================================
  function renderSettingsTab() {
    const s = state.settings || {
      isOpen: true,
      openTime: '09:00',
      closeTime: '23:30',
      customerNote: '',
      deliveryFee: 20,
      supportPhone: '0 12 74211223',
      transferNumber: '01274211223',
      heroImageUrl: '',
    };

    const catalogRows = (state.catalog.products || [])
      .map((p) => {
        const thumb = safeHttpUrl(p.primaryImage) || safeHttpUrl(p.categoryLogo) || DEFAULT_LOGO;
        return `
          <tr>
            <td><img src="${escapeHtml(thumb)}" alt="" style="width:44px;height:44px;object-fit:contain;border-radius:8px;background:#f5f6f7" referrerpolicy="no-referrer" /></td>
            <td><strong>${escapeHtml(p.name)}</strong></td>
            <td>${escapeHtml(p.category)}</td>
            <td class="tabular-nums"><strong>${formatPrice(p.price)} ج.م</strong></td>
            <td style="max-width:300px;color:#6b7280">${escapeHtml(p.description || '-')}</td>
          </tr>`;
      })
      .join('');

    el.chefTabPanel.innerHTML = `
      <div class="chef-order-card" style="margin-bottom:24px">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
          <h2 style="margin:0;font-size:1.15rem;font-weight:900">التحكم في المتجر ورسوم التوصيل</h2>
          <span class="status-badge ${s.isOpen !== false ? 'status-finished' : 'status-rejected'}">
            ${s.isOpen !== false ? 'المتجر مفتوح الآن' : 'المتجر مغلق حالياً'}
          </span>
        </div>

        <form id="store-settings-form" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:14px;margin-top:8px">
          <div class="form-group" style="margin:0">
            <label class="form-label" for="set-is-open">حالة المتجر</label>
            <select id="set-is-open" class="form-control">
              <option value="true" ${s.isOpen !== false ? 'selected' : ''}>مفتوح (يستقبل الطلبات)</option>
              <option value="false" ${s.isOpen === false ? 'selected' : ''}>مغلق مؤقتاً</option>
            </select>
          </div>
          <div class="form-group" style="margin:0">
            <label class="form-label" for="set-open-time">ميعاد الفتح</label>
            <input id="set-open-time" class="form-control" type="text" value="${escapeHtml(s.openTime || '09:00')}" />
          </div>
          <div class="form-group" style="margin:0">
            <label class="form-label" for="set-close-time">ميعاد الإغلاق</label>
            <input id="set-close-time" class="form-control" type="text" value="${escapeHtml(s.closeTime || '23:30')}" />
          </div>
          <div class="form-group" style="margin:0">
            <label class="form-label" for="set-delivery-fee">رسوم التوصيل للمنزل (ج.م)</label>
            <input id="set-delivery-fee" class="form-control tabular-nums" type="number" min="0" step="0.5" value="${Number(s.deliveryFee || 0)}" />
          </div>
          <div class="form-group" style="margin:0">
            <label class="form-label" for="set-support-phone">رقم خدمة العملاء</label>
            <input id="set-support-phone" class="form-control" type="text" value="${escapeHtml(s.supportPhone || '0 12 74211223')}" />
          </div>
          <div class="form-group" style="margin:0">
            <label class="form-label" for="set-transfer-number">رقم التحويل الإلكتروني الموحد</label>
            <input id="set-transfer-number" class="form-control" type="text" value="${escapeHtml(s.transferNumber || '01274211223')}" />
          </div>
          <div class="form-group" style="grid-column:1 / -1;margin:0">
            <label class="form-label" for="set-customer-note">رسالة للعملاء (تظهر في الشريط السفلي أو عند الإغلاق)</label>
            <textarea id="set-customer-note" class="form-control" rows="2">${escapeHtml(s.customerNote || '')}</textarea>
          </div>
          <div style="grid-column:1 / -1;display:flex;justify-content:flex-end">
            <button id="save-settings-btn" class="btn btn-primary-green" type="submit">حفظ الإعدادات وتطبيقها فوراً</button>
          </div>
        </form>
      </div>

      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:12px;flex-wrap:wrap">
        <h2 style="margin:0;font-size:1.15rem;font-weight:900">معاينة الكتالوج المتزامن (${state.catalog.products.length} منتج)</h2>
        <button id="chef-refresh-sheets-btn" class="btn btn-outline-green btn-sm" type="button">تحديث من Google Sheets</button>
      </div>

      <div class="data-table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>الصورة</th>
              <th>المنتج</th>
              <th>القسم</th>
              <th>السعر</th>
              <th>الوصف</th>
            </tr>
          </thead>
          <tbody>
            ${catalogRows || '<tr><td colspan="5" style="text-align:center;color:#6b7280;padding:24px">لا توجد منتجات متزامنة حالياً</td></tr>'}
          </tbody>
        </table>
      </div>`;

    const formEl = document.getElementById('store-settings-form');
    formEl?.querySelectorAll('input, textarea, select').forEach((input) => {
      input.addEventListener('input', () => {
        state.settingsDirty = true;
      });
      input.addEventListener('change', () => {
        state.settingsDirty = true;
      });
    });

    formEl?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const payload = {
        isOpen: document.getElementById('set-is-open').value === 'true',
        openTime: document.getElementById('set-open-time').value.trim(),
        closeTime: document.getElementById('set-close-time').value.trim(),
        deliveryFee: Number(document.getElementById('set-delivery-fee').value || 0),
        supportPhone: document.getElementById('set-support-phone').value.trim(),
        transferNumber: document.getElementById('set-transfer-number').value.trim(),
        customerNote: document.getElementById('set-customer-note').value.trim(),
      };
      try {
        const res = await chefFetch('/api/chef/settings', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'تعذر حفظ الإعدادات');
        state.settings = data.settings;
        state.settingsDirty = false;
        showToast('تم حفظ وتحديث إعدادات المتجر بنجاح ✓');
        if (ordersChannel) ordersChannel.postMessage({ type: 'SETTINGS_UPDATED' });
        fetchChefSettings();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    document.getElementById('chef-refresh-sheets-btn')?.addEventListener('click', () => fetchChefCatalog(true));
  }

  // =========================================
  // 80MM THERMAL RECEIPT PRINTING
  // =========================================
  function printThermalReceipt(order) {
    const payLabel = PAYMENT_METHOD_LABELS[order.paymentMethod] || order.paymentMethod;
    const supportPhone = state.settings?.supportPhone || '0 12 74211223';
    const itemsHtml = (order.items || [])
      .map(
        (it) => `
        <tr>
          <td style="padding:3px 0;text-align:right">${escapeHtml(it.name)}</td>
          <td style="padding:3px 4px;text-align:center" class="tabular-nums">${it.quantity}</td>
          <td style="padding:3px 0;text-align:left" class="tabular-nums">${formatPrice(it.lineTotal)}</td>
        </tr>`
      )
      .join('');

    el.printableReceiptContainer.innerHTML = `
      <div style="text-align:center;border-bottom:1px dashed #000;padding-bottom:6px;margin-bottom:6px">
        <div style="font-size:15px;font-weight:900">سوبرماركت بيبو — Bebo Market</div>
        <div style="font-size:11px">كل إحتياجك في مكان واحد</div>
        <div style="font-size:12px;font-weight:800;margin-top:4px">فاتورة رقم: ${escapeHtml(order.orderCode)}</div>
        <div style="font-size:10px">${formatDateTime(order.createdAt)}</div>
      </div>
      <div style="border-bottom:1px dashed #000;padding-bottom:6px;margin-bottom:6px;font-size:11px">
        <div>العميل: <strong>${escapeHtml(order.customerName)}</strong></div>
        <div>الهاتف: <strong>${escapeHtml(order.customerPhone)}</strong></div>
        <div>العنوان: ${escapeHtml(order.deliveryAddress)}</div>
        ${order.deliveryNotes ? `<div>ملاحظات: ${escapeHtml(order.deliveryNotes)}</div>` : ''}
        <div>الدفع: ${escapeHtml(payLabel)}${order.senderWalletPhone ? ` (${escapeHtml(order.senderWalletPhone)})` : ''}</div>
      </div>
      <table style="width:100%;border-collapse:collapse;font-size:11px;border-bottom:1px dashed #000;margin-bottom:6px">
        <thead>
          <tr style="border-bottom:1px solid #000">
            <th style="text-align:right;padding-bottom:3px">الصنف</th>
            <th style="text-align:center;padding-bottom:3px">الكمية</th>
            <th style="text-align:left;padding-bottom:3px">الإجمالي</th>
          </tr>
        </thead>
        <tbody>${itemsHtml}</tbody>
      </table>
      <div style="font-size:11px;border-bottom:1px dashed #000;padding-bottom:6px;margin-bottom:6px">
        <div style="display:flex;justify-content:space-between"><span>المجموع الفرعي:</span><span>${formatPrice(order.subtotal)} ج.م</span></div>
        <div style="display:flex;justify-content:space-between"><span>رسوم التوصيل:</span><span>${formatPrice(order.deliveryFee)} ج.م</span></div>
        <div style="display:flex;justify-content:space-between;font-size:13px;font-weight:900;margin-top:4px"><span>الإجمالي النهائي:</span><span>${formatPrice(order.grandTotal)} ج.م</span></div>
      </div>
      <div style="text-align:center;font-size:10px">
        <div>خدمة العملاء والشكاوى: ${escapeHtml(supportPhone)}</div>
        <div style="margin-top:2px">شكراً لتسوقكم من سوبرماركت بيبو</div>
      </div>`;

    window.print();
  }

  // =========================================
  // CONFIRMATION MODAL
  // =========================================
  function openConfirmModal(title, message, onConfirm) {
    el.confirmModalTitle.textContent = title;
    el.confirmModalMessage.textContent = message;
    state.confirmCallback = onConfirm;
    el.confirmModal.classList.add('open');
  }

  el.confirmCloseBtn?.addEventListener('click', () => el.confirmModal.classList.remove('open'));
  el.confirmCancelBtn?.addEventListener('click', () => el.confirmModal.classList.remove('open'));
  el.confirmOkBtn?.addEventListener('click', async () => {
    const cb = state.confirmCallback;
    el.confirmModal.classList.remove('open');
    state.confirmCallback = null;
    if (cb) await cb();
  });

  if (ordersChannel) {
    ordersChannel.onmessage = () => {
      if (state.authenticated) {
        fetchChefOrders();
        fetchAnalytics();
      }
    };
  }

  // Initialize Chef Dashboard
  checkAuthStatus();
  setInterval(() => {
    if (state.authenticated) {
      fetchChefOrders();
      fetchChefSettings();
    }
  }, 4000);
})();

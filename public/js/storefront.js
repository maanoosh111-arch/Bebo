(function () {
  const {
    DEFAULT_LOGO,
    PAYMENT_METHOD_LABELS,
    STATUS_LABELS,
    escapeHtml,
    safeHttpUrl,
    formatPrice,
    formatDateTime,
    normalizeWhatsappNumber,
    showToast,
    copyText,
    createOrderChannel,
  } = window.BeboShared;

  const CART_STORAGE_KEY = 'bebo_market_cart_v1';
  const RECENT_ORDERS_KEY = 'bebo_recent_order_codes_v1';
  const MAX_RECEIPT_BYTES = 8 * 1024 * 1024;

  const state = {
    settings: {
      isOpen: true,
      openTime: '09:00',
      closeTime: '23:30',
      customerNote: '',
      deliveryFee: 20,
      supportPhone: '0 12 74211223',
      transferNumber: '01274211223',
      heroImageUrl: '',
    },
    categories: [],
    products: [],
    catalogLoaded: false,
    catalogEmpty: false,
    viewMode: 'categories', // 'categories' | 'products'
    selectedCategory: '__ALL__',
    searchQuery: '',
    cart: loadCart(),
    drawerStep: 'cart', // 'cart' | 'checkout' | 'success'
    selectedPayment: 'vodafone_cash',
    checkoutForm: {
      customerName: '',
      customerPhone: '',
      deliveryAddress: '',
      deliveryNotes: '',
      senderWalletPhone: '',
      receiptImage: '',
    },
    lastPlacedOrder: null,
    activeProduct: null,
    pdpQty: 1,
    pdpImageIndex: 0,
    cardImageIndex: {}, // { productId: index }
    orders: [],
    recentOrderCodes: loadRecentOrderCodes(),
    ordersModalOpen: false,
    submittingOrder: false,
  };

  const ordersChannel = createOrderChannel();

  // DOM References
  const el = {
    closedAlertBanner: document.getElementById('closed-alert-banner'),
    storeClosedSection: document.getElementById('store-closed-section'),
    closedOpenTime: document.getElementById('closed-open-time'),
    closedCloseTime: document.getElementById('closed-close-time'),
    closedAdminNote: document.getElementById('closed-admin-note'),
    categoryPillsBar: document.getElementById('category-pills-bar'),
    categoryPillsScroll: document.getElementById('category-pills-scroll'),
    catalogMainSection: document.getElementById('catalog-main-section'),
    catalogHeaderRow: document.getElementById('catalog-header-row'),
    activeCatLogoPreview: document.getElementById('active-cat-logo-preview'),
    catalogSectionTitle: document.getElementById('catalog-section-title'),
    catalogSectionCount: document.getElementById('catalog-section-count'),
    backToCategoriesBtn: document.getElementById('back-to-categories-btn'),
    catalogContent: document.getElementById('catalog-content'),
    searchInput: document.getElementById('catalog-search-input'),
    searchClearBtn: document.getElementById('search-clear-btn'),
    searchSubmitBtn: document.getElementById('search-submit-btn'),
    brandResetBtn: document.getElementById('brand-reset-btn'),
    headerBrandLogo: document.getElementById('header-brand-logo'),
    headerBrandFallback: document.getElementById('header-brand-fallback'),
    heroBackdropLayer: document.getElementById('hero-backdrop-layer'),
    heroShopNowBtn: document.getElementById('hero-shop-now-btn'),
    refreshCatalogBtn: document.getElementById('refresh-catalog-btn'),
    headerCartBadge: document.getElementById('header-cart-badge'),
    headerCartTotal: document.getElementById('header-cart-total'),
    openCartBtn: document.getElementById('open-cart-btn'),
    myOrdersBtn: document.getElementById('my-orders-btn'),
    pdpModal: document.getElementById('pdp-modal'),
    pdpTitle: document.getElementById('pdp-title'),
    pdpBody: document.getElementById('pdp-body'),
    pdpCloseBtn: document.getElementById('pdp-close-btn'),
    ordersModal: document.getElementById('orders-modal'),
    ordersModalBody: document.getElementById('orders-modal-body'),
    ordersCloseBtn: document.getElementById('orders-close-btn'),
    cartDrawer: document.getElementById('cart-drawer'),
    drawerTitle: document.getElementById('drawer-title'),
    drawerBody: document.getElementById('drawer-body'),
    drawerFooter: document.getElementById('drawer-footer'),
    drawerCloseBtn: document.getElementById('drawer-close-btn'),
    footerDeliveryTag: document.getElementById('footer-delivery-tag'),
    footerHoursText: document.getElementById('footer-hours-text'),
    footerStoreNote: document.getElementById('footer-store-note'),
    footerSupportPhone: document.getElementById('footer-support-phone'),
    footerCopyPhoneBtn: document.getElementById('footer-copy-phone-btn'),
    footerWhatsappLink: document.getElementById('footer-whatsapp-link'),
  };

  function loadCart() {
    try {
      const raw = localStorage.getItem(CART_STORAGE_KEY);
      const parsed = JSON.parse(raw || '[]');
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function saveCart() {
    try {
      localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(state.cart));
    } catch {
      // Ignore storage quota errors
    }
    updateCartHeaderBadge();
  }

  function loadRecentOrderCodes() {
    try {
      const raw = localStorage.getItem(RECENT_ORDERS_KEY);
      const parsed = JSON.parse(raw || '[]');
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function rememberOrderCode(code) {
    if (!code) return;
    if (!state.recentOrderCodes.includes(code)) {
      state.recentOrderCodes.unshift(code);
      state.recentOrderCodes = state.recentOrderCodes.slice(0, 20);
      try {
        localStorage.setItem(RECENT_ORDERS_KEY, JSON.stringify(state.recentOrderCodes));
      } catch {
        // Ignore
      }
    }
  }

  function getCartSubtotal() {
    return Number(
      state.cart.reduce((sum, item) => sum + Number(item.unitPrice || 0) * Number(item.quantity || 0), 0).toFixed(2)
    );
  }

  function getCartCount() {
    return state.cart.reduce((sum, item) => sum + Number(item.quantity || 0), 0);
  }

  function updateCartHeaderBadge() {
    if (el.headerCartBadge) el.headerCartBadge.textContent = String(getCartCount());
    if (el.headerCartTotal) el.headerCartTotal.textContent = `${formatPrice(getCartSubtotal())} ج.م`;
  }

  // =========================================
  // SETTINGS & STORE STATUS POLLING (5s)
  // =========================================
  async function fetchSettings() {
    try {
      const res = await fetch('/api/settings');
      if (!res.ok) return;
      const data = await res.json();
      state.settings = { ...state.settings, ...data };
      applySettingsToUI();
    } catch {
      // Silent network retry on next poll
    }
  }

  function applySettingsToUI() {
    const s = state.settings;
    const isOpen = s.isOpen !== false;

    if (!isOpen) {
      el.closedAlertBanner.textContent = `تنبيه: المتجر مغلق حالياً — يفتح في تمام الساعة ${s.openTime || '09:00'}`;
      el.closedAlertBanner.classList.add('visible');
      el.storeClosedSection.style.display = 'block';
      el.closedOpenTime.textContent = s.openTime || '09:00';
      el.closedCloseTime.textContent = s.closeTime || '23:30';
      el.closedAdminNote.textContent = s.customerNote || '';
      el.categoryPillsBar.style.display = 'none';
      el.catalogMainSection.style.display = 'none';
    } else {
      el.closedAlertBanner.classList.remove('visible');
      el.storeClosedSection.style.display = 'none';
      el.categoryPillsBar.style.display = 'block';
      el.catalogMainSection.style.display = 'block';
    }

    // Hero custom image if configured
    const safeHero = safeHttpUrl(s.heroImageUrl);
    if (safeHero) {
      const existingHeroImg = el.heroBackdropLayer.querySelector('img.hero-custom-img');
      if (existingHeroImg) {
        if (existingHeroImg.src !== safeHero) existingHeroImg.src = safeHero;
      } else {
        const img = document.createElement('img');
        img.className = 'hero-custom-img';
        img.src = safeHero;
        img.alt = 'بيبو ماركت';
        img.referrerPolicy = 'no-referrer';
        el.heroBackdropLayer.innerHTML = '';
        el.heroBackdropLayer.appendChild(img);
      }
    }

    // Footer live updates
    const fee = Number(s.deliveryFee || 0);
    el.footerDeliveryTag.textContent = fee > 0 ? `التوصيل: ${formatPrice(fee)} ج.م` : 'توصيل مجاني';
    el.footerHoursText.textContent = `مواعيد العمل يومياً: ${s.openTime || '09:00'} - ${s.closeTime || '23:30'}`;
    el.footerStoreNote.textContent = s.customerNote || 'توصيل سريع لجميع الطلبات';
    const supportPhone = s.supportPhone || '0 12 74211223';
    el.footerSupportPhone.textContent = supportPhone;
    el.footerWhatsappLink.href = `https://wa.me/${normalizeWhatsappNumber(supportPhone)}`;

    // If drawer is open on cart/checkout, refresh invoice amounts cleanly
    if (el.cartDrawer.classList.contains('open') && state.drawerStep !== 'success') {
      renderCartDrawer();
    }
  }

  // =========================================
  // CATALOG FETCH & RENDERING
  // =========================================
  async function fetchCatalog(fresh = false) {
    try {
      if (fresh && el.refreshCatalogBtn) {
        el.refreshCatalogBtn.disabled = true;
      }
      const url = fresh ? '/api/products?fresh=1' : '/api/products';
      const res = await fetch(url);
      if (!res.ok) throw new Error('Catalog request failed');
      const data = await res.json();
      state.categories = Array.isArray(data.categories) ? data.categories : [];
      state.products = Array.isArray(data.products) ? data.products : [];
      state.catalogEmpty = Boolean(data.empty) || state.products.length === 0;
      state.catalogLoaded = true;
      renderCategoryPills();
      renderCatalogView();
      checkInitialProductSlug();
      if (fresh) showToast('تم تحديث الكتالوج من Google Sheets');
    } catch {
      if (!state.catalogLoaded) {
        el.catalogContent.innerHTML = `
          <div class="empty-state-box">
            <h3>تعذر تحميل المنتجات حالياً</h3>
            <p>يرجى التحقق من الاتصال وإعادة المحاولة.</p>
            <button id="retry-catalog-btn" class="btn btn-primary-green" type="button">إعادة المحاولة</button>
          </div>`;
        const retryBtn = document.getElementById('retry-catalog-btn');
        if (retryBtn) retryBtn.addEventListener('click', () => fetchCatalog(true));
      } else {
        showToast('تعذر تحديث الكتالوج الآن', 'error');
      }
    } finally {
      if (el.refreshCatalogBtn) el.refreshCatalogBtn.disabled = false;
    }
  }

  function renderCategoryPills() {
    const pills = [];
    const isCatsView = state.viewMode === 'categories' && !state.searchQuery;
    pills.push(
      `<button class="cat-pill-btn ${isCatsView ? 'active' : ''}" type="button" data-cat-pill="__CATEGORIES__">الأقسام</button>`
    );
    const isAllProducts = state.viewMode === 'products' && state.selectedCategory === '__ALL__' && !state.searchQuery;
    pills.push(
      `<button class="cat-pill-btn ${isAllProducts ? 'active' : ''}" type="button" data-cat-pill="__ALL__">جميع المنتجات</button>`
    );

    for (const cat of state.categories) {
      const isActive = state.viewMode === 'products' && state.selectedCategory === cat.name && !state.searchQuery;
      pills.push(
        `<button class="cat-pill-btn ${isActive ? 'active' : ''}" type="button" data-cat-pill="${escapeHtml(cat.name)}">${escapeHtml(cat.name)}</button>`
      );
    }

    el.categoryPillsScroll.innerHTML = pills.join('');
    el.categoryPillsScroll.querySelectorAll('.cat-pill-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = btn.getAttribute('data-cat-pill');
        state.searchQuery = '';
        el.searchInput.value = '';
        el.searchClearBtn.classList.remove('visible');
        if (target === '__CATEGORIES__') {
          state.viewMode = 'categories';
          state.selectedCategory = '__ALL__';
        } else {
          state.viewMode = 'products';
          state.selectedCategory = target;
        }
        renderCategoryPills();
        renderCatalogView();
      });
    });
  }

  function getFilteredProducts() {
    const q = state.searchQuery.trim().toLowerCase();
    return state.products.filter((p) => {
      if (q) {
        const hay = `${p.name} ${p.category} ${p.description}`.toLowerCase();
        return hay.includes(q);
      }
      if (state.selectedCategory !== '__ALL__') {
        return p.category === state.selectedCategory;
      }
      return true;
    });
  }

  function renderCatalogView() {
    if (state.catalogEmpty) {
      el.catalogHeaderRow.style.display = 'none';
      el.catalogContent.innerHTML = `
        <div class="empty-state-box">
          <h3>الكتالوج فارغ حالياً</h3>
          <p>لم يتم العثور على منتجات في جدول البيانات المتصل.</p>
          <button id="empty-refresh-btn" class="btn btn-primary-green" type="button">تحديث الكتالوج</button>
        </div>`;
      const btn = document.getElementById('empty-refresh-btn');
      if (btn) btn.addEventListener('click', () => fetchCatalog(true));
      return;
    }

    const hasSearch = state.searchQuery.trim().length > 0;
    if (state.viewMode === 'categories' && !hasSearch) {
      renderCategoriesShowcase();
      return;
    }

    renderProductsGrid();
  }

  function renderCategoriesShowcase() {
    el.catalogHeaderRow.style.display = 'none';
    const cardsHtml = state.categories
      .map((cat) => {
        const safeLogo = safeHttpUrl(cat.logo);
        const mediaHtml = safeLogo
          ? `<img class="category-card-img" src="${escapeHtml(safeLogo)}" alt="${escapeHtml(cat.name)}" loading="lazy" referrerpolicy="no-referrer" />`
          : `<div class="product-fallback"><img src="${escapeHtml(DEFAULT_LOGO)}" alt="${escapeHtml(cat.name)}" referrerpolicy="no-referrer" /></div>`;
        return `
          <button class="category-card" type="button" data-category-name="${escapeHtml(cat.name)}">
            <div class="category-card-img-wrap">${mediaHtml}</div>
            <div>
              <h3 class="category-card-title">${escapeHtml(cat.name)}</h3>
              <div class="category-card-count tabular-nums">${cat.productCount} منتج</div>
            </div>
          </button>`;
      })
      .join('');

    el.catalogContent.innerHTML = `<div class="categories-grid">${cardsHtml}</div>`;
    el.catalogContent.querySelectorAll('.category-card').forEach((card) => {
      card.addEventListener('click', () => {
        const catName = card.getAttribute('data-category-name');
        state.viewMode = 'products';
        state.selectedCategory = catName;
        renderCategoryPills();
        renderCatalogView();
        el.categoryPillsBar.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    });
  }

  function getProductImageList(product) {
    if (Array.isArray(product.images) && product.images.length > 0) {
      return product.images.map(safeHttpUrl).filter(Boolean);
    }
    return [];
  }

  function renderProductsGrid() {
    const filtered = getFilteredProducts();
    const hasSearch = state.searchQuery.trim().length > 0;

    el.catalogHeaderRow.style.display = 'flex';
    el.backToCategoriesBtn.style.display = 'inline-flex';

    if (hasSearch) {
      el.catalogSectionTitle.textContent = `نتائج البحث: "${state.searchQuery.trim()}"`;
      el.activeCatLogoPreview.style.display = 'none';
    } else if (state.selectedCategory === '__ALL__') {
      el.catalogSectionTitle.textContent = 'جميع المنتجات';
      el.activeCatLogoPreview.style.display = 'none';
    } else {
      el.catalogSectionTitle.textContent = state.selectedCategory;
      const catObj = state.categories.find((c) => c.name === state.selectedCategory);
      const safeCatLogo = safeHttpUrl(catObj?.logo);
      if (safeCatLogo) {
        el.activeCatLogoPreview.src = safeCatLogo;
        el.activeCatLogoPreview.alt = state.selectedCategory;
        el.activeCatLogoPreview.style.display = 'block';
      } else {
        el.activeCatLogoPreview.style.display = 'none';
      }
    }
    el.catalogSectionCount.textContent = `${filtered.length} منتج متاح`;

    if (filtered.length === 0) {
      el.catalogContent.innerHTML = `
        <div class="empty-state-box">
          <h3>لا توجد منتجات مطابقة</h3>
          <p>جرب كلمة بحث أخرى أو عد إلى عرض الأقسام.</p>
          <button id="reset-filter-empty-btn" class="btn btn-primary-green" type="button">عرض جميع الأقسام</button>
        </div>`;
      const resetBtn = document.getElementById('reset-filter-empty-btn');
      if (resetBtn) {
        resetBtn.addEventListener('click', resetToHomeCategories);
      }
      return;
    }

    const cardsHtml = filtered
      .map((product) => {
        const imgs = getProductImageList(product);
        const activeIdx = state.cardImageIndex[product.id] || 0;
        const currentImg = imgs[activeIdx] || '';
        const fallbackLogo = safeHttpUrl(product.categoryLogo) || DEFAULT_LOGO;

        const mediaHtml = currentImg
          ? `<img class="product-card-img" src="${escapeHtml(currentImg)}" alt="${escapeHtml(product.name)}" loading="lazy" referrerpolicy="no-referrer" data-fallback-src="${escapeHtml(fallbackLogo)}" />`
          : `<div class="product-fallback"><img src="${escapeHtml(fallbackLogo)}" alt="${escapeHtml(product.name)}" loading="lazy" referrerpolicy="no-referrer" /></div>`;

        const carouselControls =
          imgs.length > 1
            ? `
              <button class="carousel-arrow prev" type="button" data-card-nav="prev" data-pid="${escapeHtml(product.id)}" aria-label="الصورة السابقة">›</button>
              <button class="carousel-arrow next" type="button" data-card-nav="next" data-pid="${escapeHtml(product.id)}" aria-label="الصورة التالية">‹</button>
              <div class="carousel-dots">
                ${imgs
                  .map(
                    (_, idx) =>
                      `<button class="carousel-dot ${idx === activeIdx ? 'active' : ''}" type="button" data-card-dot="${idx}" data-pid="${escapeHtml(product.id)}" aria-label="صورة ${idx + 1}"></button>`
                  )
                  .join('')}
              </div>`
            : '';

        return `
          <article class="product-card" data-product-id="${escapeHtml(product.id)}">
            <div class="product-media" data-swipe-pid="${escapeHtml(product.id)}">
              ${mediaHtml}
              ${carouselControls}
            </div>
            <div class="product-body">
              <div class="product-cat-text">${escapeHtml(product.category)}</div>
              <h3 class="product-title">${escapeHtml(product.name)}</h3>
              <p class="product-desc">${escapeHtml(product.description || 'منتج طازج بجودة مضمونة من بيبو ماركت')}</p>
              <div class="product-price-row">
                <span class="product-price-val tabular-nums">${formatPrice(product.price)}</span>
                <span class="product-price-currency">ج.م</span>
              </div>
              <div class="product-actions">
                <button class="btn btn-primary-red btn-buy-now" type="button" data-buy-pid="${escapeHtml(product.id)}">شراء الآن</button>
                <button class="btn btn-outline-green btn-add-cart" type="button" data-add-pid="${escapeHtml(product.id)}">أضف +</button>
              </div>
            </div>
          </article>`;
      })
      .join('');

    el.catalogContent.innerHTML = `<div class="products-grid">${cardsHtml}</div>`;
    bindProductCardEvents();
  }

  function bindProductCardEvents() {
    el.catalogContent.querySelectorAll('.product-card-img').forEach((img) => {
      img.addEventListener('error', () => {
        const fb = img.getAttribute('data-fallback-src') || DEFAULT_LOGO;
        const parent = img.parentElement;
        if (parent) {
          const fallbackDiv = document.createElement('div');
          fallbackDiv.className = 'product-fallback';
          const fbImg = document.createElement('img');
          fbImg.src = fb;
          fbImg.alt = img.alt || 'صورة المنتج';
          fbImg.referrerPolicy = 'no-referrer';
          fallbackDiv.appendChild(fbImg);
          img.replaceWith(fallbackDiv);
        }
      });
    });

    el.catalogContent.querySelectorAll('[data-card-nav]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const pid = btn.getAttribute('data-pid');
        const dir = btn.getAttribute('data-card-nav');
        stepCardCarousel(pid, dir === 'next' ? 1 : -1);
      });
    });

    el.catalogContent.querySelectorAll('[data-card-dot]').forEach((dot) => {
      dot.addEventListener('click', (e) => {
        e.stopPropagation();
        const pid = dot.getAttribute('data-pid');
        const idx = Number(dot.getAttribute('data-card-dot')) || 0;
        state.cardImageIndex[pid] = idx;
        renderProductsGrid();
      });
    });

    el.catalogContent.querySelectorAll('[data-swipe-pid]').forEach((mediaEl) => {
      let startX = 0;
      mediaEl.addEventListener(
        'touchstart',
        (e) => {
          startX = e.touches[0]?.clientX || 0;
        },
        { passive: true }
      );
      mediaEl.addEventListener(
        'touchend',
        (e) => {
          const endX = e.changedTouches[0]?.clientX || 0;
          const diff = endX - startX;
          if (Math.abs(diff) > 35) {
            const pid = mediaEl.getAttribute('data-swipe-pid');
            stepCardCarousel(pid, diff > 0 ? -1 : 1);
          }
        },
        { passive: true }
      );
    });

    el.catalogContent.querySelectorAll('[data-add-pid]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const pid = btn.getAttribute('data-add-pid');
        const product = state.products.find((p) => p.id === pid);
        if (!product) return;
        addToCart(product, 1);
        btn.textContent = 'تمت الإضافة ✓';
        btn.classList.remove('btn-outline-green');
        btn.classList.add('btn-primary-green');
        setTimeout(() => {
          btn.textContent = 'أضف +';
          btn.classList.add('btn-outline-green');
          btn.classList.remove('btn-primary-green');
        }, 1200);
      });
    });

    el.catalogContent.querySelectorAll('[data-buy-pid]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const pid = btn.getAttribute('data-buy-pid');
        const product = state.products.find((p) => p.id === pid);
        if (!product) return;
        addToCart(product, 1);
        openCartDrawer('checkout');
      });
    });

    el.catalogContent.querySelectorAll('.product-card').forEach((card) => {
      card.addEventListener('click', () => {
        const pid = card.getAttribute('data-product-id');
        const product = state.products.find((p) => p.id === pid);
        if (product) openProductModal(product, true);
      });
    });
  }

  function stepCardCarousel(pid, delta) {
    const product = state.products.find((p) => p.id === pid);
    if (!product) return;
    const imgs = getProductImageList(product);
    if (imgs.length <= 1) return;
    const cur = state.cardImageIndex[pid] || 0;
    state.cardImageIndex[pid] = (cur + delta + imgs.length) % imgs.length;
    renderProductsGrid();
  }

  // =========================================
  // PRODUCT DETAIL MODAL & URL SLUGS
  // =========================================
  function openProductModal(product, pushHistory = true) {
    state.activeProduct = product;
    state.pdpQty = 1;
    state.pdpImageIndex = 0;

    if (pushHistory && product.slug) {
      const targetPath = `/${encodeURIComponent(product.slug)}`;
      if (window.location.pathname !== targetPath) {
        window.history.pushState({ slug: product.slug }, '', targetPath);
      }
    }

    renderProductModal();
    el.pdpModal.classList.add('open');
  }

  function closeProductModal(pushRootHistory = true) {
    el.pdpModal.classList.remove('open');
    state.activeProduct = null;
    if (pushRootHistory && window.location.pathname !== '/') {
      window.history.pushState({}, '', '/');
    }
  }

  function renderProductModal() {
    const p = state.activeProduct;
    if (!p) return;

    const imgs = getProductImageList(p);
    const fallbackLogo = safeHttpUrl(p.categoryLogo) || DEFAULT_LOGO;
    const currentImg = imgs[state.pdpImageIndex] || '';
    const shareUrl = `${window.location.origin}/${encodeURIComponent(p.slug)}`;
    const lineTotal = Number((p.price * state.pdpQty).toFixed(2));

    el.pdpTitle.textContent = p.name;

    const galleryMain = currentImg
      ? `<img id="pdp-active-img" src="${escapeHtml(currentImg)}" alt="${escapeHtml(p.name)}" referrerpolicy="no-referrer" />`
      : `<div class="product-fallback"><img src="${escapeHtml(fallbackLogo)}" alt="${escapeHtml(p.name)}" referrerpolicy="no-referrer" /></div>`;

    const thumbsHtml =
      imgs.length > 1
        ? `<div class="pdp-thumbs">
            ${imgs
              .map(
                (src, idx) =>
                  `<button class="pdp-thumb-btn ${idx === state.pdpImageIndex ? 'active' : ''}" type="button" data-pdp-thumb="${idx}">
                    <img src="${escapeHtml(src)}" alt="" referrerpolicy="no-referrer" />
                  </button>`
              )
              .join('')}
          </div>`
        : '';

    const navArrows =
      imgs.length > 1
        ? `<button class="carousel-arrow prev" id="pdp-prev-img" type="button" style="opacity:1">›</button>
           <button class="carousel-arrow next" id="pdp-next-img" type="button" style="opacity:1">‹</button>`
        : '';

    el.pdpBody.innerHTML = `
      <div class="pdp-grid">
        <div>
          <div class="pdp-main-img-box">
            ${galleryMain}
            ${navArrows}
          </div>
          ${thumbsHtml}
        </div>
        <div>
          <div class="product-cat-text">${escapeHtml(p.category)}</div>
          <h3 style="margin:0 0 8px;font-size:1.3rem;font-weight:900">${escapeHtml(p.name)}</h3>
          <p style="margin:0 0 14px;color:#4b5563;font-size:0.95rem">${escapeHtml(p.description || 'منتج طازج بجودة مضمونة من بيبو ماركت')}</p>

          <div style="display:flex;align-items:baseline;gap:8px;margin-bottom:10px">
            <span style="font-size:0.9rem;color:#6b7280">سعر الوحدة:</span>
            <strong class="tabular-nums" style="font-size:1.35rem;color:var(--accent-green)">${formatPrice(p.price)} ج.م</strong>
          </div>

          <div class="pdp-qty-row">
            <span style="font-weight:700;font-size:0.9rem">الكمية:</span>
            <div class="qty-stepper">
              <button id="pdp-qty-dec" type="button">-</button>
              <span id="pdp-qty-val" class="tabular-nums">${state.pdpQty}</span>
              <button id="pdp-qty-inc" type="button">+</button>
            </div>
            <div style="margin-right:auto;font-weight:800">
              الإجمالي: <span id="pdp-line-total" class="tabular-nums" style="color:var(--accent-green)">${formatPrice(lineTotal)} ج.م</span>
            </div>
          </div>

          <div class="product-actions" style="margin-top:16px">
            <button id="pdp-buy-now-btn" class="btn btn-primary-red" type="button">شراء الآن</button>
            <button id="pdp-add-cart-btn" class="btn btn-primary-green" type="button">أضف إلى السلة</button>
          </div>

          <div class="share-url-box">
            <input class="share-url-input" type="text" readonly value="${escapeHtml(shareUrl)}" aria-label="رابط مشاركة المنتج" />
            <button id="pdp-copy-url-btn" class="btn btn-outline-neutral btn-sm" type="button">نسخ الرابط</button>
          </div>
        </div>
      </div>`;

    document.getElementById('pdp-qty-dec')?.addEventListener('click', () => {
      if (state.pdpQty > 1) {
        state.pdpQty -= 1;
        renderProductModal();
      }
    });
    document.getElementById('pdp-qty-inc')?.addEventListener('click', () => {
      state.pdpQty += 1;
      renderProductModal();
    });
    document.getElementById('pdp-prev-img')?.addEventListener('click', () => {
      state.pdpImageIndex = (state.pdpImageIndex - 1 + imgs.length) % imgs.length;
      renderProductModal();
    });
    document.getElementById('pdp-next-img')?.addEventListener('click', () => {
      state.pdpImageIndex = (state.pdpImageIndex + 1) % imgs.length;
      renderProductModal();
    });
    el.pdpBody.querySelectorAll('[data-pdp-thumb]').forEach((tBtn) => {
      tBtn.addEventListener('click', () => {
        state.pdpImageIndex = Number(tBtn.getAttribute('data-pdp-thumb')) || 0;
        renderProductModal();
      });
    });
    document.getElementById('pdp-add-cart-btn')?.addEventListener('click', () => {
      addToCart(p, state.pdpQty);
      showToast('تمت إضافة المنتج للسلة ✓');
      closeProductModal(true);
    });
    document.getElementById('pdp-buy-now-btn')?.addEventListener('click', () => {
      addToCart(p, state.pdpQty);
      closeProductModal(true);
      openCartDrawer('checkout');
    });
    document.getElementById('pdp-copy-url-btn')?.addEventListener('click', (e) => {
      copyText(shareUrl, e.currentTarget, 'تم النسخ ✓');
    });
  }

  function checkInitialProductSlug() {
    const pathSlug = decodeURIComponent(window.location.pathname.replace(/^\/+|\/+$/g, ''));
    if (!pathSlug || pathSlug === 'chef') return;
    const match = state.products.find((p) => p.slug.toLowerCase() === pathSlug.toLowerCase());
    if (match && (!state.activeProduct || state.activeProduct.id !== match.id)) {
      openProductModal(match, false);
    }
  }

  window.addEventListener('popstate', () => {
    const pathSlug = decodeURIComponent(window.location.pathname.replace(/^\/+|\/+$/g, ''));
    if (!pathSlug) {
      closeProductModal(false);
    } else {
      const match = state.products.find((p) => p.slug.toLowerCase() === pathSlug.toLowerCase());
      if (match) openProductModal(match, false);
    }
  });

  // =========================================
  // CART & CHECKOUT DRAWER
  // =========================================
  function addToCart(product, qty = 1) {
    if (state.settings.isOpen === false) {
      showToast('المتجر مغلق حالياً', 'error');
      return;
    }
    const existing = state.cart.find((item) => item.productId === product.id);
    const thumb = safeHttpUrl(product.primaryImage) || safeHttpUrl(product.categoryLogo) || DEFAULT_LOGO;
    if (existing) {
      existing.quantity += qty;
      existing.unitPrice = product.price;
      existing.image = thumb;
    } else {
      state.cart.push({
        productId: product.id,
        slug: product.slug,
        name: product.name,
        category: product.category,
        description: product.description || '',
        unitPrice: product.price,
        quantity: qty,
        image: thumb,
      });
    }
    saveCart();
    showToast(`تمت إضافة ${product.name} للسلة`);
  }

  function openCartDrawer(step = 'cart') {
    state.drawerStep = step;
    if (step === 'checkout' && state.cart.length === 0) {
      state.drawerStep = 'cart';
    }
    renderCartDrawer();
    el.cartDrawer.classList.add('open');
  }

  function closeCartDrawer() {
    el.cartDrawer.classList.remove('open');
  }

  function renderCartDrawer() {
    const subtotal = getCartSubtotal();
    const deliveryFee = Number(state.settings.deliveryFee || 0);
    const grandTotal = Number((subtotal + deliveryFee).toFixed(2));

    if (state.drawerStep === 'cart') {
      el.drawerTitle.textContent = `سلة المشتريات (${getCartCount()})`;
      if (state.cart.length === 0) {
        el.drawerBody.innerHTML = `
          <div class="empty-state-box" style="margin-top:24px">
            <h3>السلة فارغة</h3>
            <p>أضف منتجات من الأقسام لتبدأ طلبك.</p>
          </div>`;
        el.drawerFooter.innerHTML = `
          <button id="drawer-continue-btn" class="btn btn-primary-green" type="button" style="width:100%">متابعة التسوق</button>`;
        document.getElementById('drawer-continue-btn')?.addEventListener('click', closeCartDrawer);
        return;
      }

      el.drawerBody.innerHTML = `
        <div style="display:flex;justify-content:flex-end;margin-bottom:8px">
          <button id="clear-cart-btn" class="btn btn-outline-neutral btn-sm" type="button">تفريغ السلة</button>
        </div>
        ${state.cart
          .map(
            (item) => `
          <div class="cart-item-row">
            <img class="cart-item-thumb" src="${escapeHtml(safeHttpUrl(item.image) || DEFAULT_LOGO)}" alt="${escapeHtml(item.name)}" referrerpolicy="no-referrer" />
            <div style="flex:1;min-width:0">
              <div style="font-size:0.75rem;color:var(--accent-green);font-weight:700">${escapeHtml(item.category)}</div>
              <div style="font-weight:800;font-size:0.95rem">${escapeHtml(item.name)}</div>
              <div style="font-size:0.78rem;color:#6b7280;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeHtml(item.description || '')}</div>
              <div style="display:flex;align-items:center;justify-content:space-between;margin-top:8px">
                <div class="qty-stepper">
                  <button type="button" data-cart-dec="${escapeHtml(item.productId)}">-</button>
                  <span class="tabular-nums">${item.quantity}</span>
                  <button type="button" data-cart-inc="${escapeHtml(item.productId)}">+</button>
                </div>
                <strong class="tabular-nums" style="color:#1f2937">${formatPrice(item.unitPrice * item.quantity)} ج.م</strong>
              </div>
            </div>
            <button class="btn btn-outline-neutral btn-sm" type="button" data-cart-del="${escapeHtml(item.productId)}" aria-label="حذف">🗑</button>
          </div>`
          )
          .join('')}
        <div class="invoice-box">
          <div class="invoice-row"><span>المجموع الفرعي</span><strong class="tabular-nums">${formatPrice(subtotal)} ج.م</strong></div>
          <div class="invoice-row"><span>رسوم التوصيل للمنزل</span><strong class="tabular-nums">${formatPrice(deliveryFee)} ج.م</strong></div>
          <div class="invoice-row total"><span>الإجمالي النهائي</span><strong class="tabular-nums">${formatPrice(grandTotal)} ج.م</strong></div>
        </div>`;

      const disabledAttr = state.settings.isOpen === false ? 'disabled' : '';
      el.drawerFooter.innerHTML = `
        <button id="go-checkout-btn" class="btn btn-primary-red" type="button" style="width:100%" ${disabledAttr}>
          ${state.settings.isOpen === false ? 'المتجر مغلق حالياً' : 'إتمام الطلب والدفع'}
        </button>`;

      document.getElementById('clear-cart-btn')?.addEventListener('click', () => {
        state.cart = [];
        saveCart();
        renderCartDrawer();
      });
      el.drawerBody.querySelectorAll('[data-cart-dec]').forEach((b) => {
        b.addEventListener('click', () => {
          const pid = b.getAttribute('data-cart-dec');
          const it = state.cart.find((x) => x.productId === pid);
          if (!it) return;
          if (it.quantity > 1) it.quantity -= 1;
          else state.cart = state.cart.filter((x) => x.productId !== pid);
          saveCart();
          renderCartDrawer();
        });
      });
      el.drawerBody.querySelectorAll('[data-cart-inc]').forEach((b) => {
        b.addEventListener('click', () => {
          const pid = b.getAttribute('data-cart-inc');
          const it = state.cart.find((x) => x.productId === pid);
          if (it) {
            it.quantity += 1;
            saveCart();
            renderCartDrawer();
          }
        });
      });
      el.drawerBody.querySelectorAll('[data-cart-del]').forEach((b) => {
        b.addEventListener('click', () => {
          const pid = b.getAttribute('data-cart-del');
          state.cart = state.cart.filter((x) => x.productId !== pid);
          saveCart();
          renderCartDrawer();
        });
      });
      document.getElementById('go-checkout-btn')?.addEventListener('click', () => {
        if (state.settings.isOpen === false) {
          showToast('المتجر مغلق حالياً', 'error');
          return;
        }
        state.drawerStep = 'checkout';
        renderCartDrawer();
      });
      return;
    }

    if (state.drawerStep === 'checkout') {
      el.drawerTitle.textContent = 'بيانات التوصيل والدفع';
      const isElectronic = state.selectedPayment !== 'cod';
      const transferNum = state.settings.transferNumber || state.settings.supportPhone || '01274211223';

      const electronicBlock = isElectronic
        ? `
          <div class="transfer-info-box">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px">
              <span style="font-size:0.86rem;font-weight:700">رقم التحويل الموحد:</span>
              <div style="display:flex;align-items:center;gap:6px">
                <strong class="tabular-nums" style="font-size:1rem;direction:ltr">${escapeHtml(transferNum)}</strong>
                <button id="copy-transfer-btn" class="btn btn-outline-neutral btn-sm" type="button">نسخ</button>
              </div>
            </div>
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
              <span style="font-size:0.86rem;font-weight:700">المبلغ المطلوب تحويله بالضبط:</span>
              <strong class="tabular-nums" style="color:var(--accent-red);font-size:1.05rem">${formatPrice(grandTotal)} ج.م</strong>
            </div>
            <div class="form-group">
              <label class="form-label" for="sender-wallet-input">رقم المحفظة / الحساب المحول منه *</label>
              <input id="sender-wallet-input" class="form-control" type="tel" value="${escapeHtml(state.checkoutForm.senderWalletPhone)}" placeholder="مثال: 01012345678" required />
            </div>
            <div class="form-group" style="margin-bottom:0">
              <label class="form-label" for="receipt-upload-input">صورة إيصال التحويل (حد أقصى 8 ميجا) *</label>
              <input id="receipt-upload-input" class="form-control" type="file" accept="image/*" />
              ${
                state.checkoutForm.receiptImage
                  ? `<div class="receipt-preview-box">
                      <img src="${state.checkoutForm.receiptImage}" alt="معاينة الإيصال" />
                      <div style="margin-top:8px">
                        <button id="remove-receipt-btn" class="btn btn-outline-neutral btn-sm" type="button">إزالة الصورة</button>
                      </div>
                    </div>`
                  : ''
              }
            </div>
          </div>`
        : `
          <div class="transfer-info-box" style="background:#f2f9ec;border-color:#bbf7d0">
            <div style="font-weight:800;color:#166534;margin-bottom:4px">تأكيد الدفع عند الاستلام</div>
            <div style="font-size:0.88rem;color:#374151">سيتم تحصيل إجمالي الفاتورة شاملة التوصيل: <strong class="tabular-nums">${formatPrice(grandTotal)} ج.م</strong> نقداً عند الاستلام.</div>
          </div>`;

      el.drawerBody.innerHTML = `
        <form id="checkout-form" novalidate>
          <div class="form-group">
            <label class="form-label" for="chk-name">الاسم الكامل *</label>
            <input id="chk-name" class="form-control" type="text" value="${escapeHtml(state.checkoutForm.customerName)}" placeholder="أدخل اسمك الكامل" required />
          </div>
          <div class="form-group">
            <label class="form-label" for="chk-phone">رقم الهاتف *</label>
            <input id="chk-phone" class="form-control" type="tel" value="${escapeHtml(state.checkoutForm.customerPhone)}" placeholder="01xxxxxxxxx" required />
          </div>
          <div class="form-group">
            <label class="form-label" for="chk-address">عنوان التوصيل بالتفصيل *</label>
            <textarea id="chk-address" class="form-control" rows="2" placeholder="الشارع، رقم العمارة، الدور، علامة مميزة" required>${escapeHtml(state.checkoutForm.deliveryAddress)}</textarea>
          </div>
          <div class="form-group">
            <label class="form-label" for="chk-notes">ملاحظات التوصيل (اختياري)</label>
            <input id="chk-notes" class="form-control" type="text" value="${escapeHtml(state.checkoutForm.deliveryNotes)}" placeholder="أي تعليمات إضافية للمندوب" />
          </div>

          <div class="form-group">
            <label class="form-label">اختر طريقة الدفع *</label>
            <div class="payment-methods-grid">
              <button type="button" class="payment-option-card ${state.selectedPayment === 'vodafone_cash' ? 'active-vodafone' : ''}" data-pay-opt="vodafone_cash">
                <span style="width:14px;height:14px;border-radius:50%;background:#dc2626;flex-shrink:0"></span>
                <span>فودافون كاش</span>
              </button>
              <button type="button" class="payment-option-card ${state.selectedPayment === 'instapay' ? 'active-instapay' : ''}" data-pay-opt="instapay">
                <span style="width:14px;height:14px;border-radius:50%;background:#7c3aed;flex-shrink:0"></span>
                <span>إنستا باي</span>
              </button>
              <button type="button" class="payment-option-card ${state.selectedPayment === 'orange_cash' ? 'active-orange' : ''}" data-pay-opt="orange_cash">
                <span style="width:14px;height:14px;border-radius:50%;background:#ea580c;flex-shrink:0"></span>
                <span>أورانج كاش</span>
              </button>
              <button type="button" class="payment-option-card ${state.selectedPayment === 'etisalat_cash' ? 'active-etisalat' : ''}" data-pay-opt="etisalat_cash">
                <span style="width:14px;height:14px;border-radius:50%;background:#16a34a;flex-shrink:0"></span>
                <span>اتصالات كاش</span>
              </button>
              <button type="button" class="payment-option-card full-span ${state.selectedPayment === 'cod' ? 'active-cod' : ''}" data-pay-opt="cod">
                <span style="width:14px;height:14px;border-radius:50%;background:#387600;flex-shrink:0"></span>
                <span>الدفع عند الاستلام (كاش)</span>
              </button>
            </div>
          </div>

          ${electronicBlock}

          <div class="invoice-box">
            <div class="invoice-row"><span>المجموع الفرعي</span><strong class="tabular-nums">${formatPrice(subtotal)} ج.م</strong></div>
            <div class="invoice-row"><span>رسوم التوصيل للمنزل</span><strong class="tabular-nums">${formatPrice(deliveryFee)} ج.م</strong></div>
            <div class="invoice-row total"><span>الإجمالي المطلوب</span><strong class="tabular-nums">${formatPrice(grandTotal)} ج.م</strong></div>
          </div>
        </form>`;

      el.drawerFooter.innerHTML = `
        <div style="display:flex;gap:10px">
          <button id="back-to-cart-btn" class="btn btn-outline-neutral" type="button">رجوع للسلة</button>
          <button id="submit-order-btn" class="btn btn-primary-red" type="button" style="flex:1" ${state.submittingOrder || state.settings.isOpen === false ? 'disabled' : ''}>
            ${state.submittingOrder ? 'جاري إرسال الطلب...' : 'تأكيد وإرسال الطلب'}
          </button>
        </div>`;

      bindCheckoutEvents(transferNum);
      return;
    }

    if (state.drawerStep === 'success') {
      const order = state.lastPlacedOrder;
      const supportPhone = state.settings.supportPhone || '0 12 74211223';
      el.drawerTitle.textContent = 'تم استلام طلبك بنجاح';
      el.drawerBody.innerHTML = `
        <div style="text-align:center;padding:12px 0">
          <div style="width:58px;height:58px;border-radius:50%;background:#dcfce7;color:#166534;display:inline-flex;align-items:center;justify-content:center;font-size:1.7rem;font-weight:900;margin-bottom:10px">✓</div>
          <h3 style="margin:0 0 6px;font-size:1.25rem;font-weight:900">شكراً لتسوقك من بيبو ماركت!</h3>
          <p style="margin:0 0 12px;color:#4b5563">رقم طلبك هو:</p>
          <div class="tabular-nums" style="display:inline-block;padding:8px 20px;border-radius:12px;background:#f5f6f7;border:1px solid #d1d5db;font-size:1.35rem;font-weight:900;color:var(--accent-green);margin-bottom:16px">
            ${escapeHtml(order?.orderCode || '')}
          </div>
          <div class="invoice-box" style="text-align:right">
            <div class="invoice-row"><span>طريقة الدفع</span><strong>${escapeHtml(PAYMENT_METHOD_LABELS[order?.paymentMethod] || '')}</strong></div>
            <div class="invoice-row"><span>العنوان</span><strong>${escapeHtml(order?.deliveryAddress || '')}</strong></div>
            <div class="invoice-row total"><span>الإجمالي</span><strong class="tabular-nums">${formatPrice(order?.grandTotal || 0)} ج.م</strong></div>
          </div>
          <div class="transfer-info-box" style="margin-top:14px;text-align:right">
            <div style="font-weight:800;margin-bottom:8px">للاستفسار أو المتابعة السريعة (${escapeHtml(supportPhone)}):</div>
            <div style="display:flex;gap:8px;flex-wrap:wrap">
              <button id="success-copy-support" class="btn btn-outline-neutral btn-sm" type="button">نسخ رقم الخدمة</button>
              <a class="btn btn-primary-green btn-sm" href="https://wa.me/${normalizeWhatsappNumber(supportPhone)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none">واتساب خدمة العملاء</a>
            </div>
          </div>
        </div>`;

      el.drawerFooter.innerHTML = `
        <div style="display:flex;gap:10px">
          <button id="success-track-btn" class="btn btn-primary-green" type="button" style="flex:1">متابعة في طلباتي</button>
          <button id="success-continue-btn" class="btn btn-outline-neutral" type="button">متابعة التسوق</button>
        </div>`;

      document.getElementById('success-copy-support')?.addEventListener('click', (e) => {
        copyText(supportPhone, e.currentTarget, 'تم النسخ ✓');
      });
      document.getElementById('success-track-btn')?.addEventListener('click', () => {
        closeCartDrawer();
        openOrdersModal();
      });
      document.getElementById('success-continue-btn')?.addEventListener('click', closeCartDrawer);
    }
  }

  function bindCheckoutEvents(transferNum) {
    const syncField = (id, key) => {
      const node = document.getElementById(id);
      if (node) {
        node.addEventListener('input', (e) => {
          state.checkoutForm[key] = e.target.value;
        });
      }
    };
    syncField('chk-name', 'customerName');
    syncField('chk-phone', 'customerPhone');
    syncField('chk-address', 'deliveryAddress');
    syncField('chk-notes', 'deliveryNotes');
    syncField('sender-wallet-input', 'senderWalletPhone');

    el.drawerBody.querySelectorAll('[data-pay-opt]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.selectedPayment = btn.getAttribute('data-pay-opt');
        renderCartDrawer();
      });
    });

    document.getElementById('copy-transfer-btn')?.addEventListener('click', (e) => {
      copyText(transferNum, e.currentTarget, 'تم النسخ ✓');
    });

    document.getElementById('receipt-upload-input')?.addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      if (!file.type.startsWith('image/')) {
        showToast('يرجى اختيار ملف صورة صالح للإيصال', 'error');
        return;
      }
      if (file.size > MAX_RECEIPT_BYTES) {
        showToast('حجم صورة الإيصال يتجاوز 8 ميجابايت', 'error');
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        state.checkoutForm.receiptImage = String(reader.result || '');
        renderCartDrawer();
      };
      reader.readAsDataURL(file);
    });

    document.getElementById('remove-receipt-btn')?.addEventListener('click', () => {
      state.checkoutForm.receiptImage = '';
      renderCartDrawer();
    });

    document.getElementById('back-to-cart-btn')?.addEventListener('click', () => {
      state.drawerStep = 'cart';
      renderCartDrawer();
    });

    document.getElementById('submit-order-btn')?.addEventListener('click', submitOrder);
  }

  async function submitOrder() {
    if (state.submittingOrder) return;
    if (state.settings.isOpen === false) {
      showToast('المتجر مغلق حالياً ولا يستقبل طلبات', 'error');
      return;
    }

    const f = state.checkoutForm;
    if (!f.customerName.trim() || !f.customerPhone.trim() || !f.deliveryAddress.trim()) {
      showToast('يرجى استكمال الاسم ورقم الهاتف والعنوان', 'error');
      return;
    }
    if (state.selectedPayment !== 'cod') {
      if (!f.senderWalletPhone.trim()) {
        showToast('يرجى إدخال رقم المحفظة المحول منها', 'error');
        return;
      }
      if (!f.receiptImage) {
        showToast('يرجى إرفاق صورة إيصال التحويل', 'error');
        return;
      }
    }

    state.submittingOrder = true;
    renderCartDrawer();

    try {
      const res = await fetch('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerName: f.customerName.trim(),
          customerPhone: f.customerPhone.trim(),
          deliveryAddress: f.deliveryAddress.trim(),
          deliveryNotes: f.deliveryNotes.trim(),
          paymentMethod: state.selectedPayment,
          senderWalletPhone: state.selectedPayment !== 'cod' ? f.senderWalletPhone.trim() : '',
          receiptImage: state.selectedPayment !== 'cod' ? f.receiptImage : '',
          items: state.cart.map((c) => ({
            productId: c.productId,
            slug: c.slug,
            quantity: c.quantity,
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'تعذر إرسال الطلب');
      }

      state.lastPlacedOrder = data.order;
      rememberOrderCode(data.order.orderCode);
      state.cart = [];
      state.checkoutForm.receiptImage = '';
      saveCart();
      state.drawerStep = 'success';
      renderCartDrawer();
      if (ordersChannel) {
        ordersChannel.postMessage({ type: 'ORDER_UPDATED', orderCode: data.order.orderCode });
      }
      fetchOrders();
    } catch (err) {
      showToast(err.message || 'تعذر إرسال الطلب', 'error');
    } finally {
      state.submittingOrder = false;
      if (state.drawerStep === 'checkout') renderCartDrawer();
    }
  }

  // =========================================
  // MY ORDERS TRACKING MODAL (4s Poll + BroadcastChannel)
  // =========================================
  async function fetchOrders() {
    try {
      const res = await fetch('/api/orders');
      if (!res.ok) return;
      const data = await res.json();
      state.orders = Array.isArray(data.orders) ? data.orders : [];
      if (state.ordersModalOpen) renderOrdersModal();
    } catch {
      // Retry next cycle
    }
  }

  function openOrdersModal() {
    state.ordersModalOpen = true;
    el.ordersModal.classList.add('open');
    renderOrdersModal();
    fetchOrders();
  }

  function closeOrdersModal() {
    state.ordersModalOpen = false;
    el.ordersModal.classList.remove('open');
  }

  function renderOrdersModal() {
    if (state.orders.length === 0) {
      el.ordersModalBody.innerHTML = `
        <div class="empty-state-box">
          <h3>لا توجد طلبات مسجلة حالياً</h3>
          <p>ستظهر جميع طلباتك وحالتها المباشرة هنا فور إرسالها.</p>
        </div>`;
      return;
    }

    el.ordersModalBody.innerHTML = state.orders
      .map((order) => {
        const isRecent = state.recentOrderCodes.includes(order.orderCode);
        const statusLabel = STATUS_LABELS[order.status] || order.status;
        const payLabel = PAYMENT_METHOD_LABELS[order.paymentMethod] || order.paymentMethod;
        const rejectionHtml =
          order.status === 'rejected' && order.rejectionReason
            ? `<div class="rejection-reason-box">سبب الرفض: ${escapeHtml(order.rejectionReason)}</div>`
            : '';

        const itemsHtml = (order.items || [])
          .map(
            (it) =>
              `<div style="display:flex;justify-content:space-between;font-size:0.86rem;padding:3px 0">
                <span>${escapeHtml(it.name)} × <strong class="tabular-nums">${it.quantity}</strong></span>
                <span class="tabular-nums">${formatPrice(it.lineTotal)} ج.م</span>
              </div>`
          )
          .join('');

        return `
          <div class="order-track-card ${isRecent ? 'highlight-new' : ''}">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px">
              <div>
                <strong class="tabular-nums" style="font-size:1.05rem">${escapeHtml(order.orderCode)}</strong>
                ${isRecent ? '<span style="font-size:0.75rem;color:var(--accent-green);font-weight:800;margin-right:6px">• طلب حديث</span>' : ''}
                <div style="font-size:0.78rem;color:#6b7280">${formatDateTime(order.createdAt)}</div>
              </div>
              <span class="status-badge status-${escapeHtml(order.status)}">${escapeHtml(statusLabel)}</span>
            </div>
            ${rejectionHtml}
            <div style="margin:10px 0;padding:8px 10px;background:#f8f9fa;border-radius:8px">${itemsHtml}</div>
            <div style="font-size:0.84rem;color:#4b5563;display:grid;gap:4px">
              <div>طريقة الدفع: <strong>${escapeHtml(payLabel)}</strong>${order.senderWalletPhone ? ` — محفظة: <strong class="tabular-nums">${escapeHtml(order.senderWalletPhone)}</strong>` : ''}</div>
              <div>عنوان التوصيل: <strong>${escapeHtml(order.deliveryAddress)}</strong></div>
              <div style="display:flex;justify-content:space-between;border-top:1px solid #e5e7eb;padding-top:6px;margin-top:4px">
                <span>رسوم التوصيل: <strong class="tabular-nums">${formatPrice(order.deliveryFee)} ج.م</strong></span>
                <span style="color:var(--accent-green);font-weight:900">الإجمالي: <span class="tabular-nums">${formatPrice(order.grandTotal)} ج.م</span></span>
              </div>
            </div>
          </div>`;
      })
      .join('');
  }

  // =========================================
  // NAVIGATION & EVENT WIRING
  // =========================================
  function resetToHomeCategories() {
    state.searchQuery = '';
    state.viewMode = 'categories';
    state.selectedCategory = '__ALL__';
    el.searchInput.value = '';
    el.searchClearBtn.classList.remove('visible');
    renderCategoryPills();
    renderCatalogView();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  el.brandResetBtn?.addEventListener('click', resetToHomeCategories);

  el.headerBrandLogo?.addEventListener('error', () => {
    const fallbackUrl = el.headerBrandLogo.getAttribute('data-fallback-logo');
    if (fallbackUrl && el.headerBrandLogo.src !== fallbackUrl) {
      el.headerBrandLogo.src = fallbackUrl;
    } else {
      el.headerBrandLogo.style.display = 'none';
      if (el.headerBrandFallback) el.headerBrandFallback.style.display = 'inline-flex';
    }
  });

  el.searchInput?.addEventListener('input', (e) => {
    state.searchQuery = e.target.value;
    el.searchClearBtn.classList.toggle('visible', state.searchQuery.length > 0);
    if (state.searchQuery.trim().length > 0) {
      state.viewMode = 'products';
    }
    renderCategoryPills();
    renderCatalogView();
  });

  el.searchClearBtn?.addEventListener('click', () => {
    state.searchQuery = '';
    el.searchInput.value = '';
    el.searchClearBtn.classList.remove('visible');
    state.viewMode = 'categories';
    renderCategoryPills();
    renderCatalogView();
  });

  el.searchSubmitBtn?.addEventListener('click', () => {
    if (el.searchInput.value.trim()) {
      state.viewMode = 'products';
      renderCatalogView();
      el.catalogMainSection.scrollIntoView({ behavior: 'smooth' });
    }
  });

  el.heroShopNowBtn?.addEventListener('click', () => {
    state.viewMode = 'products';
    state.selectedCategory = '__ALL__';
    renderCategoryPills();
    renderCatalogView();
    el.categoryPillsBar.scrollIntoView({ behavior: 'smooth' });
  });

  el.backToCategoriesBtn?.addEventListener('click', () => {
    state.viewMode = 'categories';
    state.selectedCategory = '__ALL__';
    state.searchQuery = '';
    el.searchInput.value = '';
    el.searchClearBtn.classList.remove('visible');
    renderCategoryPills();
    renderCatalogView();
  });

  el.refreshCatalogBtn?.addEventListener('click', () => fetchCatalog(true));
  el.openCartBtn?.addEventListener('click', () => openCartDrawer('cart'));
  el.drawerCloseBtn?.addEventListener('click', closeCartDrawer);
  el.cartDrawer?.addEventListener('click', (e) => {
    if (e.target === el.cartDrawer) closeCartDrawer();
  });

  el.myOrdersBtn?.addEventListener('click', openOrdersModal);
  el.ordersCloseBtn?.addEventListener('click', closeOrdersModal);
  el.ordersModal?.addEventListener('click', (e) => {
    if (e.target === el.ordersModal) closeOrdersModal();
  });

  el.pdpCloseBtn?.addEventListener('click', () => closeProductModal(true));
  el.pdpModal?.addEventListener('click', (e) => {
    if (e.target === el.pdpModal) closeProductModal(true);
  });

  el.footerCopyPhoneBtn?.addEventListener('click', (e) => {
    copyText(state.settings.supportPhone || '0 12 74211223', e.currentTarget, 'تم النسخ ✓');
  });

  document.querySelectorAll('[data-nav-action]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const action = btn.getAttribute('data-nav-action');
      if (action === 'categories') {
        state.viewMode = 'categories';
        state.selectedCategory = '__ALL__';
        renderCategoryPills();
        renderCatalogView();
        el.categoryPillsBar.scrollIntoView({ behavior: 'smooth' });
      } else if (action === 'all-products') {
        state.viewMode = 'products';
        state.selectedCategory = '__ALL__';
        renderCategoryPills();
        renderCatalogView();
        el.categoryPillsBar.scrollIntoView({ behavior: 'smooth' });
      } else if (action === 'services' || action === 'about') {
        document.getElementById('footer-services-card')?.scrollIntoView({ behavior: 'smooth' });
      } else if (action === 'contact') {
        document.getElementById('footer-contact-card')?.scrollIntoView({ behavior: 'smooth' });
      }
    });
  });

  if (ordersChannel) {
    ordersChannel.onmessage = () => {
      fetchOrders();
    };
  }

  // Initialize Storefront
  updateCartHeaderBadge();
  fetchSettings();
  fetchCatalog(false);
  fetchOrders();

  setInterval(fetchSettings, 5000);
  setInterval(fetchOrders, 4000);
})();

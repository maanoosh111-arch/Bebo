(function (global) {
  const DEFAULT_LOGO =
    'https://res.cloudinary.com/h74mxqsb/image/upload/e_trim/v1796482262/9fbb9976-3657-4018-b574-36079a191f36-Photoroom_f1kubp.png';

  const PAYMENT_METHOD_LABELS = {
    vodafone_cash: 'فودافون كاش',
    instapay: 'إنستا باي',
    orange_cash: 'أورانج كاش',
    etisalat_cash: 'اتصالات كاش',
    cod: 'الدفع عند الاستلام',
  };

  const STATUS_LABELS = {
    pending: 'قيد الانتظار',
    in_progress: 'جاري التجهيز',
    finished: 'مكتمل وتم التوصيل',
    rejected: 'مرفوض',
  };

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function safeHttpUrl(url) {
    if (!url || typeof url !== 'string') return '';
    try {
      const parsed = new URL(url.trim());
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        return parsed.toString();
      }
      return '';
    } catch {
      return '';
    }
  }

  function safeReceiptDataUrl(dataUrl) {
    if (!dataUrl || typeof dataUrl !== 'string') return '';
    if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(dataUrl)) {
      return dataUrl;
    }
    return '';
  }

  function formatPrice(val) {
    const num = Number(val);
    if (!Number.isFinite(num)) return '0.00';
    return num.toFixed(2);
  }

  function formatDateTime(isoStr) {
    if (!isoStr) return '-';
    try {
      return new Intl.DateTimeFormat('ar-EG', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }).format(new Date(isoStr));
    } catch {
      return isoStr;
    }
  }

  function normalizeWhatsappNumber(phone) {
    const digits = String(phone || '').replace(/\D/g, '');
    if (!digits) return '201274211223';
    if (digits.startsWith('0')) return `20${digits.slice(1)}`;
    if (digits.startsWith('20')) return digits;
    return `20${digits}`;
  }

  function showToast(message, type = 'success') {
    const container = document.getElementById('toast-container');
    if (!container) return;
    const item = document.createElement('div');
    item.className = `toast-item${type === 'error' ? ' error' : ''}`;
    item.textContent = message;
    container.appendChild(item);
    setTimeout(() => {
      item.remove();
    }, 3200);
  }

  async function copyText(text, btnEl, successLabel = 'تم النسخ ✓') {
    try {
      await navigator.clipboard.writeText(text);
      showToast(successLabel);
      if (btnEl) {
        const prev = btnEl.textContent;
        btnEl.textContent = successLabel;
        setTimeout(() => {
          btnEl.textContent = prev;
        }, 1600);
      }
    } catch {
      showToast('تعذر النسخ تلقائياً', 'error');
    }
  }

  function createOrderChannel() {
    if (typeof BroadcastChannel !== 'undefined') {
      return new BroadcastChannel('bebo_orders_sync');
    }
    return null;
  }

  global.BeboShared = {
    DEFAULT_LOGO,
    PAYMENT_METHOD_LABELS,
    STATUS_LABELS,
    escapeHtml,
    safeHttpUrl,
    safeReceiptDataUrl,
    formatPrice,
    formatDateTime,
    normalizeWhatsappNumber,
    showToast,
    copyText,
    createOrderChannel,
  };
})(window);

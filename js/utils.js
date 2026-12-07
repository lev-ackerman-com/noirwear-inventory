// =============================================
//  NOIRWEAR — Shared JS Utilities
// =============================================

// ---- XML Storage (IndexedDB — no 5MB quota limit) ----
const XML_KEY    = 'noirwear_products_xml';
const XML_DB_NAME  = 'noirwear_xml';
const XML_DB_STORE = 'xml';
let _xmlDb = null;

function openXmlDB() {
  if (_xmlDb) return Promise.resolve(_xmlDb);
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(XML_DB_NAME, 1);
    req.onupgradeneeded = e => e.target.result.createObjectStore(XML_DB_STORE);
    req.onsuccess = e => { _xmlDb = e.target.result; resolve(_xmlDb); };
    req.onerror   = () => reject(req.error);
  });
}

// Returns a Promise<string|null>
async function getXMLString() {
  // Migrate from localStorage if present (first-time upgrade)
  const legacy = localStorage.getItem(XML_KEY);
  if (legacy) {
    await saveXMLString(legacy);
    localStorage.removeItem(XML_KEY);
    return legacy;
  }
  const db = await openXmlDB();
  return new Promise(resolve => {
    const req = db.transaction(XML_DB_STORE, 'readonly')
                  .objectStore(XML_DB_STORE).get(XML_KEY);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror   = () => resolve(null);
  });
}

// Returns a Promise — callers that don't await still work (fire-and-forget)
async function saveXMLString(xmlStr) {
  const db = await openXmlDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(XML_DB_STORE, 'readwrite');
    tx.objectStore(XML_DB_STORE).put(xmlStr, XML_KEY);
    tx.oncomplete = resolve;
    tx.onerror    = () => reject(tx.error);
  });
}

// ---- IndexedDB Image Store ----
// Images are stored in IndexedDB (no size limit) keyed by "img_<productId>_<type>"
// The XML only stores the key reference, not the base64 data.
const IMG_DB_NAME = 'noirwear_images';
const IMG_DB_STORE = 'images';
let _imgDb = null;

function openImageDB() {
  if (_imgDb) return Promise.resolve(_imgDb);
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IMG_DB_NAME, 1);
    req.onupgradeneeded = e => {
      e.target.result.createObjectStore(IMG_DB_STORE);
    };
    req.onsuccess = e => { _imgDb = e.target.result; resolve(_imgDb); };
    req.onerror = () => reject(req.error);
  });
}

async function saveImage(key, base64) {
  const db = await openImageDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IMG_DB_STORE, 'readwrite');
    tx.objectStore(IMG_DB_STORE).put(base64, key);
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
}

async function loadImage(key) {
  if (!key || key.startsWith('data:')) return key; // already base64
  if (!key.startsWith('img_')) return key;          // external URL, leave as-is
  const db = await openImageDB();
  return new Promise((resolve) => {
    const req = db.transaction(IMG_DB_STORE, 'readonly').objectStore(IMG_DB_STORE).get(key);
    req.onsuccess = () => resolve(req.result || '');
    req.onerror = () => resolve('');
  });
}

async function deleteImagesForProduct(productId) {
  const db = await openImageDB();
  const types = ['main', 'front', 'side', 'back', 'detail'];
  const tx = db.transaction(IMG_DB_STORE, 'readwrite');
  const store = tx.objectStore(IMG_DB_STORE);
  types.forEach(t => store.delete(`img_${productId}_${t}`));
  return new Promise(resolve => { tx.oncomplete = resolve; tx.onerror = resolve; });
}

/**
 * Save images array to IndexedDB. Returns updated images array with keys (not base64) for XML storage.
 */
async function saveProductImages(productId, images) {
  const result = [];
  for (const img of images) {
    if (!img || !img.src) continue;
    const key = `img_${productId}_${img.type}`;
    if (img.src.startsWith('data:')) {
      await saveImage(key, img.src);
      result.push({ type: img.type, src: key });
    } else {
      result.push({ type: img.type, src: img.src });
    }
  }
  return result;
}

/**
 * Load full base64 srcs for a product's images array from IndexedDB.
 */
async function loadProductImages(images) {
  const result = [];
  for (const img of images) {
    const src = await loadImage(img.src);
    result.push({ type: img.type, src: src || img.src });
  }
  return result;
}

function parseXML(xmlStr) {
  const parser = new DOMParser();
  return parser.parseFromString(xmlStr, 'application/xml');
}

function xmlToProducts(xmlStr) {
  const doc = parseXML(xmlStr);
  const productEls = doc.querySelectorAll('product');
  const products = [];

  productEls.forEach(el => {
    const get = (tag) => el.querySelector(tag)?.textContent?.trim() || '';

    const variants = [...el.querySelectorAll('variant')].map(v => ({
      size: v.querySelector('size')?.textContent.trim() || '',
      color: v.querySelector('color')?.textContent.trim() || '',
      stock: parseInt(v.querySelector('stock')?.textContent.trim() || '0')
    }));

    const totalStock = variants.reduce((sum, v) => sum + v.stock, 0);
    const tags = get('tags') ? get('tags').split(',').map(t => t.trim()).filter(Boolean) : [];

    const imagesArr = [];
    el.querySelectorAll('image').forEach(imgEl => {
      const type = imgEl.getAttribute('type') || 'main';
      let src = '';
      imgEl.childNodes.forEach(node => {
        if (node.nodeType === 4) src += node.nodeValue; // CDATA_SECTION_NODE
        else if (node.nodeType === 3) src += node.nodeValue; // TEXT_NODE
      });
      src = src.trim();
      if (src) imagesArr.push({ type, src });
    });
    // Normalise: treat 'main' and 'front' both as index 0
    const orderedImages = [];
    const typeOrder = ['main', 'front', 'side', 'back', 'detail'];
    typeOrder.forEach(t => {
      const found = imagesArr.find(img => img.type === t);
      if (found && !orderedImages.find(o => o.type === found.type)) orderedImages.push(found);
    });
    // Fill remaining slots from any leftover
    imagesArr.forEach(img => {
      if (!orderedImages.find(o => o.type === img.type)) orderedImages.push(img);
    });

    products.push({
      id: el.getAttribute('id') || '',
      name: get('name'),
      sku: get('sku'),
      category: get('category'),
      collection: get('collection'),
      price: parseFloat(get('price')) || 0,
      comparePrice: parseFloat(get('comparePrice')) || 0,
      costPerItem: parseFloat(get('costPerItem')) || 0,
      description: get('description'),
      status: get('status'),
      tags: tags,
      image: orderedImages[0]?.src || '',   // primary (main/front) — used by inventory cards
      images: orderedImages,                 // all 4 images
      variants: variants,
      totalStock: totalStock,
      seo: {
        metaTitle: get('metaTitle'),
        metaDescription: get('metaDescription'),
        urlHandle: get('urlHandle'),
      },
      createdDate: get('createdDate'),
      updatedDate: get('updatedDate'),
    });
  });

  return products;
}

function productsToXML(products) {
  const lines = ['<?xml version="1.0" encoding="UTF-8"?>', '<products>'];

  products.forEach(p => {
    lines.push(`  <product id="${escapeXML(p.id)}">`);
    lines.push(`    <name>${escapeXML(p.name)}</name>`);
    lines.push(`    <sku>${escapeXML(p.sku)}</sku>`);
    lines.push(`    <category>${escapeXML(p.category)}</category>`);
    lines.push(`    <collection>${escapeXML(p.collection)}</collection>`);
    lines.push(`    <price>${(p.price || 0).toFixed(2)}</price>`);
    lines.push(`    <comparePrice>${(p.comparePrice || 0).toFixed(2)}</comparePrice>`);
    lines.push(`    <costPerItem>${(p.costPerItem || 0).toFixed(2)}</costPerItem>`);
    lines.push(`    <description>${escapeXML(p.description)}</description>`);
    lines.push(`    <status>${escapeXML(p.status)}</status>`);
    lines.push(`    <tags>${escapeXML((p.tags || []).join(','))}</tags>`);
    lines.push(`    <images>`);
    if (p.images && p.images.length > 0) {
      p.images.forEach(img => {
        const src = img.src || '';
        // base64 images must use CDATA to avoid breaking XML parsing
        const encoded = src.startsWith('data:')
          ? `<![CDATA[${src}]]>`
          : escapeXML(src);
        lines.push(`      <image type="${escapeXML(img.type)}">${encoded}</image>`);
      });
    } else if (p.image) {
      const src = p.image;
      const encoded = src.startsWith('data:')
        ? `<![CDATA[${src}]]>`
        : escapeXML(src);
      lines.push(`      <image type="main">${encoded}</image>`);
    }
    lines.push(`    </images>`);
    lines.push(`    <variants>`);
    (p.variants || []).forEach(v => {
      lines.push(`      <variant>`);
      lines.push(`        <size>${escapeXML(v.size)}</size>`);
      lines.push(`        <color>${escapeXML(v.color)}</color>`);
      lines.push(`        <stock>${v.stock}</stock>`);
      lines.push(`      </variant>`);
    });
    lines.push(`    </variants>`);
    lines.push(`    <seo>`);
    lines.push(`      <metaTitle>${escapeXML((p.seo && p.seo.metaTitle) || '')}</metaTitle>`);
    lines.push(`      <metaDescription>${escapeXML((p.seo && p.seo.metaDescription) || '')}</metaDescription>`);
    lines.push(`      <urlHandle>${escapeXML((p.seo && p.seo.urlHandle) || '')}</urlHandle>`);
    lines.push(`    </seo>`);
    lines.push(`    <createdDate>${escapeXML(p.createdDate || '')}</createdDate>`);
    lines.push(`    <updatedDate>${escapeXML(p.updatedDate || new Date().toISOString().split('T')[0])}</updatedDate>`);
    lines.push(`  </product>`);
  });

  lines.push('</products>');
  return lines.join('\n');
}

function escapeXML(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

// ---- Load default XML from file (first time) ----
async function loadDefaultXML() {
  try {
    // Try relative path first (works when served from root)
    const paths = ['data/products.xml', './data/products.xml', '../data/products.xml'];
    for (const path of paths) {
      try {
        const resp = await fetch(path);
        if (resp.ok) {
          const text = await resp.text();
          saveXMLString(text);
          return text;
        }
      } catch(e) { /* try next */ }
    }
    console.warn('Could not load default XML from any path.');
    return null;
  } catch (e) {
    console.warn('Could not load default XML:', e);
    return null;
  }
}

async function getOrLoadXML() {
  let xml = await getXMLString();
  if (!xml) {
    xml = await loadDefaultXML();
  }
  return xml;
}

// ---- Settings ----
const SETTINGS_KEY = 'noirwear_settings';
const SETTINGS_DEFAULTS = {
  storeName:         'NOIRWEAR',
  currency:          'PHP',
  dateFormat:        'MM/DD/YYYY',
  itemsPerPage:      '8',
  lowStockThreshold: '10',
  skuPrefix:         'NW-',
  syncInterval:      '30',
  togAutoArchive:    false,
  togShowOos:        true,
  togValidateImport: true,
  togNotifLowStock:  true,
  togNotifXml:       true,
  togNotifErrors:    true,
};

function getSettings() {
  try { return Object.assign({}, SETTINGS_DEFAULTS, JSON.parse(localStorage.getItem(SETTINGS_KEY))); }
  catch { return { ...SETTINGS_DEFAULTS }; }
}

const CURRENCY_SYMBOLS = { USD: '$', EUR: '€', GBP: '£', PHP: '₱' };

// Base currency is PHP. All prices in XML are stored in PHP.
// Rates are approximate — update as needed.
const CURRENCY_RATES = {
  USD: 1,
  EUR: 0.86,
  GBP: 0.74,
  PHP: 61.50,
};

function getCurrencySymbol() {
  return CURRENCY_SYMBOLS[getSettings().currency] || '$';
}

function convertPrice(phpAmount) {
  const currency = getSettings().currency || 'PHP';
  if (currency === 'PHP') return parseFloat(phpAmount || 0);
  const phpRate = CURRENCY_RATES['PHP'] || 61.50;
  const targetRate = CURRENCY_RATES[currency] || 1;
  return parseFloat(phpAmount || 0) / phpRate * targetRate;
}
function priceToUSD(localAmount) {
  const currency = getSettings().currency || 'PHP';
  if (currency === 'PHP') return parseFloat(localAmount || 0);
  const phpRate = CURRENCY_RATES['PHP'] || 61.50;
  const targetRate = CURRENCY_RATES[currency] || 1;
  return parseFloat(localAmount || 0) / targetRate * phpRate;
}
function getLowStockThreshold() {
  return parseInt(getSettings().lowStockThreshold) || 10;
}

function getSkuPrefix() {
  return getSettings().skuPrefix || 'NW-';
}

function getItemsPerPage() {
  return parseInt(getSettings().itemsPerPage) || 12;
}

function getShowOos() {
  return getSettings().togShowOos !== false;
}

function formatDate(dateStr) {
  if (!dateStr) return '—';
  const [y, m, d] = dateStr.split('-');
  if (!y || !m || !d) return dateStr;
  const fmt = getSettings().dateFormat || 'MM/DD/YYYY';
  return fmt
    .replace('YYYY', y)
    .replace('MM', m)
    .replace('DD', d)
    .replace(/(?<!Y)YY(?!Y)/, y.slice(2));
}

// ---- Helpers ----
function formatPrice(num) {
  const converted = convertPrice(num);
  const currency = getSettings().currency || 'USD';
  // PHP and similar: no decimals look cleaner, but keep 2 for EUR/GBP/USD
  return getCurrencySymbol() + converted.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function stockClass(stock) {
  if (stock === 0) return 'out';
  if (stock <= getLowStockThreshold()) return 'low';
  return 'in';
}

function stockLabel(stock) {
  const t = getLowStockThreshold();
  if (stock === 0) return 'Out of Stock';
  if (stock <= t) return `Low: ${stock}`;
  return `In Stock: ${stock}`;
}

function timeAgo(dateStr) {
  if (!dateStr) return '';
  const d = new Date(dateStr);
  const now = new Date();
  const diff = Math.floor((now - d) / 1000);
  if (diff < 60) return 'just now';
  if (diff < 3600) return `${Math.floor(diff/60)} min ago`;
  if (diff < 86400) return `${Math.floor(diff/3600)} hour${Math.floor(diff/3600)>1?'s':''} ago`;
  return `${Math.floor(diff/86400)} day${Math.floor(diff/86400)>1?'s':''} ago`;
}

function generateId(prefix) {
  const rand = Math.floor(Math.random() * 900) + 100;
  return `${prefix}-${rand}`;
}

function today() {
  return new Date().toISOString().split('T')[0];
}

// ---- Toast ----
function showToast(message, type = 'success') {
  let container = document.querySelector('.toast-container');
  if (!container) {
    container = document.createElement('div');
    container.className = 'toast-container';
    document.body.appendChild(container);
  }

  const icons = { success: '✓', error: '✗', info: 'ℹ' };
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  toast.innerHTML = `<span>${icons[type] || '•'}</span><span>${message}</span>`;
  container.appendChild(toast);

  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateX(20px)';
    toast.style.transition = '0.3s ease';
    setTimeout(() => toast.remove(), 300);
  }, 3000);
}

// ---- Modal ----
function showConfirmModal(title, text, onConfirm, danger = true) {
  let overlay = document.getElementById('modal-overlay-dyn');
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.id = 'modal-overlay-dyn';
    overlay.innerHTML = `
      <div class="modal">
        <div class="modal-title" id="modal-title-dyn"></div>
        <div class="modal-text" id="modal-text-dyn"></div>
        <div class="modal-actions">
          <button class="btn btn-secondary" id="modal-cancel-dyn">Cancel</button>
          <button class="btn btn-primary" id="modal-confirm-dyn">Confirm</button>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);
  }

  document.getElementById('modal-title-dyn').textContent = title;
  document.getElementById('modal-text-dyn').textContent = text;

  const confirmBtn = document.getElementById('modal-confirm-dyn');
  confirmBtn.className = `btn ${danger ? 'btn-danger' : 'btn-primary'}`;
  confirmBtn.textContent = danger ? 'Delete' : 'Confirm';

  overlay.classList.add('open');

  const close = () => overlay.classList.remove('open');
  document.getElementById('modal-cancel-dyn').onclick = close;
  overlay.onclick = (e) => { if (e.target === overlay) close(); };
  confirmBtn.onclick = () => { onConfirm(); close(); };
}

// ---- XML Syntax Highlight (for display) ----
function highlightXML(raw) {
  return raw
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/(&lt;\?xml[^?]*\?&gt;)/g, '<span class="xml-pi">$1</span>')
    .replace(/(&lt;\/?)([\w:.-]+)/g, '<span class="xml-tag">$1$2</span>')
    .replace(/\b([\w:.-]+)=(&quot;[^"]*&quot;)/g, '<span class="xml-attr">$1</span>=<span class="xml-value">$2</span>')
    .replace(/&gt;([^&<\n]+)&lt;\//g, '&gt;<span class="xml-value">$1</span>&lt;/');
}

// ---- Reset XML (for settings/dev) ----
function resetXML() {
  localStorage.removeItem(XML_KEY); // legacy cleanup
  return openXmlDB().then(db => {
    return new Promise(resolve => {
      const tx = db.transaction(XML_DB_STORE, 'readwrite');
      tx.objectStore(XML_DB_STORE).delete(XML_KEY);
      tx.oncomplete = resolve;
      tx.onerror = resolve;
    });
  });
}

// =============================================
//  ACTIVITY LOG  (localStorage-based)
// =============================================
const ACTIVITY_KEY = 'noirwear_activity_log';
const ACTIVITY_MAX = 50;   // keep last 50 entries

function getActivityLog() {
  try { return JSON.parse(localStorage.getItem(ACTIVITY_KEY)) || []; }
  catch { return []; }
}

function saveActivityLog(log) {
  localStorage.setItem(ACTIVITY_KEY, JSON.stringify(log.slice(0, ACTIVITY_MAX)));
}

/**
 * Push a new activity entry.
 * @param {'add'|'edit'|'delete'|'archive'|'import'|'bulk_tag'|'export'|'stock'} type
 * @param {string} title  – short headline
 * @param {string} detail – one-line description
 */
function logActivity(type, title, detail) {
  const log = getActivityLog();
  log.unshift({
    type,
    title,
    detail,
    ts: new Date().toISOString(),
  });
  saveActivityLog(log);
}

function activityTimeAgo(isoStr) {
  const diff = Math.floor((Date.now() - new Date(isoStr)) / 1000);
  if (diff < 60)       return 'just now';
  if (diff < 3600)     return `${Math.floor(diff / 60)} min ago`;
  if (diff < 86400)    return `${Math.floor(diff / 3600)}h ago`;
  if (diff < 604800)   return `${Math.floor(diff / 86400)}d ago`;
  return new Date(isoStr).toLocaleDateString();
}

const ACTIVITY_META = {
  add:       { icon: '+',  bg: '#22c55e', label: 'Product Added'   },
  edit:      { icon: '✎',  bg: '#3b82f6', label: 'Product Updated' },
  delete:    { icon: '✕',  bg: '#ef4444', label: 'Product Deleted' },
  archive:   { icon: '⊠',  bg: '#f97316', label: 'Archived'        },
  import:    { icon: '↑',  bg: '#a78bfa', label: 'XML Import'      },
  bulk_tag:  { icon: '⊕',  bg: '#0ea5e9', label: 'Bulk Tag'        },
  export:    { icon: '↓',  bg: '#6b6b65', label: 'Export'          },
  stock:     { icon: '⚡', bg: '#eab308', label: 'Stock Alert'     },
};
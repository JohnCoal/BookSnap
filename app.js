'use strict';

const STORAGE_KEYS = {
  API_URL: 'booksnap_api_url',
  PASSCODE: 'booksnap_passcode',
  SHEET_URL: 'booksnap_sheet_url',
  BOOKS_CACHE: 'booksnap_books_cache',
  LAST_SYNC: 'booksnap_last_sync'
};

const DEFAULT_SHEET_URL = 'https://docs.google.com/spreadsheets/d/1GvhRC5Cxfe7MscKpl5l0J-fsEvzkgAHsu2h6Sjk7MTE/edit';

const state = {
  books: [],
  detector: null,
  mediaStream: null,
  scanTimer: null,
  isCameraRunning: false,
  isDetectingFrame: false,
  isLookingUp: false,
  isSyncing: false,
  toastTimer: null
};

const el = {};

document.addEventListener('DOMContentLoaded', () => {
  bindElements();
  loadSettingsIntoUI();
  loadCachedBooks();
  bindEvents();
  registerServiceWorker();

  if (isConfigured()) {
    fetchBooks({ silent: true });
  } else {
    el.setupBanner.classList.remove('hidden');
  }
});

function bindElements() {
  const ids = [
    'headerSubtitle', 'refreshBtn', 'setupBanner', 'goToSettingsBtn',
    'barcodePhotoInput', 'scannerIdle', 'scannerActive', 'scannerVideo',
    'startScanBtn', 'scanPhotoBtn', 'stopScanBtn',
    'lookupForm', 'lookupInput', 'lookupBtn',
    'lookupStatus', 'duplicateWarning', 'alternativesBox', 'alternativesList',
    'bookForm', 'clearFormBtn', 'titleInput', 'authorInput',
    'publisherInput', 'yearInput', 'isbnInput', 'whyInput', 'saveBookBtn',
    'searchInput', 'clearSearchBtn', 'bookCountLabel', 'syncMetaLabel',
    'booksLoading', 'booksEmpty', 'booksList', 'navBadge',
    'settingsForm', 'apiUrlInput', 'passcodeInput', 'sheetUrlInput',
    'saveSettingsBtn', 'connectionResult', 'openSheetLink', 'clearCacheBtn',
    'editModal', 'modalTitle', 'modalDate', 'closeModalBtn', 'editForm',
    'editIdInput', 'editTitleInput', 'editAuthorInput', 'editPublisherInput',
    'editYearInput', 'editIsbnInput', 'editWhyInput', 'updateBookBtn',
    'deleteBookBtn', 'toast'
  ];
  ids.forEach((id) => {
    el[id] = document.getElementById(id);
  });
  el.tabBtns = document.querySelectorAll('.tab-btn');
  el.views = {
    snap: document.getElementById('view-snap'),
    books: document.getElementById('view-books'),
    settings: document.getElementById('view-settings')
  };
}

function bindEvents() {
  // Bottom tabs
  el.tabBtns.forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  el.goToSettingsBtn.addEventListener('click', () => switchTab('settings'));
  el.refreshBtn.addEventListener('click', () => fetchBooks({ silent: false }));

  // Barcode scanner buttons
  el.startScanBtn.addEventListener('click', startLiveScanner);
  el.stopScanBtn.addEventListener('click', stopLiveScanner);
  el.scanPhotoBtn.addEventListener('click', () => el.barcodePhotoInput.click());
  el.barcodePhotoInput.addEventListener('change', handleBarcodePhotoSelected);

  // Quick search by title / author / ISBN
  el.lookupForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const query = el.lookupInput.value.trim();
    if (!query) {
      showToast('Enter a title, author, or ISBN');
      el.lookupInput.focus();
      return;
    }
    lookupBook({ query });
  });

  // Book form
  el.clearFormBtn.addEventListener('click', resetSnapView);
  el.bookForm.addEventListener('submit', handleAddBook);
  el.titleInput.addEventListener('input', checkDuplicateInForm);
  el.isbnInput.addEventListener('input', checkDuplicateInForm);

  // Search saved books
  el.searchInput.addEventListener('input', () => {
    el.clearSearchBtn.classList.toggle('hidden', !el.searchInput.value);
    renderBooksList();
  });

  el.clearSearchBtn.addEventListener('click', () => {
    el.searchInput.value = '';
    el.clearSearchBtn.classList.add('hidden');
    renderBooksList();
    el.searchInput.focus();
  });

  // Edit modal
  el.closeModalBtn.addEventListener('click', closeEditModal);
  el.editModal.addEventListener('click', (e) => {
    if (e.target === el.editModal) closeEditModal();
  });
  el.editForm.addEventListener('submit', handleUpdateBook);
  el.deleteBookBtn.addEventListener('click', handleDeleteBook);

  // Settings
  el.settingsForm.addEventListener('submit', handleSaveSettings);
  el.clearCacheBtn.addEventListener('click', () => {
    localStorage.removeItem(STORAGE_KEYS.BOOKS_CACHE);
    localStorage.removeItem(STORAGE_KEYS.LAST_SYNC);
    state.books = [];
    renderBooksList();
    showToast('Local cache cleared');
  });

  // Stop camera if user backgrounds the PWA
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && state.isCameraRunning) {
      stopLiveScanner();
    }
  });
}

/* ============================================================================
 * Navigation & Settings
 * ==========================================================================*/

function switchTab(tabName) {
  if (tabName !== 'snap' && state.isCameraRunning) {
    stopLiveScanner();
  }

  el.tabBtns.forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tabName);
  });

  Object.keys(el.views).forEach((key) => {
    el.views[key].classList.toggle('active', key === tabName);
  });

  if (tabName === 'books' && isConfigured() && !state.isSyncing) {
    fetchBooks({ silent: state.books.length > 0 });
  }
}

function getConfig() {
  return {
    apiUrl: (localStorage.getItem(STORAGE_KEYS.API_URL) || '').trim(),
    passcode: (localStorage.getItem(STORAGE_KEYS.PASSCODE) || '').trim(),
    sheetUrl: (localStorage.getItem(STORAGE_KEYS.SHEET_URL) || DEFAULT_SHEET_URL).trim()
  };
}

function isConfigured() {
  const cfg = getConfig();
  return Boolean(cfg.apiUrl && cfg.passcode);
}

function ensureConfiguredOrWarn() {
  if (isConfigured()) return true;
  showToast('Please connect your Apps Script URL in Settings first');
  switchTab('settings');
  return false;
}

function loadSettingsIntoUI() {
  const cfg = getConfig();
  el.apiUrlInput.value = cfg.apiUrl;
  el.passcodeInput.value = cfg.passcode;
  el.sheetUrlInput.value = cfg.sheetUrl;
  el.openSheetLink.href = cfg.sheetUrl || DEFAULT_SHEET_URL;
}

async function handleSaveSettings(e) {
  e.preventDefault();
  const apiUrl = el.apiUrlInput.value.trim();
  const passcode = el.passcodeInput.value.trim();
  const sheetUrl = el.sheetUrlInput.value.trim() || DEFAULT_SHEET_URL;

  if (!apiUrl || !passcode) {
    setStatus(el.connectionResult, 'Please enter both the Apps Script URL and passcode.', 'error');
    return;
  }

  localStorage.setItem(STORAGE_KEYS.API_URL, apiUrl);
  localStorage.setItem(STORAGE_KEYS.PASSCODE, passcode);
  localStorage.setItem(STORAGE_KEYS.SHEET_URL, sheetUrl);
  el.openSheetLink.href = sheetUrl;

  el.saveSettingsBtn.disabled = true;
  el.saveSettingsBtn.textContent = 'Testing connection…';
  setStatus(el.connectionResult, 'Connecting to Google Apps Script…', 'info');

  try {
    await callApi('ping');
    el.setupBanner.classList.add('hidden');
    setStatus(el.connectionResult, 'Connected! Your Google Sheet is ready — no API keys needed.', 'success');
    fetchBooks({ silent: true });
  } catch (err) {
    setStatus(el.connectionResult, err.message || 'Connection failed. Check URL and passcode.', 'error');
  } finally {
    el.saveSettingsBtn.disabled = false;
    el.saveSettingsBtn.textContent = 'Save & Test Connection';
  }
}

/* ============================================================================
 * Google Apps Script API Layer (CRUD for Google Sheets)
 * ==========================================================================*/

async function callApi(action, extraPayload = {}) {
  const cfg = getConfig();
  if (!cfg.apiUrl || !cfg.passcode) {
    throw new Error('App is not configured. Please check Settings.');
  }

  const body = JSON.stringify({
    action,
    passcode: cfg.passcode,
    ...extraPayload
  });

  const response = await fetch(cfg.apiUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    redirect: 'follow',
    body
  });

  const text = await response.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('Unexpected response from Apps Script. Make sure deployment is "Execute as: Me" and "Who has access: Anyone".');
  }

  if (!data.ok) {
    throw new Error(data.error || 'Request failed.');
  }
  return data;
}

/* ============================================================================
 * ZBar WASM ISBN Barcode Scanner (Live Camera + Photo Fallback)
 * ==========================================================================*/

async function getBarcodeDetector() {
  if (state.detector) return state.detector;

  let DetectorClass = null;

  if (typeof window.BarcodeDetector !== 'undefined') {
    try {
      const supported = await window.BarcodeDetector.getSupportedFormats();
      if (supported && supported.includes('ean_13')) {
        DetectorClass = window.BarcodeDetector;
      }
    } catch {
      // Fall through to WASM polyfill
    }
  }

  if (!DetectorClass && window.barcodeDetectorPolyfill && window.barcodeDetectorPolyfill.BarcodeDetectorPolyfill) {
    DetectorClass = window.barcodeDetectorPolyfill.BarcodeDetectorPolyfill;
  }

  if (!DetectorClass) {
    throw new Error('Barcode scanner engine failed to load. Check internet connection and reload.');
  }

  state.detector = new DetectorClass({
    formats: ['ean_13', 'ean_8', 'upc_a', 'code_128']
  });
  return state.detector;
}

async function startLiveScanner() {
  el.lookupStatus.classList.add('hidden');

  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    setStatus(
      el.lookupStatus,
      'Live camera requires HTTPS in Safari. Use "Take / Pick Photo of Barcode" or type the ISBN below.',
      'error'
    );
    return;
  }

  let detector;
  try {
    detector = await getBarcodeDetector();
  } catch (err) {
    setStatus(el.lookupStatus, err.message, 'error');
    return;
  }

  el.scannerIdle.classList.add('hidden');
  el.scannerActive.classList.remove('hidden');

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: 'environment' },
        width: { ideal: 1280 },
        height: { ideal: 720 }
      },
      audio: false
    });

    // Enable continuous autofocus if the device camera supports it
    try {
      const track = stream.getVideoTracks()[0];
      const caps = track && track.getCapabilities ? track.getCapabilities() : {};
      if (caps.focusMode && caps.focusMode.includes('continuous')) {
        await track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] });
      }
    } catch {
      // Non-fatal on devices that ignore focusMode
    }

    state.mediaStream = stream;
    el.scannerVideo.srcObject = stream;
    el.scannerVideo.setAttribute('playsinline', 'true');
    await el.scannerVideo.play();
    state.isCameraRunning = true;

    const scanCanvas = document.createElement('canvas');
    const scanCtx = scanCanvas.getContext('2d', { willReadFrequently: true });

    state.scanTimer = setInterval(async () => {
      if (!state.isCameraRunning || state.isDetectingFrame) return;
      const vw = el.scannerVideo.videoWidth;
      const vh = el.scannerVideo.videoHeight;
      if (!vw || !vh) return;

      state.isDetectingFrame = true;
      try {
        // Draw crisp full-res frame onto canvas for reliable ZBar 1D barcode decoding
        scanCanvas.width = vw;
        scanCanvas.height = vh;
        scanCtx.drawImage(el.scannerVideo, 0, 0, vw, vh);

        const barcodes = await detector.detect(scanCanvas);
        if (barcodes && barcodes.length > 0) {
          const valid = pickBestIsbnBarcode(barcodes);
          if (valid) {
            onBarcodeDecoded(valid);
          }
        }
      } catch {
        // Ignore single-frame detection hiccups
      } finally {
        state.isDetectingFrame = false;
      }
    }, 220);
  } catch (err) {
    stopLiveScanner();
    setStatus(
      el.lookupStatus,
      'Could not open camera. Make sure Safari has camera access, or tap "Take / Pick Photo of Barcode".',
      'error'
    );
  }
}

function stopLiveScanner() {
  if (state.scanTimer) {
    clearInterval(state.scanTimer);
    state.scanTimer = null;
  }
  if (state.mediaStream) {
    state.mediaStream.getTracks().forEach((t) => t.stop());
    state.mediaStream = null;
  }
  if (el.scannerVideo) {
    el.scannerVideo.srcObject = null;
  }
  state.isCameraRunning = false;
  state.isDetectingFrame = false;
  el.scannerActive.classList.add('hidden');
  el.scannerIdle.classList.remove('hidden');
}

function pickBestIsbnBarcode(barcodes) {
  const candidates = barcodes
    .map((b) => String(b.rawValue || '').replace(/[^0-9Xx]/g, '').toUpperCase())
    .filter((v) => v.length >= 10);

  if (!candidates.length) return null;
  // Prefer standard 13-digit ISBN (978... or 979...)
  const isbn13 = candidates.find((c) => /^97[89]\d{10}$/.test(c));
  return isbn13 || candidates[0];
}

function onBarcodeDecoded(isbn) {
  if (navigator.vibrate) {
    try { navigator.vibrate(60); } catch {}
  }
  stopLiveScanner();
  el.lookupInput.value = isbn;
  showToast(`Scanned ISBN: ${isbn}`);
  lookupBook({ isbn });
}

async function handleBarcodePhotoSelected(e) {
  const file = e.target.files && e.target.files[0];
  e.target.value = '';
  if (!file) return;

  setStatus(el.lookupStatus, 'Reading barcode from photo…', 'info');

  try {
    const detector = await getBarcodeDetector();
    const img = await loadImageFromFile(file);

    // Try upright first, then rotated 90 degrees (for vertical back-cover barcodes)
    let found = await detectBarcodeInImage(detector, img, false);
    if (!found) {
      found = await detectBarcodeInImage(detector, img, true);
    }

    if (found) {
      onBarcodeDecoded(found);
    } else {
      setStatus(
        el.lookupStatus,
        'No clear barcode found in that photo. Take a closer, sharp photo of the 978… barcode — or type the ISBN/title below.',
        'error'
      );
    }
  } catch (err) {
    setStatus(el.lookupStatus, err.message || 'Could not scan photo.', 'error');
  }
}

function loadImageFromFile(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not load selected image.'));
    };
    img.src = url;
  });
}

async function detectBarcodeInImage(detector, img, rotate90) {
  const maxDim = 1600;
  let w = img.naturalWidth || img.width;
  let h = img.naturalHeight || img.height;
  if (w > maxDim || h > maxDim) {
    if (w >= h) {
      h = Math.round((h * maxDim) / w);
      w = maxDim;
    } else {
      w = Math.round((w * maxDim) / h);
      h = maxDim;
    }
  }

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });

  if (rotate90) {
    canvas.width = h;
    canvas.height = w;
    ctx.translate(h / 2, w / 2);
    ctx.rotate(Math.PI / 2);
    ctx.drawImage(img, -w / 2, -h / 2, w, h);
  } else {
    canvas.width = w;
    canvas.height = h;
    ctx.drawImage(img, 0, 0, w, h);
  }

  const barcodes = await detector.detect(canvas);
  return barcodes && barcodes.length ? pickBestIsbnBarcode(barcodes) : null;
}

/* ============================================================================
 * Direct Browser Book Lookup: Google Books + Open Library (Zero Shared-IP 429!)
 * ==========================================================================*/

async function lookupBook({ isbn = '', query = '' }) {
  if (state.isLookingUp) return;

  let cleanIsbn = String(isbn || '').replace(/[^0-9Xx]/g, '').toUpperCase();
  const cleanQuery = String(query || '').trim();

  // Auto-detect if the user typed an ISBN (with or without hyphens/spaces) in the search box
  if (!cleanIsbn && cleanQuery) {
    const digitsOnly = cleanQuery.replace(/[^0-9Xx]/g, '').toUpperCase();
    if (/^(97[89]\d{10}|\d{9}[\dX])$/.test(digitsOnly)) {
      cleanIsbn = digitsOnly;
    }
  }

  if (!cleanIsbn && !cleanQuery) {
    showToast('Scan a barcode or enter a title, author, or ISBN');
    return;
  }

  state.isLookingUp = true;
  el.lookupBtn.disabled = true;
  el.lookupBtn.textContent = '…';
  el.alternativesBox.classList.add('hidden');
  el.duplicateWarning.classList.add('hidden');
  setStatus(
    el.lookupStatus,
    cleanIsbn ? `Looking up ISBN ${cleanIsbn}…` : `Searching for "${cleanQuery}"…`,
    'info'
  );

  try {
    const res = cleanIsbn
      ? await lookupByIsbnDirect(cleanIsbn)
      : await lookupByQueryDirect(cleanQuery);

    fillSnapForm(res.book);
    setStatus(el.lookupStatus, res.sourceNote, res.found ? 'success' : 'error');
    renderAlternatives(res.alternatives);
    checkDuplicateInForm();

    if (res.found && res.book.title) {
      setTimeout(() => el.whyInput.focus(), 180);
    }
  } catch (err) {
    setStatus(el.lookupStatus, err.message || 'Lookup failed. You can still type details manually.', 'error');
  } finally {
    state.isLookingUp = false;
    el.lookupBtn.disabled = false;
    el.lookupBtn.textContent = 'Find';
  }
}

async function lookupByIsbnDirect(isbn) {
  // Query Google Books (strict + broad for HK/TW Chinese books) and Open Library in parallel
  const [gbStrict, gbBroad, olBook, olSearch] = await Promise.all([
    fetchGoogleBooksClient(`isbn:${isbn}`, 5),
    fetchGoogleBooksClient(isbn, 5),
    fetchOpenLibraryIsbnClient(isbn),
    fetchOpenLibrarySearchClient(`isbn=${encodeURIComponent(isbn)}`)
  ]);

  const combined = [...gbStrict.books, ...gbBroad.books];
  let sourceNames = [];
  if (combined.length > 0) sourceNames.push('Google Books');

  if (olBook) {
    if (combined.length === 0) {
      combined.push(olBook);
      sourceNames.push('Open Library');
    } else {
      // Enrich missing fields in the top match
      const top = combined[0];
      if (!top.author && olBook.author) top.author = olBook.author;
      if (!top.publisher && olBook.publisher) top.publisher = olBook.publisher;
      if (!top.year && olBook.year) top.year = olBook.year;
    }
  }

  if (olSearch.length > 0) {
    combined.push(...olSearch);
    if (!sourceNames.includes('Open Library')) sourceNames.push('Open Library');
  }

  combined.forEach((b) => {
    if (!b.isbn) b.isbn = isbn;
  });

  const unique = deduplicateBooks(combined);

  if (unique.length === 0) {
    const rateNote = gbStrict.rateLimited
      ? ' (Google Books temporarily rate-limited)'
      : '';
    return {
      found: false,
      book: { title: '', author: '', publisher: '', year: '', isbn },
      alternatives: [],
      sourceNote: `ISBN ${isbn} read, but not found in free book databases${rateNote}. Try searching by book title or enter details below.`
    };
  }

  return {
    found: true,
    book: unique[0],
    alternatives: unique.slice(0, 5),
    sourceNote: `Found via ${sourceNames.join(' + ')} (ISBN ${isbn})`
  };
}

async function lookupByQueryDirect(query) {
  const [gbRes, olRes] = await Promise.all([
    fetchGoogleBooksClient(query, 6),
    fetchOpenLibrarySearchClient(`q=${encodeURIComponent(query)}`)
  ]);

  const combined = [...gbRes.books, ...olRes];
  const unique = deduplicateBooks(combined);

  if (unique.length === 0) {
    return {
      found: false,
      book: { title: query, author: '', publisher: '', year: '', isbn: '' },
      alternatives: [],
      sourceNote: `No results found for "${query}". You can enter the details manually below.`
    };
  }

  return {
    found: true,
    book: unique[0],
    alternatives: unique.slice(0, 5),
    sourceNote: `Found ${unique.length} match${unique.length > 1 ? 'es' : ''} — tap another edition below if needed`
  };
}

async function fetchGoogleBooksClient(q, maxResults) {
  try {
    const url = `https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(q)}&maxResults=${maxResults || 5}&printType=books`;
    const resp = await fetch(url);
    if (resp.status === 429) {
      return { books: [], rateLimited: true };
    }
    if (!resp.ok) return { books: [], rateLimited: false };

    const json = await resp.json();
    const books = (json.items || []).map((item) => {
      const v = item.volumeInfo || {};
      let title = String(v.title || '').trim();
      if (v.subtitle && !title.includes(v.subtitle)) {
        const sep = /[\u4e00-\u9fff]/.test(title) ? '：' : ': ';
        title = title + sep + String(v.subtitle).trim();
      }
      const ids = Array.isArray(v.industryIdentifiers) ? v.industryIdentifiers : [];
      const isbn13 = ids.find((i) => i.type === 'ISBN_13');
      const isbn10 = ids.find((i) => i.type === 'ISBN_10');
      const yearMatch = String(v.publishedDate || '').match(/\b(1\d{3}|20\d{2})\b/);
      return {
        title,
        author: Array.isArray(v.authors) ? v.authors.join(', ') : '',
        publisher: String(v.publisher || '').trim(),
        year: yearMatch ? yearMatch[1] : '',
        isbn: ((isbn13 && isbn13.identifier) || (isbn10 && isbn10.identifier) || '').replace(/[^0-9Xx]/g, '').toUpperCase()
      };
    }).filter((b) => b.title);

    return { books, rateLimited: false };
  } catch {
    return { books: [], rateLimited: false };
  }
}

async function fetchOpenLibraryIsbnClient(isbn) {
  try {
    const url = `https://openlibrary.org/api/books?bibkeys=ISBN:${encodeURIComponent(isbn)}&format=json&jscmd=data`;
    const resp = await fetch(url);
    if (!resp.ok) return null;
    const json = await resp.json();
    const entry = json[`ISBN:${isbn}`];
    if (!entry || !entry.title) return null;

    let title = String(entry.title).trim();
    if (entry.subtitle) {
      const sep = /[\u4e00-\u9fff]/.test(title) ? '：' : ': ';
      title += sep + String(entry.subtitle).trim();
    }
    const yearMatch = String(entry.publish_date || '').match(/\b(1\d{3}|20\d{2})\b/);
    return {
      title,
      author: Array.isArray(entry.authors) ? entry.authors.map((a) => a.name).filter(Boolean).join(', ') : '',
      publisher: Array.isArray(entry.publishers) && entry.publishers.length ? String(entry.publishers[0].name || '').trim() : '',
      year: yearMatch ? yearMatch[1] : '',
      isbn
    };
  } catch {
    return null;
  }
}

async function fetchOpenLibrarySearchClient(queryParam) {
  try {
    const url = `https://openlibrary.org/search.json?${queryParam}&limit=5&fields=title,author_name,publisher,first_publish_year,isbn`;
    const resp = await fetch(url);
    if (!resp.ok) return [];
    const json = await resp.json();
    return (json.docs || []).map((doc) => {
      const isbns = Array.isArray(doc.isbn) ? doc.isbn : [];
      const isbn13 = isbns.find((i) => /^97[89]\d{10}$/.test(String(i).replace(/[^0-9]/g, '')));
      return {
        title: String(doc.title || '').trim(),
        author: Array.isArray(doc.author_name) ? doc.author_name.slice(0, 3).join(', ') : '',
        publisher: Array.isArray(doc.publisher) && doc.publisher.length ? String(doc.publisher[0]).trim() : '',
        year: doc.first_publish_year ? String(doc.first_publish_year) : '',
        isbn: String(isbn13 || isbns[0] || '').replace(/[^0-9Xx]/g, '').toUpperCase()
      };
    }).filter((b) => b.title);
  } catch {
    return [];
  }
}

function deduplicateBooks(list) {
  const unique = [];
  const seen = new Set();
  for (const item of list) {
    const key = item.isbn || `${normalizeText(item.title)}|${normalizeText(item.publisher)}`;
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(item);
    }
  }
  return unique;
}

function fillSnapForm(book) {
  el.titleInput.value = book.title || '';
  el.authorInput.value = book.author || '';
  el.publisherInput.value = book.publisher || '';
  el.yearInput.value = book.year || '';
  el.isbnInput.value = book.isbn || '';
}

function renderAlternatives(alternatives) {
  el.alternativesList.innerHTML = '';
  if (!alternatives || alternatives.length <= 1) {
    el.alternativesBox.classList.add('hidden');
    return;
  }

  alternatives.forEach((alt) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'alt-chip';

    const metaParts = [alt.author, alt.publisher, alt.year, alt.isbn ? `ISBN ${alt.isbn}` : '']
      .filter(Boolean)
      .join(' · ');

    const strong = document.createElement('strong');
    strong.textContent = alt.title || 'Untitled';
    const span = document.createElement('span');
    span.textContent = metaParts || 'Tap to apply';

    btn.appendChild(strong);
    btn.appendChild(span);

    btn.addEventListener('click', () => {
      fillSnapForm(alt);
      checkDuplicateInForm();
      showToast('Applied book details');
    });

    el.alternativesList.appendChild(btn);
  });

  el.alternativesBox.classList.remove('hidden');
}

function checkDuplicateInForm() {
  const isbn = el.isbnInput.value.replace(/[^0-9Xx]/g, '').toUpperCase();
  const titleNorm = normalizeText(el.titleInput.value);

  if (!isbn && titleNorm.length < 3) {
    el.duplicateWarning.classList.add('hidden');
    return;
  }

  const match = state.books.find((b) => {
    const bIsbn = String(b.isbn || '').replace(/[^0-9Xx]/g, '').toUpperCase();
    if (isbn && bIsbn && isbn === bIsbn) return true;
    const bTitle = normalizeText(b.title);
    return titleNorm && bTitle && bTitle === titleNorm;
  });

  if (match) {
    el.duplicateWarning.textContent = `Heads up: "${match.title}" is already in your list (added ${match.addedDate || 'earlier'}).`;
    el.duplicateWarning.classList.remove('hidden');
  } else {
    el.duplicateWarning.classList.add('hidden');
  }
}

function resetSnapView() {
  stopLiveScanner();
  el.lookupInput.value = '';
  el.bookForm.reset();
  el.lookupStatus.classList.add('hidden');
  el.alternativesBox.classList.add('hidden');
  el.duplicateWarning.classList.add('hidden');
}

/* ============================================================================
 * Book CRUD Operations (Google Sheets via Apps Script)
 * ==========================================================================*/

async function handleAddBook(e) {
  e.preventDefault();
  if (!ensureConfiguredOrWarn()) return;

  const book = {
    title: el.titleInput.value.trim(),
    author: el.authorInput.value.trim(),
    publisher: el.publisherInput.value.trim(),
    year: el.yearInput.value.trim(),
    isbn: el.isbnInput.value.trim(),
    whyInterested: el.whyInput.value.trim()
  };

  if (!book.title) {
    showToast('Please enter a book title');
    el.titleInput.focus();
    return;
  }

  el.saveBookBtn.disabled = true;
  el.saveBookBtn.textContent = 'Saving to Google Sheet…';

  try {
    const res = await callApi('add', { book });
    state.books.unshift(res.book);
    saveBooksToCache();
    renderBooksList();
    resetSnapView();
    showToast('Saved to your Book List!');
    switchTab('books');
  } catch (err) {
    showToast(err.message || 'Failed to save book');
  } finally {
    el.saveBookBtn.disabled = false;
    el.saveBookBtn.textContent = 'Save to My Book List';
  }
}

async function fetchBooks({ silent = false } = {}) {
  if (!isConfigured()) return;

  state.isSyncing = true;
  el.refreshBtn.classList.add('spinning');
  if (!silent && state.books.length === 0) {
    el.booksLoading.classList.remove('hidden');
    el.booksEmpty.classList.add('hidden');
  }

  try {
    const res = await callApi('list');
    state.books = Array.isArray(res.books) ? res.books : [];
    saveBooksToCache();
    renderBooksList();
    if (!silent) showToast('Synced with Google Sheet');
  } catch (err) {
    if (!silent) showToast(err.message || 'Sync failed');
  } finally {
    state.isSyncing = false;
    el.refreshBtn.classList.remove('spinning');
    el.booksLoading.classList.add('hidden');
  }
}

function loadCachedBooks() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.BOOKS_CACHE);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        state.books = parsed;
      }
    }
  } catch {
    state.books = [];
  }
  renderBooksList();
}

function saveBooksToCache() {
  try {
    localStorage.setItem(STORAGE_KEYS.BOOKS_CACHE, JSON.stringify(state.books));
    localStorage.setItem(STORAGE_KEYS.LAST_SYNC, new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
  } catch {
    // Ignore storage quota errors
  }
}

function renderBooksList() {
  const query = el.searchInput.value.trim().toLowerCase();
  const total = state.books.length;

  if (total > 0) {
    el.navBadge.textContent = total > 99 ? '99+' : String(total);
    el.navBadge.classList.remove('hidden');
  } else {
    el.navBadge.classList.add('hidden');
  }

  const filtered = query
    ? state.books.filter((b) =>
        [b.title, b.author, b.publisher, b.year, b.isbn, b.whyInterested]
          .some((field) => String(field || '').toLowerCase().includes(query))
      )
    : state.books;

  el.bookCountLabel.textContent = query
    ? `${filtered.length} of ${total} ${total === 1 ? 'book' : 'books'}`
    : `${total} ${total === 1 ? 'book' : 'books'}`;

  const lastSync = localStorage.getItem(STORAGE_KEYS.LAST_SYNC);
  el.syncMetaLabel.textContent = lastSync ? `Synced ${lastSync}` : '';

  el.booksList.innerHTML = '';

  if (filtered.length === 0) {
    el.booksEmpty.classList.remove('hidden');
    el.booksEmpty.querySelector('h3').textContent = query ? 'No matching books' : 'No books yet';
    el.booksEmpty.querySelector('p').textContent = query
      ? 'Try a different keyword or clear your search.'
      : 'Scan a barcode or search for your first book in the Scan tab.';
    return;
  }

  el.booksEmpty.classList.add('hidden');

  const frag = document.createDocumentFragment();
  filtered.forEach((book) => {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'book-card';

    const top = document.createElement('div');
    top.className = 'book-card-top';

    const title = document.createElement('h3');
    title.className = 'book-card-title';
    title.textContent = book.title || 'Untitled';
    top.appendChild(title);

    if (book.addedDate) {
      const date = document.createElement('span');
      date.className = 'book-card-date';
      date.textContent = book.addedDate;
      top.appendChild(date);
    }

    card.appendChild(top);

    if (book.author) {
      const author = document.createElement('p');
      author.className = 'book-card-author';
      author.textContent = book.author;
      card.appendChild(author);
    }

    const pills = [
      book.publisher,
      book.year,
      book.isbn ? `ISBN ${book.isbn}` : ''
    ].filter(Boolean);

    if (pills.length) {
      const meta = document.createElement('div');
      meta.className = 'book-card-meta';
      pills.forEach((text) => {
        const span = document.createElement('span');
        span.className = 'meta-pill';
        span.textContent = text;
        meta.appendChild(span);
      });
      card.appendChild(meta);
    }

    if (book.whyInterested) {
      const why = document.createElement('p');
      why.className = 'book-card-why';
      why.textContent = book.whyInterested;
      card.appendChild(why);
    }

    card.addEventListener('click', () => openEditModal(book));
    frag.appendChild(card);
  });

  el.booksList.appendChild(frag);
}

/* ============================================================================
 * Edit & Delete Modal
 * ==========================================================================*/

function openEditModal(book) {
  el.editIdInput.value = book.id;
  el.modalDate.textContent = book.addedDate ? `Added ${book.addedDate}` : '';
  el.editTitleInput.value = book.title || '';
  el.editAuthorInput.value = book.author || '';
  el.editPublisherInput.value = book.publisher || '';
  el.editYearInput.value = book.year || '';
  el.editIsbnInput.value = book.isbn || '';
  el.editWhyInput.value = book.whyInterested || '';
  el.editModal.classList.remove('hidden');
  document.body.style.overflow = 'hidden';
}

function closeEditModal() {
  el.editModal.classList.add('hidden');
  document.body.style.overflow = '';
}

async function handleUpdateBook(e) {
  e.preventDefault();
  if (!ensureConfiguredOrWarn()) return;

  const book = {
    id: el.editIdInput.value,
    title: el.editTitleInput.value.trim(),
    author: el.editAuthorInput.value.trim(),
    publisher: el.editPublisherInput.value.trim(),
    year: el.editYearInput.value.trim(),
    isbn: el.editIsbnInput.value.trim(),
    whyInterested: el.editWhyInput.value.trim()
  };

  if (!book.title) {
    showToast('Book title cannot be empty');
    return;
  }

  el.updateBookBtn.disabled = true;
  el.updateBookBtn.textContent = 'Saving…';

  try {
    const res = await callApi('update', { book });
    const idx = state.books.findIndex((b) => b.id === book.id);
    if (idx !== -1) {
      state.books[idx] = res.book;
    }
    saveBooksToCache();
    renderBooksList();
    closeEditModal();
    showToast('Book updated');
  } catch (err) {
    showToast(err.message || 'Update failed');
  } finally {
    el.updateBookBtn.disabled = false;
    el.updateBookBtn.textContent = 'Save Changes';
  }
}

async function handleDeleteBook() {
  const id = el.editIdInput.value;
  const title = el.editTitleInput.value.trim() || 'this book';
  if (!id) return;

  const confirmed = window.confirm(`Delete "${title}" from your Google Sheet?`);
  if (!confirmed) return;

  el.deleteBookBtn.disabled = true;
  el.deleteBookBtn.textContent = 'Deleting…';

  try {
    await callApi('delete', { id });
    state.books = state.books.filter((b) => b.id !== id);
    saveBooksToCache();
    renderBooksList();
    closeEditModal();
    showToast('Book deleted');
  } catch (err) {
    showToast(err.message || 'Delete failed');
  } finally {
    el.deleteBookBtn.disabled = false;
    el.deleteBookBtn.textContent = 'Delete Book';
  }
}

/* ============================================================================
 * Utilities
 * ==========================================================================*/

function setStatus(node, message, type) {
  node.textContent = message;
  node.className = `status-pill ${type}`;
  node.classList.remove('hidden');
}

function showToast(message) {
  clearTimeout(state.toastTimer);
  el.toast.textContent = message;
  el.toast.classList.remove('hidden');
  state.toastTimer = setTimeout(() => {
    el.toast.classList.add('hidden');
  }, 2800);
}

function normalizeText(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[\s\-_:：,，.。!！?？'"「」『』（）()《》]/g, '');
}

function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}

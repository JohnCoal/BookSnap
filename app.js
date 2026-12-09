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
  scanner: null,
  isCameraRunning: false,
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
    'barcodePhotoInput', 'scannerIdle', 'scannerActive',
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
 * API Layer (CORS-safe for iOS Safari -> Google Apps Script)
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
    throw new Error('Unexpected response from Apps Script. Make sure deployment access is set to "Anyone".');
  }

  if (!data.ok) {
    throw new Error(data.error || 'Request failed.');
  }
  return data;
}

/* ============================================================================
 * ISBN Barcode Scanning (Live Camera + Photo Fallback)
 * ==========================================================================*/

function getBarcodeFormats() {
  if (typeof Html5QrcodeSupportedFormats === 'undefined') return undefined;
  return [
    Html5QrcodeSupportedFormats.EAN_13,
    Html5QrcodeSupportedFormats.EAN_8,
    Html5QrcodeSupportedFormats.UPC_A,
    Html5QrcodeSupportedFormats.CODE_128
  ];
}

async function startLiveScanner() {
  if (typeof Html5Qrcode === 'undefined') {
    showToast('Scanner library is still loading — try again or use Search');
    return;
  }

  el.scannerIdle.classList.add('hidden');
  el.scannerActive.classList.remove('hidden');
  el.lookupStatus.classList.add('hidden');

  try {
    const formatsToSupport = getBarcodeFormats();
    state.scanner = new Html5Qrcode('barcodeReader', formatsToSupport ? { formatsToSupport } : undefined);

    await state.scanner.start(
      { facingMode: 'environment' },
      {
        fps: 10,
        qrbox: (viewfinderWidth, viewfinderHeight) => ({
          width: Math.min(280, Math.floor(viewfinderWidth * 0.85)),
          height: Math.min(130, Math.floor(viewfinderHeight * 0.45))
        }),
        aspectRatio: 1.4
      },
      onBarcodeDecoded,
      () => {}
    );

    state.isCameraRunning = true;
  } catch (err) {
    el.scannerActive.classList.add('hidden');
    el.scannerIdle.classList.remove('hidden');
    setStatus(
      el.lookupStatus,
      'Could not open live camera. Allow camera permission in Safari, or use "Take / Pick Photo of Barcode".',
      'error'
    );
  }
}

async function stopLiveScanner() {
  if (state.scanner && state.isCameraRunning) {
    try {
      await state.scanner.stop();
      state.scanner.clear();
    } catch {
      // Ignore stop errors
    }
  }
  state.scanner = null;
  state.isCameraRunning = false;
  el.scannerActive.classList.add('hidden');
  el.scannerIdle.classList.remove('hidden');
}

async function onBarcodeDecoded(decodedText) {
  const cleaned = String(decodedText || '').replace(/[^0-9Xx]/g, '').toUpperCase();
  if (!cleaned || cleaned.length < 10) return;

  if (navigator.vibrate) {
    try { navigator.vibrate(60); } catch {}
  }

  await stopLiveScanner();
  el.lookupInput.value = cleaned;
  showToast(`Scanned ISBN: ${cleaned}`);
  lookupBook({ isbn: cleaned });
}

async function handleBarcodePhotoSelected(e) {
  const file = e.target.files && e.target.files[0];
  e.target.value = '';
  if (!file) return;

  if (typeof Html5Qrcode === 'undefined') {
    showToast('Scanner library is still loading — please try again');
    return;
  }

  setStatus(el.lookupStatus, 'Reading barcode from photo…', 'info');

  const formatsToSupport = getBarcodeFormats();
  const fileScanner = new Html5Qrcode('photoScanReader', formatsToSupport ? { formatsToSupport } : undefined);

  try {
    const decodedText = await fileScanner.scanFile(file, false);
    fileScanner.clear();
    const cleaned = String(decodedText || '').replace(/[^0-9Xx]/g, '').toUpperCase();
    el.lookupInput.value = cleaned;
    showToast(`Read ISBN: ${cleaned}`);
    await lookupBook({ isbn: cleaned });
  } catch {
    try { fileScanner.clear(); } catch {}
    setStatus(
      el.lookupStatus,
      'Could not detect a clear barcode in that photo. Try a closer, well-lit shot of the ISBN barcode — or type the title/ISBN below.',
      'error'
    );
  }
}

/* ============================================================================
 * Free Book Lookup (Google Books + Open Library)
 * ==========================================================================*/

async function lookupBook({ isbn = '', query = '' }) {
  if (state.isLookingUp) return;
  state.isLookingUp = true;
  el.lookupBtn.disabled = true;
  el.lookupBtn.textContent = '…';
  el.alternativesBox.classList.add('hidden');
  el.duplicateWarning.classList.add('hidden');
  setStatus(el.lookupStatus, isbn ? `Looking up ISBN ${isbn}…` : `Searching for "${query}"…`, 'info');

  try {
    let res;
    if (isConfigured()) {
      // Use Apps Script backend (combines Google Books + Open Library)
      res = await callApi('lookup', { isbn, query });
    } else {
      // Allow testing lookup directly via public Google Books API even before Sheet setup
      res = await directGoogleBooksLookup(isbn, query);
    }

    const book = res.book || {};
    fillSnapForm(book);

    setStatus(
      el.lookupStatus,
      res.sourceNote || (res.found ? 'Book found! Review details and add your note.' : 'No match found — you can fill details manually.'),
      res.found ? 'success' : 'error'
    );

    renderAlternatives(res.alternatives || []);
    checkDuplicateInForm();

    if (book.title) {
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

async function directGoogleBooksLookup(isbn, query) {
  const cleanIsbn = String(isbn || '').replace(/[^0-9Xx]/g, '').toUpperCase();
  const q = cleanIsbn ? `isbn:${cleanIsbn}` : query;
  const url = `https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(q)}&maxResults=5&printType=books`;
  const resp = await fetch(url);
  if (!resp.ok) throw new Error('Book lookup service unavailable right now.');
  const json = await resp.json();
  const items = (json.items || []).map((it) => {
    const v = it.volumeInfo || {};
    let title = (v.title || '').trim();
    if (v.subtitle && !title.includes(v.subtitle)) {
      title += (/[\u4e00-\u9fff]/.test(title) ? '：' : ': ') + v.subtitle.trim();
    }
    const ids = v.industryIdentifiers || [];
    const isbn13 = ids.find((i) => i.type === 'ISBN_13');
    const isbn10 = ids.find((i) => i.type === 'ISBN_10');
    const yearMatch = String(v.publishedDate || '').match(/\b(1\d{3}|20\d{2})\b/);
    return {
      title,
      author: Array.isArray(v.authors) ? v.authors.join(', ') : '',
      publisher: (v.publisher || '').trim(),
      year: yearMatch ? yearMatch[1] : '',
      isbn: (isbn13 && isbn13.identifier) || (isbn10 && isbn10.identifier) || cleanIsbn
    };
  }).filter((b) => b.title);

  if (items.length === 0) {
    return {
      ok: true,
      found: false,
      book: { title: cleanIsbn ? '' : query, author: '', publisher: '', year: '', isbn: cleanIsbn },
      alternatives: [],
      sourceNote: 'No results found on Google Books. You can enter the details manually.'
    };
  }
  return {
    ok: true,
    found: true,
    book: items[0],
    alternatives: items,
    sourceNote: `Found ${items.length} match${items.length > 1 ? 'es' : ''} on Google Books`
  };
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
 * Book CRUD Operations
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

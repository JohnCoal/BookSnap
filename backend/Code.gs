/**
 * BookSnap — Google Apps Script Backend (Zero API Key Edition)
 *
 * Attached to your "BookSnap — My Book List" Google Sheet.
 * Handles:
 *  - Free book lookup by ISBN or Title/Author via Google Books API + Open Library API (NO API key needed!)
 *  - CRUD operations (list, add, update, delete) directly on the "Books" sheet
 *  - Simple passcode authentication via Script Properties
 *
 * Required Script Property (Project Settings -> Script Properties):
 *  - APP_PASSCODE : A personal passcode you choose (e.g., mybooks2026)
 *
 * Optional Script Properties (only if you later want AI front-cover photo recognition):
 *  - AI_API_KEY   : API key for OpenRouter, Groq, Z.ai, or OpenAI
 *  - AI_BASE_URL  : Defaults to "https://openrouter.ai/api/v1/chat/completions"
 *  - AI_MODEL     : Defaults to "openrouter/free"
 */

const SHEET_NAME = 'Books';
const HEADERS = [
  'ID',
  'Added Date',
  'Title',
  'Author',
  'Publisher',
  'Year',
  'ISBN',
  "Why I'm Interested"
];

/**
 * Simple GET endpoint to verify the Web App deployment is alive.
 */
function doGet() {
  return jsonResponse({
    ok: true,
    service: 'BookSnap Backend',
    version: '2.0.0',
    message: 'Deployment is active. Use POST requests from the BookSnap PWA.'
  });
}

/**
 * Main POST router.
 * Note: The PWA sends Content-Type: text/plain;charset=utf-8 to avoid iOS Safari
 * CORS preflight issues with Google Apps Script redirects.
 */
function doPost(e) {
  try {
    if (!e || !e.postData || !e.postData.contents) {
      return jsonResponse({ ok: false, error: 'Missing request body.' });
    }

    let payload;
    try {
      payload = JSON.parse(e.postData.contents);
    } catch (parseErr) {
      return jsonResponse({ ok: false, error: 'Invalid JSON payload.' });
    }

    // Verify passcode before running any action
    const authError = verifyPasscode_(payload.passcode);
    if (authError) {
      return jsonResponse({ ok: false, error: authError, code: 'UNAUTHORIZED' });
    }

    const action = String(payload.action || '').trim();

    switch (action) {
      case 'ping':
        return jsonResponse({
          ok: true,
          message: 'Connected to BookSnap Sheet',
          hasVisionAi: Boolean(getProp_('AI_API_KEY'))
        });

      case 'list':
        return jsonResponse({ ok: true, books: listBooks_() });

      case 'lookup':
        return jsonResponse(lookupBook_(payload.isbn, payload.query));

      case 'add':
        return jsonResponse({ ok: true, book: addBook_(payload.book) });

      case 'update':
        return jsonResponse({ ok: true, book: updateBook_(payload.book) });

      case 'delete':
        return jsonResponse({ ok: true, deletedId: deleteBook_(payload.id) });

      default:
        return jsonResponse({ ok: false, error: 'Unknown action: ' + action });
    }
  } catch (err) {
    return jsonResponse({
      ok: false,
      error: err && err.message ? err.message : String(err)
    });
  }
}

/* ============================================================================
 * Authentication & Configuration Helpers
 * ==========================================================================*/

function getProp_(key) {
  return (PropertiesService.getScriptProperties().getProperty(key) || '').trim();
}

function verifyPasscode_(provided) {
  const expected = getProp_('APP_PASSCODE');
  if (!expected) {
    return 'APP_PASSCODE is not configured in Apps Script Project Settings -> Script Properties.';
  }
  if (!provided || String(provided).trim() !== expected) {
    return 'Incorrect passcode. Please check your passcode in Settings.';
  }
  return null;
}

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

/* ============================================================================
 * Google Sheets CRUD
 * ==========================================================================*/

function getBooksSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(SHEET_NAME);

  if (!sheet) {
    sheet = ss.insertSheet(SHEET_NAME);
  }

  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]);
    sheet.setFrozenRows(1);
  }

  return sheet;
}

function rowToBook_(row) {
  return {
    id: String(row[0] || ''),
    addedDate: formatDateValue_(row[1]),
    title: String(row[2] || ''),
    author: String(row[3] || ''),
    publisher: String(row[4] || ''),
    year: String(row[5] || ''),
    isbn: String(row[6] || ''),
    whyInterested: String(row[7] || '')
  };
}

function formatDateValue_(val) {
  if (!val) return '';
  if (val instanceof Date) {
    return Utilities.formatDate(val, Session.getScriptTimeZone() || 'Asia/Hong_Kong', 'yyyy-MM-dd');
  }
  return String(val);
}

function listBooks_() {
  const sheet = getBooksSheet_();
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return [];

  const values = sheet.getRange(2, 1, lastRow - 1, HEADERS.length).getValues();
  const books = [];

  for (let i = values.length - 1; i >= 0; i--) {
    const row = values[i];
    if (!row[0] && !row[2]) continue;
    books.push(rowToBook_(row));
  }

  return books;
}

function addBook_(book) {
  if (!book || !String(book.title || '').trim()) {
    throw new Error('Book title is required.');
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const sheet = getBooksSheet_();
    const id = 'bk_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);
    const today = Utilities.formatDate(new Date(), Session.getScriptTimeZone() || 'Asia/Hong_Kong', 'yyyy-MM-dd');

    const record = {
      id: id,
      addedDate: today,
      title: cleanText_(book.title),
      author: cleanText_(book.author),
      publisher: cleanText_(book.publisher),
      year: cleanYear_(book.year),
      isbn: cleanIsbn_(book.isbn),
      whyInterested: cleanText_(book.whyInterested)
    };

    const nextRow = sheet.getLastRow() + 1;
    const range = sheet.getRange(nextRow, 1, 1, HEADERS.length);

    // Format Date, Year, and ISBN as plain text so Sheets never turns ISBN into 9.78E+12
    sheet.getRange(nextRow, 2, 1, 1).setNumberFormat('@');
    sheet.getRange(nextRow, 6, 1, 2).setNumberFormat('@');

    range.setValues([[
      record.id,
      record.addedDate,
      record.title,
      record.author,
      record.publisher,
      record.year,
      record.isbn,
      record.whyInterested
    ]]);

    sheet.getRange(nextRow, 8).setWrap(true);

    return record;
  } finally {
    lock.releaseLock();
  }
}

function updateBook_(book) {
  if (!book || !book.id) {
    throw new Error('Book ID is required for update.');
  }
  if (!String(book.title || '').trim()) {
    throw new Error('Book title cannot be empty.');
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const sheet = getBooksSheet_();
    const rowIndex = findRowById_(sheet, book.id);
    if (rowIndex === -1) {
      throw new Error('Book not found. It may have been deleted.');
    }

    const existingAddedDate = formatDateValue_(sheet.getRange(rowIndex, 2).getValue());

    const updated = {
      id: String(book.id),
      addedDate: existingAddedDate,
      title: cleanText_(book.title),
      author: cleanText_(book.author),
      publisher: cleanText_(book.publisher),
      year: cleanYear_(book.year),
      isbn: cleanIsbn_(book.isbn),
      whyInterested: cleanText_(book.whyInterested)
    };

    sheet.getRange(rowIndex, 6, 1, 2).setNumberFormat('@');
    sheet.getRange(rowIndex, 1, 1, HEADERS.length).setValues([[
      updated.id,
      updated.addedDate,
      updated.title,
      updated.author,
      updated.publisher,
      updated.year,
      updated.isbn,
      updated.whyInterested
    ]]);

    return updated;
  } finally {
    lock.releaseLock();
  }
}

function deleteBook_(id) {
  if (!id) {
    throw new Error('Book ID is required for deletion.');
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const sheet = getBooksSheet_();
    const rowIndex = findRowById_(sheet, id);
    if (rowIndex === -1) {
      throw new Error('Book not found.');
    }

    sheet.deleteRow(rowIndex);
    return String(id);
  } finally {
    lock.releaseLock();
  }
}

function findRowById_(sheet, id) {
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return -1;

  const ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
  const target = String(id).trim();
  for (let i = 0; i < ids.length; i++) {
    if (String(ids[i][0]).trim() === target) {
      return i + 2;
    }
  }
  return -1;
}

/* ============================================================================
 * Free Book Lookup: Google Books API + Open Library API (No API Key Needed!)
 * ==========================================================================*/

function lookupBook_(rawIsbn, rawQuery) {
  let isbn = cleanIsbn_(rawIsbn);
  const query = cleanText_(rawQuery);

  // If the user typed an ISBN directly into the search box, treat it as an ISBN lookup
  if (!isbn && query) {
    const digitsOnly = cleanIsbn_(query);
    if (/^(97[89]\d{10}|\d{9}[\dX])$/.test(digitsOnly)) {
      isbn = digitsOnly;
    }
  }

  if (!isbn && !query) {
    return { ok: false, error: 'Please scan a barcode or enter a title, author, or ISBN.' };
  }

  const matches = [];
  let sourceUsed = '';

  if (isbn) {
    // 1) Try strict Google Books ISBN lookup
    const gbStrict = fetchGoogleBooks_('isbn:' + isbn, 5);
    gbStrict.forEach(function (item) {
      if (!item.isbn) item.isbn = isbn;
      matches.push(item);
    });

    // 2) Fallback: bare ISBN query (helps find many HK/TW Chinese books indexed without ISBN metadata)
    if (matches.length === 0) {
      const gbBroad = fetchGoogleBooks_(isbn, 5);
      gbBroad.forEach(function (item) {
        if (!item.isbn) item.isbn = isbn;
        matches.push(item);
      });
    }

    if (matches.length > 0) {
      sourceUsed = 'Google Books';
    }

    // 3) Open Library fallback / enrichment (great for English & international editions)
    const olBook = fetchOpenLibraryByIsbn_(isbn);
    if (olBook) {
      if (matches.length === 0) {
        matches.push(olBook);
        sourceUsed = 'Open Library';
      } else {
        // Fill any missing fields in the top Google Books hit using Open Library
        const top = matches[0];
        if (!top.author && olBook.author) top.author = olBook.author;
        if (!top.publisher && olBook.publisher) top.publisher = olBook.publisher;
        if (!top.year && olBook.year) top.year = olBook.year;
        if (!top.isbn && olBook.isbn) top.isbn = olBook.isbn;
      }
    }

    if (matches.length === 0) {
      return {
        ok: true,
        found: false,
        book: {
          title: '',
          author: '',
          publisher: '',
          year: '',
          isbn: isbn
        },
        alternatives: [],
        sourceNote: 'Barcode read (ISBN ' + isbn + '), but no database match found. Try searching by title or type the details below.'
      };
    }

    const dedupedIsbn = deduplicateBooks_(matches);
    return {
      ok: true,
      found: true,
      book: dedupedIsbn[0],
      alternatives: dedupedIsbn.slice(0, 5),
      sourceNote: 'Found via ' + sourceUsed + ' (ISBN ' + isbn + ')'
    };
  }

  // Title / Author search
  const gbQuery = fetchGoogleBooks_(query, 6);
  const dedupedQuery = deduplicateBooks_(gbQuery);

  if (dedupedQuery.length === 0) {
    return {
      ok: true,
      found: false,
      book: {
        title: query,
        author: '',
        publisher: '',
        year: '',
        isbn: ''
      },
      alternatives: [],
      sourceNote: 'No results found for "' + query + '". You can enter the details manually below.'
    };
  }

  return {
    ok: true,
    found: true,
    book: dedupedQuery[0],
    alternatives: dedupedQuery.slice(0, 5),
    sourceNote: 'Found ' + dedupedQuery.length + ' match' + (dedupedQuery.length > 1 ? 'es' : '') + ' on Google Books'
  };
}

function fetchGoogleBooks_(query, maxResults) {
  try {
    const url = 'https://www.googleapis.com/books/v1/volumes?q=' +
      encodeURIComponent(query) + '&maxResults=' + (maxResults || 5) + '&printType=books';

    const res = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
    if (res.getResponseCode() !== 200) return [];

    const json = JSON.parse(res.getContentText());
    if (!json.items || !json.items.length) return [];

    const results = [];
    for (let i = 0; i < json.items.length; i++) {
      const vol = json.items[i].volumeInfo || {};
      const parsed = parseGoogleVolume_(vol);
      if (parsed.title) results.push(parsed);
    }
    return results;
  } catch (e) {
    return [];
  }
}

function parseGoogleVolume_(vol) {
  let title = cleanText_(vol.title);
  if (vol.subtitle && !title.includes(vol.subtitle)) {
    const sep = /[\u4e00-\u9fff]/.test(title) ? '：' : ': ';
    title = title + sep + cleanText_(vol.subtitle);
  }

  const author = Array.isArray(vol.authors) ? vol.authors.join(', ') : '';
  const publisher = cleanText_(vol.publisher);
  const year = cleanYear_(vol.publishedDate);
  const isbn = extractBestIsbn_(vol.industryIdentifiers);

  return {
    title: title,
    author: author,
    publisher: publisher,
    year: year,
    isbn: isbn
  };
}

function extractBestIsbn_(identifiers) {
  if (!Array.isArray(identifiers)) return '';
  let isbn10 = '';
  for (let i = 0; i < identifiers.length; i++) {
    const item = identifiers[i];
    if (item.type === 'ISBN_13' && item.identifier) {
      return cleanIsbn_(item.identifier);
    }
    if (item.type === 'ISBN_10' && item.identifier) {
      isbn10 = cleanIsbn_(item.identifier);
    }
  }
  return isbn10;
}

function fetchOpenLibraryByIsbn_(isbn) {
  try {
    const url = 'https://openlibrary.org/api/books?bibkeys=ISBN:' +
      encodeURIComponent(isbn) + '&format=json&jscmd=data';
    const res = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
    if (res.getResponseCode() !== 200) return null;

    const json = JSON.parse(res.getContentText());
    const entry = json['ISBN:' + isbn];
    if (!entry || !entry.title) return null;

    let title = cleanText_(entry.title);
    if (entry.subtitle) {
      const sep = /[\u4e00-\u9fff]/.test(title) ? '：' : ': ';
      title = title + sep + cleanText_(entry.subtitle);
    }

    const authors = Array.isArray(entry.authors)
      ? entry.authors.map(function (a) { return cleanText_(a.name); }).filter(Boolean).join(', ')
      : '';
    const publisher = Array.isArray(entry.publishers) && entry.publishers.length
      ? cleanText_(entry.publishers[0].name)
      : '';
    const year = cleanYear_(entry.publish_date);

    return {
      title: title,
      author: authors,
      publisher: publisher,
      year: year,
      isbn: isbn
    };
  } catch (e) {
    return null;
  }
}

function deduplicateBooks_(list) {
  const unique = [];
  const seen = {};
  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    const key = item.isbn || (normalizeForMatch_(item.title) + '|' + normalizeForMatch_(item.publisher));
    if (!seen[key]) {
      seen[key] = true;
      unique.push(item);
    }
  }
  return unique;
}

/* ============================================================================
 * Sanitization Helpers
 * ==========================================================================*/

function cleanText_(val) {
  return String(val || '').replace(/\s+/g, ' ').trim();
}

function cleanYear_(val) {
  const match = String(val || '').match(/\b(1[0-9]{3}|20[0-9]{2})\b/);
  return match ? match[1] : '';
}

function cleanIsbn_(val) {
  return String(val || '').replace(/[^0-9Xx]/g, '').toUpperCase();
}

function normalizeForMatch_(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[\s\-_:：,，.。!！?？'"「」『』（）()《》]/g, '');
}

/* ============================================================================
 * One-Click Setup Verification (Run this in Apps Script Editor!)
 * ==========================================================================*/

function testSetup() {
  const sheet = getBooksSheet_();
  const hasPasscode = Boolean(getProp_('APP_PASSCODE'));

  Logger.log('Sheet name: ' + sheet.getName() + ' (rows: ' + sheet.getLastRow() + ')');
  Logger.log('APP_PASSCODE configured: ' + hasPasscode);

  if (!hasPasscode) {
    Logger.log('ACTION NEEDED: Open Project Settings (gear icon) -> Script Properties and add APP_PASSCODE.');
  } else {
    Logger.log('All set! No API keys needed. Click Deploy -> New deployment -> Web app (Execute as: Me, Who has access: Anyone).');
  }
}

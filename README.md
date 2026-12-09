# BookSnap — iPhone Book Barcode Scanner & Reading Interest List

Scan the **ISBN barcode** on the back of any **Chinese or English** book (or search by title/author/ISBN) on your iPhone — **zero API keys required** — automatically fill **Title, Author, Publisher, Year, and ISBN** via the free **Google Books + Open Library** APIs, jot down **why you're interested**, and browse/search/edit/delete your book list stored directly in your **Google Sheet**.

---

## Project Structure

```text
BookSnap/
├── index.html          # iPhone PWA interface (Scan, My Books, Settings)
├── styles.css          # Mobile-first iOS styling with safe-area support
├── app.js              # Live ISBN barcode scanner, photo barcode scan, search, CRUD, offline cache
├── manifest.json       # PWA manifest for iPhone Home Screen install
├── sw.js               # Service Worker for fast app shell loading
├── icons/              # Home Screen & PWA icons (180px, 192px, 512px, SVG)
└── backend/
    └── Code.gs         # Google Apps Script backend to paste into your Google Sheet
```

---

## Your Google Sheet

Already created and formatted for you:

- **BookSnap — My Book List**: https://docs.google.com/spreadsheets/d/1GvhRC5Cxfe7MscKpl5l0J-fsEvzkgAHsu2h6Sjk7MTE/edit
- Tab name: `Books`
- Columns: `ID` | `Added Date` | `Title` | `Author` | `Publisher` | `Year` | `ISBN` | `Why I'm Interested`

---

## 3-Minute Setup Guide (No API Keys Needed!)

### Step 1: Attach the Backend to Your Google Sheet
1. Open your Google Sheet: [BookSnap — My Book List](https://docs.google.com/spreadsheets/d/1GvhRC5Cxfe7MscKpl5l0J-fsEvzkgAHsu2h6Sjk7MTE/edit).
2. In the top menu, click **Extensions → Apps Script**.
3. Delete any starter code in `Code.gs`, copy-paste the entire contents of `backend/Code.gs`, and press **Cmd + S** (Save).
4. Click **Project Settings** (gear icon ⚙️) on the left sidebar → scroll to **Script Properties** → click **Add script property**:
   - Property: `APP_PASSCODE` → Value: *(any personal passcode you choose, e.g. `mybooks2026`)*
5. Click **Save script properties**.
6. Go back to **Editor** (`< >` icon), choose `testSetup` in the function dropdown at the top, and click **Run** (approve Google's one-time permission prompt: *Advanced → Go to Untitled project (unsafe) → Allow*). Confirm the Execution log says `All set! No API keys needed.`

### Step 2: Deploy the Apps Script Web App
1. In Apps Script, click **Deploy → New deployment** (top right).
2. Click the gear icon next to *Select type* and choose **Web app**.
3. Set:
   - **Description**: `BookSnap v2`
   - **Execute as**: **Me**
   - **Who has access**: **Anyone** *(required so your iPhone PWA can connect without Google OAuth popups; your `APP_PASSCODE` protects all actions)*
4. Click **Deploy** and **copy the Web App URL** (ends with `/exec`).

> **Tip:** If you ever update `Code.gs` later, choose **Deploy → Manage deployments → Edit (pencil) → Version: New version → Deploy** so the same URL stays valid.

### Step 3: Host the iPhone PWA (Free HTTPS)

HTTPS is required on iPhone Safari for live camera barcode scanning. Choose either **GitHub Pages** or **Vercel**:

#### Option A — GitHub Pages
1. Create a new repository on GitHub (e.g. `booksnap`).
2. Upload the contents of the `BookSnap/` folder (keeping `index.html` at the root of the repo).
3. Go to **Settings → Pages → Build and deployment → Source: Deploy from a branch (`main`, `/ (root)`) → Save**.
4. Wait ~1 minute for your HTTPS URL: `https://<your-username>.github.io/booksnap/`.

#### Option B — Vercel
1. Go to [vercel.com](https://vercel.com) (sign in with GitHub or Google).
2. Import your `BookSnap` GitHub repo — **or** run `npx vercel` inside the `BookSnap` folder from Terminal.
3. You'll get a permanent HTTPS URL like `https://booksnap-xxx.vercel.app`.

### Step 4: Connect & Install on iPhone
1. Open your hosted HTTPS URL in **Safari** on your iPhone.
2. Go to the **Settings** tab:
   - Paste your **Apps Script Web App URL** (`.../exec`).
   - Enter your **Personal Passcode** (`APP_PASSCODE`).
   - Tap **Save & Test Connection** — you'll see a green confirmation banner.
3. Tap Safari's **Share** button → **Add to Home Screen** → **Add**.
4. Launch **BookSnap** from your Home Screen and scan your first book!

---

## Troubleshooting

- **"Could not open live camera"**: Make sure you opened the app via **HTTPS** (GitHub Pages / Vercel) and tapped **Allow** on Safari's camera prompt. You can also tap **Take / Pick Photo of Barcode** as an instant fallback.
- **Older / local book barcode not found in database**: BookSnap automatically fills in the scanned ISBN and lets you search by title right below (or type the title manually).
- **"Unexpected response from Apps Script"**: Confirm your Web App deployment has **Who has access** set to **Anyone** and that you pasted the `/exec` URL (not `/dev`).

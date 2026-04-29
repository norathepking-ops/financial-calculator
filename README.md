# Financial Calculator

A professional, full-screen financial calculator web app — fully compatible with the **Texas Instruments BA II Plus**.
Built as a single page application with a native-feeling UI, designed for mobile use.

## Features

### Standard arithmetic
- Basic operations: `+ − × ÷`, `=`
- `√x`, `x²`, `1/x`, `y^x`, `LN`, `e^x`, `x!`
- `+/−`, `%`, `Δ%`
- `nPr`, `nCr`, `RAND`
- `STO 0–9`, `RCL 0–9` memory cells (10 registers)
- `ROUND`, `FORMAT` (decimals 0–9)

### Time Value of Money (TVM)
- `N`, `I/Y`, `PV`, `PMT`, `FV` — solve for any one given the other four
- `P/Y`, `C/Y` — payments and compoundings per year (with C/Y ≠ P/Y handling)
- `BGN` / `END` annuity mode
- `xP/Y` (multiply entry by P/Y, store in N)
- `CLR TVM` — reset all TVM registers

### Worksheets
- **AMORT** — amortization schedule (BAL, PRN, INT for any P1–P2)
- **CF / NPV / IRR** — cash flow analysis with grouped frequencies
- **BOND** — bond pricing given coupon, yield, redemption, C/Y
- **DEPR** — depreciation (Straight-Line, SYD, Declining Balance)
- **STAT** — 1-var and 2-var statistics: mean, sample/population SD, regression (LIN, Ln, EXP, PWR), correlation
- **DATA** — data entry for STAT
- **PROFIT** — cost / sell price / margin solver
- **BRKEVN** — breakeven (FC, VC, P, PFT, Q)
- **DATE** — days between dates (actual & 30/360)
- **ICONV** — nominal ↔ effective interest conversion
- **MEM** — view all 10 memory cells
- **FORMAT** — set decimal display digits

### How to use the 2nd key
Each key has a **primary** function (white text) and a **secondary** function (gold text above).
- Press the primary key → primary function
- Press `2ND` → indicator lights → next key triggers its gold (secondary) function
- Press `2ND ENTER` again to toggle modes (e.g. BGN/END after `2ND PMT`)

### Verified accuracy
The TVM, NPV, IRR, Bond, ICONV, and combinatorics formulas have been unit-tested against published BA II Plus reference values (all within ±0.0001).

---

## Quick examples

### Example 1 — Mortgage payment
*"What is the monthly payment on a $200,000, 30-year mortgage at 6%?"*
1. `2ND PMT` → if `BGN` is shown, press `2ND ENTER` to switch to END
2. `2ND I/Y` → set `P/Y=12` `ENTER` `↓` `C/Y=12` `ENTER` `2ND CPT` (QUIT)
3. `360 N` `6 I/Y` `200000 PV` `0 FV` `CPT PMT` → **−1,199.10**

### Example 2 — Bond price
*"5% coupon, 10 years, semi-annual, yield 6%?"*
1. `2ND 9` (BOND)
2. `10 ENTER ↓ 5 ENTER ↓ 100 ENTER ↓ 2 ENTER ↓ 6 ENTER ↓ CPT` → **92.5613**

### Example 3 — IRR
*"Initial outflow −1000, then +500 each for 3 years"*
1. `CF` → `CF0 = −1000 ENTER ↓` `C01 = 500 ENTER ↓` `F01 = 3 ENTER`
2. `IRR` → **23.3753%**

---

## Deploy to GitHub Pages (so you can install on your phone)

### Step-by-step

1. **Create a new GitHub repository** (e.g. `financial-calculator`) — make it **public**.

2. **Upload all files** from this folder to your repo:
   - `index.html`
   - `styles.css`
   - `app.js`
   - `manifest.json`
   - `sw.js`
   - `icon-192.png`
   - `icon-512.png`
   - `README.md` (this file, optional)

   You can do this via the GitHub web UI:
   - Click **Add file → Upload files**
   - Drag-and-drop all the files above
   - Click **Commit changes**

3. **Enable GitHub Pages**:
   - Go to **Settings → Pages**
   - Under **Source**, select **Deploy from a branch**
   - Branch: `main` (or `master`), folder: `/ (root)`
   - Click **Save**
   - Wait ~1 minute. Your site URL will appear: `https://<your-username>.github.io/financial-calculator/`

4. **Open the URL on your phone** (Chrome on Android, Safari on iOS).

5. **Install as a home-screen app**:
   - **Android (Chrome)**: tap the `⋮` menu → **Add to Home screen** (or "Install app")
   - **iOS (Safari)**: tap **Share** → **Add to Home Screen**

   The calculator will now open full-screen like a native app, and works **offline** thanks to the service worker.

### Tips
- Lock orientation to portrait for the best experience.
- The first load needs internet; afterwards it works offline.
- To update: re-upload changed files to the repo. The service worker will auto-refresh on next reload.

---

## Keyboard shortcuts (desktop bonus)
- Digits `0–9`, `.`
- `+ − * /`, `Enter` or `=`, `Backspace` / `Esc` for clear
- `↑ ↓` to navigate worksheets

## License
Personal use. Not affiliated with Texas Instruments.

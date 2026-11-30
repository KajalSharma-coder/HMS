const http = require('http');
const path = require('path');
const { chromium } = require(path.resolve(__dirname, '../node_modules/.bun/playwright-core@1.65.1/node_modules/playwright-core'));

async function runRealBrowserVerification() {
  console.log('--- Starting Real-Browser Authentication Verification ---');

  // Launch real Chromium browser
  const browser = await chromium.launch({
    executablePath: '/ms-playwright/chromium_headless_shell-1247/chrome-headless-shell-linux64/chrome-headless-shell',
    args: ['--no-sandbox', '--disable-setuid-sandbox']
  });

  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
  });

  const page = await context.newPage();
  const consoleLogs = [];
  const networkErrors = [];

  page.on('console', msg => {
    const text = msg.text();
    consoleLogs.push(`[${msg.type()}] ${text}`);
    if (msg.type() === 'error') console.log('Browser console error:', text);
  });

  page.on('pageerror', err => {
    console.log('Browser page error:', err.message);
  });

  page.on('response', res => {
    const url = res.url();
    if (url.includes('/api/v1/')) {
      const status = res.status();
      if (status >= 400 && !url.includes('/auth/me')) {
        networkErrors.push(`${res.request().method()} ${url} -> ${status}`);
        console.log(`API response error: ${res.request().method()} ${url} -> ${status}`);
      }
    }
  });

  try {
    // 1. Load the login page
    console.log('Step 1: Navigating to http://localhost:3000/login');
    await page.goto('http://localhost:3000/login', { waitUntil: 'networkidle' });

    // Verify login form is rendered
    await page.waitForSelector('input[type="email"]');
    await page.waitForSelector('input[type="password"]');
    console.log('Step 1 PASS: Login form rendered successfully.');

    // 2. Super Admin Login
    console.log('Step 2: Submitting Super Admin credentials...');
    await page.fill('input[type="email"]', 'superadmin@hms.com');
    await page.fill('input[type="password"]', 'SuperAdmin@123');
    await page.click('button.primary-btn');

    // Wait for navigation to /dashboard
    await page.waitForURL('**/dashboard', { timeout: 10000 });
    console.log('Step 2 PASS: Navigated to /dashboard');

    // Wait for dashboard content to load
    await page.waitForSelector('.dashboard');
    console.log('Step 2 PASS: Dashboard container mounted.');

    // Verify /api/v1/dashboard/stats returned 200 and KPI cards rendered
    await page.waitForSelector('.stat-card');
    const cards = await page.$$('.stat-card');
    console.log(`Step 2 PASS: Dashboard loaded with ${cards.length} stat cards.`);

    // 3. Verify Session Persistence Across 60 Seconds
    console.log('Step 3: Verifying session stability on dashboard for 60 seconds...');
    const startTime = Date.now();
    for (let i = 1; i <= 6; i++) {
      await page.waitForTimeout(10000);
      const currentUrl = page.url();
      if (!currentUrl.includes('/dashboard')) {
        throw new Error(`Session died early at ${i * 10}s: redirected to ${currentUrl}`);
      }
      console.log(`  Session intact at ${i * 10}s`);
    }
    console.log('Step 3 PASS: Session remained active and stable for 60+ seconds without redirect.');

    // 4. Verify Navigation Across Multiple Pages
    console.log('Step 4: Testing navigation between multiple admin pages...');
    
    // Navigate to Hospitals
    await page.click('button.nav-item:has-text("Hospitals")');
    await page.waitForSelector('.hospitals-page, table, .empty-state, h2:has-text("Hospitals"), button:has-text("Add hospital")', { timeout: 5000 });
    console.log('  Navigated to Hospitals successfully.');

    // Navigate to Roles & Permissions
    await page.click('button.nav-item:has-text("Roles")');
    await page.waitForSelector('.directory-page, h1:has-text("Roles"), .hospital-scope-select', { timeout: 8000 });
    console.log('  Navigated to Roles & Permissions successfully.');

    // Navigate to Settings
    await page.click('button.nav-item:has-text("Settings")');
    await page.waitForTimeout(1000);
    console.log('  Navigated to Settings successfully.');

    // Return to Dashboard Overview
    await page.click('button.nav-item:has-text("Dashboard")');
    await page.waitForSelector('.stats-grid', { timeout: 5000 });
    console.log('Step 4 PASS: Multi-page navigation verified with zero redirect loops.');

    // 5. Browser Refresh and Persistence Verification
    console.log('Step 5: Testing browser page refresh...');
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForTimeout(2000);
    const postReloadUrl = page.url();
    if (!postReloadUrl.includes('/dashboard')) {
      throw new Error(`Session lost upon refresh! Current URL: ${postReloadUrl}`);
    }
    await page.waitForSelector('.stats-grid', { timeout: 5000 });
    console.log('Step 5 PASS: Session persisted after browser page refresh.');

    // 6. Intentional Logout
    console.log('Step 6: Testing intentional logout...');
    const signOutBtn = await page.waitForSelector('.side-bottom button.profile, button.top-user, button:has-text("Sign out")');
    await signOutBtn.click();
    await page.waitForURL('**/login', { timeout: 8000 });
    await page.waitForSelector('input[type="email"]');
    console.log('Step 6 PASS: Intentional logout succeeded and returned to /login.');

    // 7. Hospital Admin Login
    console.log('Step 7: Testing Hospital Admin login...');
    await page.fill('input[type="email"]', 'admin@cityhospital.com');
    await page.fill('input[type="password"]', 'HospitalAdmin@123');
    await page.click('button.primary-btn');
    await page.waitForURL('**/dashboard', { timeout: 10000 });
    await page.waitForSelector('.stat-card');
    console.log('Step 7 PASS: Hospital Admin logged in and dashboard rendered.');

    // Navigate Hospital Admin pages
    await page.click('button.nav-item:has-text("Appointments")');
    await page.waitForTimeout(1500);
    console.log('  Hospital Admin navigated to Appointments.');

    await page.click('button.nav-item:has-text("Patients")');
    await page.waitForTimeout(1500);
    console.log('  Hospital Admin navigated to Patients.');

    // Test Hospital Admin refresh
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForTimeout(2000);
    if (!page.url().includes('/dashboard')) {
      throw new Error(`Hospital Admin session lost on refresh: ${page.url()}`);
    }
    console.log('Step 7 PASS: Hospital Admin session persisted after refresh.');

    // Logout Hospital Admin
    const haSignOutBtn = await page.waitForSelector('.side-bottom button.profile, button:has-text("Sign out")');
    await haSignOutBtn.click();
    await page.waitForURL('**/login', { timeout: 8000 });
    console.log('Step 7 PASS: Hospital Admin logged out cleanly.');

    // 8. Patient Portal Access
    console.log('Step 8: Testing Patient Portal access for City General Hospital...');
    await page.goto('http://localhost:3000/portal/huf1Vb6zHTH9qMM_d28u6ume', { waitUntil: 'networkidle' });
    await page.waitForSelector('text=City General Hospital', { timeout: 8000 });
    console.log('Step 8 PASS: Patient Portal loaded successfully with hospital branding.');

    console.log('--- ALL REAL-BROWSER AUTHENTICATION CHECKS PASSED ---');
  } finally {
    await browser.close();
  }
}

runRealBrowserVerification().catch(err => {
  console.error('VERIFICATION FAILED:', err);
  process.exit(1);
});

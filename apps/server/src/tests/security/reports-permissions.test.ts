// apps/server/src/tests/security/reports-permissions.test.ts
// 
// Manual Security Test Script for Reports Module
// Run these tests with two browser sessions:
// - Session A: StatBid admin user
// - Session B: Windsor Plywood reports-only user
//
// Or use this script with curl/Postman by copying session cookies

/**
 * TEST INSTRUCTIONS:
 * 
 * 1. Open two incognito windows
 * 2. Window A: Log in with @statbid.com account (admin)
 * 3. Window B: Log in with @windsorplywood.ca account (reports only)
 * 4. Open DevTools > Network tab in both
 * 5. Run each test below and verify the expected result
 */

const BASE_URL = 'http://localhost:5000';

const testEndpoints = [
  // Reports endpoints (should work for reports users)
  {
    name: 'Reports: GA4 Executive Summary',
    method: 'POST',
    url: '/api/reports/head-office/ga4',
    body: {
      websiteId: '4608',
      startDate: '2026-02-01',
      endDate: '2026-02-25',
      comparison: 'year'
    },
    expectedForReportsUser: 200,
    expectedForNoPermUser: 403,
    expectedForLoggedOut: 401
  },
  {
    name: 'Reports: HubSpot Analytics',
    method: 'POST',
    url: '/api/reports/head-office/hubspot',
    body: {
      startDate: '2026-02-01',
      endDate: '2026-02-25'
    },
    expectedForReportsUser: 200,
    expectedForNoPermUser: 403,
    expectedForLoggedOut: 401
  },
  {
    name: 'Reports: Meta Analytics',
    method: 'POST',
    url: '/api/reports/head-office/meta',
    body: {
      startDate: '2026-02-01',
      endDate: '2026-02-25'
    },
    expectedForReportsUser: 200,
    expectedForNoPermUser: 403,
    expectedForLoggedOut: 401
  },
  
  // Dev-tools endpoints (should NOT work for reports-only users)
  {
    name: 'Dev-Tools: HubSpot Analytics (SHOULD FAIL for reports user)',
    method: 'POST',
    url: '/api/dev-tools/hubspot/analytics',
    body: {
      startDate: '2026-02-01',
      endDate: '2026-02-25'
    },
    expectedForReportsUser: 403, // MUST be 403
    expectedForAdminUser: 200,
    expectedForLoggedOut: 401
  },
  {
    name: 'Dev-Tools: GA4 (SHOULD FAIL for reports user)',
    method: 'POST',
    url: '/api/dev-tools/ga4/executive-summary',
    body: {
      websiteId: '4608',
      startDate: '2026-02-01',
      endDate: '2026-02-25'
    },
    expectedForReportsUser: 403, // MUST be 403
    expectedForAdminUser: 200,
    expectedForLoggedOut: 401
  },
  
  // Admin endpoints (should NOT work for reports-only users)
  {
    name: 'Admin: Get Modules (SHOULD FAIL for reports user)',
    method: 'GET',
    url: '/api/modules',
    body: null,
    expectedForReportsUser: 403, // MUST be 403
    expectedForAdminUser: 200,
    expectedForLoggedOut: 401
  },
  {
    name: 'Admin: Get Users (SHOULD FAIL for reports user)',
    method: 'GET',
    url: '/api/permissions/users',
    body: null,
    expectedForReportsUser: 403, // MUST be 403
    expectedForAdminUser: 200,
    expectedForLoggedOut: 401
  }
];

/**
 * Browser Console Test Script
 * Copy and paste this into the browser console while logged in
 */
const browserTestScript = `
// Run this in browser console to test endpoints
const tests = ${JSON.stringify(testEndpoints, null, 2)};

async function runSecurityTests() {
  console.log('🔒 Running Security Tests...\\n');
  
  for (const test of tests) {
    try {
      const options = {
        method: test.method,
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' }
      };
      
      if (test.body) {
        options.body = JSON.stringify(test.body);
      }
      
      const response = await fetch(test.url, options);
      const status = response.status;
      
      console.log(\`\${status === 200 ? '✅' : status === 403 ? '🚫' : '❌'} \${test.name}\`);
      console.log(\`   Status: \${status}\`);
      console.log('');
    } catch (error) {
      console.log(\`❌ \${test.name}\`);
      console.log(\`   Error: \${error.message}\`);
      console.log('');
    }
  }
  
  console.log('🔒 Security Tests Complete');
}

runSecurityTests();
`;

console.log('='.repeat(60));
console.log('BROWSER CONSOLE TEST SCRIPT');
console.log('='.repeat(60));
console.log('');
console.log('1. Log in as a REPORTS-ONLY user (@windsorplywood.ca)');
console.log('2. Open browser DevTools (F12) > Console tab');
console.log('3. Paste and run this script:');
console.log('');
console.log(browserTestScript);
console.log('');
console.log('='.repeat(60));
console.log('EXPECTED RESULTS FOR REPORTS-ONLY USER:');
console.log('='.repeat(60));
console.log('');
console.log('✅ Reports endpoints should return 200');
console.log('🚫 Dev-Tools endpoints should return 403');
console.log('🚫 Admin endpoints should return 403');
console.log('');

export { testEndpoints, browserTestScript };






/*


async function testSecurity() {
  const tests = [
    { name: 'Reports HubSpot (should work)', url: 'http://localhost:5000/api/reports/head-office/hubspot', expect: 200 },
    { name: 'Dev-Tools HubSpot (should FAIL)', url: 'http://localhost:5000/api/dev-tools/hubspot/analytics', expect: 403 },
    { name: 'Admin Modules (should FAIL)', url: 'http://localhost:5000/api/modules', expect: 403 },
  ];
  
  for (const t of tests) {
    const r = await fetch(t.url, { method: 'POST', credentials: 'include', headers: {'Content-Type': 'application/json'}, body: '{"startDate":"2026-02-01","endDate":"2026-02-25"}' });
    const pass = r.status === t.expect;
    console.log(`${pass ? '✅' : '❌'} ${t.name}: ${r.status} (expected ${t.expect})`);
  }
}
testSecurity();


*/
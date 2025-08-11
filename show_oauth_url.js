#!/usr/bin/env node

require('dotenv').config();
const crypto = require('crypto');

const ATLASSIAN_CLIENT_ID = process.env.ATLASSIAN_CLIENT_ID || 'gjeohgV7YnPbCsGS48qN9yxVyNgHIsvO';
const ATLASSIAN_CLIENT_SECRET = process.env.ATLASSIAN_CLIENT_SECRET;

console.log('🔗 OAUTH2 URL GENERATOR');
console.log('='.repeat(60));

// Check credentials
console.log(`Client ID: ${ATLASSIAN_CLIENT_ID}`);
if (ATLASSIAN_CLIENT_SECRET) {
    console.log(`Client Secret: ✅ Set (${ATLASSIAN_CLIENT_SECRET.substring(0, 8)}...)`);
} else {
    console.log('Client Secret: ❌ Not set');
    console.log('\n⚠️  You need to add ATLASSIAN_CLIENT_SECRET to your .env file');
    console.log('But I can still show you the URL...\n');
}

// Generate PKCE values
const codeVerifier = crypto.randomBytes(32).toString('base64url');
const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
const state = crypto.randomBytes(16).toString('hex');

console.log('\n📋 Generated values:');
console.log(`Code Verifier: ${codeVerifier}`);
console.log(`Code Challenge: ${codeChallenge}`);
console.log(`State: ${state}`);

// Build the OAuth2 URL
const authUrl = new URL('https://auth.atlassian.com/authorize');
authUrl.searchParams.set('audience', 'api.atlassian.com');
authUrl.searchParams.set('client_id', ATLASSIAN_CLIENT_ID);
authUrl.searchParams.set('scope', 'read:jira-work read:jira-user');
authUrl.searchParams.set('redirect_uri', 'http://localhost:3000/callback');
authUrl.searchParams.set('state', state);
authUrl.searchParams.set('response_type', 'code');
authUrl.searchParams.set('prompt', 'consent');
authUrl.searchParams.set('code_challenge', codeChallenge);
authUrl.searchParams.set('code_challenge_method', 'S256');

console.log('\n🌐 COPY THIS URL TO YOUR BROWSER:');
console.log('='.repeat(80));
console.log(authUrl.toString());
console.log('='.repeat(80));

console.log('\n📝 MANUAL STEPS:');
console.log('1. Copy the URL above');
console.log('2. Paste it into your browser');
console.log('3. Complete the Atlassian authentication');
console.log('4. After auth, you\'ll be redirected to localhost:3000/callback');
console.log('5. Copy the "code" parameter from the callback URL');
console.log('6. Use that code to get your access token');

console.log('\n💡 TIP: The callback URL will look like:');
console.log('http://localhost:3000/callback?code=AUTHORIZATION_CODE&state=STATE_VALUE');
console.log('\nExtract the AUTHORIZATION_CODE part for the next step.');

if (ATLASSIAN_CLIENT_SECRET) {
    console.log('\n🚀 Ready to test! You have both Client ID and Client Secret.');
} else {
    console.log('\n⚠️  Add your Client Secret to .env file first:');
    console.log('ATLASSIAN_CLIENT_SECRET=your_secret_here');
}
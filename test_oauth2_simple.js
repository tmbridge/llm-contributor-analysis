#!/usr/bin/env node

require('dotenv').config();
const https = require('https');
const http = require('http');
const url = require('url');
const crypto = require('crypto');

const ATLASSIAN_CLIENT_ID = process.env.ATLASSIAN_CLIENT_ID || 'gjeohgV7YnPbCsGS48qN9yxVyNgHIsvO';
const ATLASSIAN_CLIENT_SECRET = process.env.ATLASSIAN_CLIENT_SECRET;
const REDIRECT_URI = 'http://localhost:3000/callback';
const SCOPES = 'read:jira-work read:jira-user';

console.log('🧪 SIMPLE OAUTH2 TEST');
console.log('='.repeat(50));
console.log(`Client ID: ${ATLASSIAN_CLIENT_ID}`);
console.log(`Client Secret: ${ATLASSIAN_CLIENT_SECRET ? '✅ Set (' + ATLASSIAN_CLIENT_SECRET.substring(0, 10) + '...)' : '❌ Not set'}`);
console.log(`Environment loaded: ${process.env.NODE_ENV || 'default'}`);
console.log(`Current directory: ${process.cwd()}`);
console.log('='.repeat(50));

if (!ATLASSIAN_CLIENT_ID) {
    console.error('❌ ATLASSIAN_CLIENT_ID is missing');
    process.exit(1);
}

if (!ATLASSIAN_CLIENT_SECRET) {
    console.error('❌ Please add ATLASSIAN_CLIENT_SECRET to your .env file');
    console.log('Get it from: https://developer.atlassian.com/console/myapps/');
    process.exit(1);
}

console.log('✅ All credentials present, proceeding with OAuth2 test...');

async function testOAuth2() {
    // Generate PKCE
    const codeVerifier = crypto.randomBytes(32).toString('base64url');
    const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
    const state = crypto.randomBytes(16).toString('hex');
    
    // Build auth URL
    const authUrl = new URL('https://auth.atlassian.com/authorize');
    authUrl.searchParams.set('audience', 'api.atlassian.com');
    authUrl.searchParams.set('client_id', ATLASSIAN_CLIENT_ID);
    authUrl.searchParams.set('scope', SCOPES);
    authUrl.searchParams.set('redirect_uri', REDIRECT_URI);
    authUrl.searchParams.set('state', state);
    authUrl.searchParams.set('response_type', 'code');
    authUrl.searchParams.set('prompt', 'consent');
    authUrl.searchParams.set('code_challenge', codeChallenge);
    authUrl.searchParams.set('code_challenge_method', 'S256');

    console.log('\n🔗 COPY THIS URL TO YOUR BROWSER:');
    console.log('-'.repeat(80));
    console.log(authUrl.toString());
    console.log('-'.repeat(80));
    console.log('\nWaiting for callback on http://localhost:3000/callback...\n');

    // Start server
    const server = http.createServer((req, res) => {
        const parsedUrl = url.parse(req.url, true);
        
        if (parsedUrl.pathname === '/callback') {
            const { code, state: returnedState, error } = parsedUrl.query;
            
            res.writeHead(200, { 'Content-Type': 'text/html' });
            res.end(`
                <html>
                    <body style="font-family: Arial, sans-serif; text-align: center; padding: 50px;">
                        <h2>🎉 OAuth2 Test Complete!</h2>
                        <p>Check your terminal for results.</p>
                        <script>setTimeout(() => window.close(), 3000);</script>
                    </body>
                </html>
            `);
            
            server.close();
            
            if (error) {
                console.error(`❌ OAuth error: ${error}`);
                return;
            }
            
            if (returnedState !== state) {
                console.error('❌ State mismatch');
                return;
            }
            
            console.log('✅ Authorization code received!');
            
            // Exchange code for tokens
            exchangeTokens(code, codeVerifier);
        }
    });

    server.listen(3000, () => {
        console.log('🚀 Server started on port 3000');
    });
}

function exchangeTokens(code, codeVerifier) {
    const postData = JSON.stringify({
        grant_type: 'authorization_code',
        client_id: ATLASSIAN_CLIENT_ID,
        client_secret: ATLASSIAN_CLIENT_SECRET,
        code: code,
        redirect_uri: REDIRECT_URI,
        code_verifier: codeVerifier
    });

    const options = {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(postData)
        }
    };

    console.log('🔄 Exchanging code for tokens...');

    const req = https.request('https://auth.atlassian.com/oauth/token', options, (res) => {
        let data = '';
        res.on('data', chunk => data += chunk);
        res.on('end', () => {
            try {
                const tokens = JSON.parse(data);
                if (tokens.access_token) {
                    console.log('✅ SUCCESS! Tokens received:');
                    console.log(`   Access Token: ${tokens.access_token.substring(0, 20)}...`);
                    console.log(`   Token Type: ${tokens.token_type}`);
                    console.log(`   Expires In: ${tokens.expires_in} seconds`);
                    
                    // Test getting cloud ID
                    getCloudId(tokens.access_token);
                } else {
                    console.error('❌ Token exchange failed:', data);
                }
            } catch (e) {
                console.error('❌ Invalid response:', data);
            }
        });
    });

    req.on('error', (error) => {
        console.error('❌ Request error:', error.message);
    });
    
    req.write(postData);
    req.end();
}

function getCloudId(accessToken) {
    const options = {
        headers: {
            'Authorization': `Bearer ${accessToken}`,
            'Accept': 'application/json'
        }
    };

    console.log('\n🌥️  Getting Cloud ID...');

    https.get('https://api.atlassian.com/oauth/token/accessible-resources', options, (res) => {
        let data = '';
        res.on('data', chunk => data += chunk);
        res.on('end', () => {
            try {
                const resources = JSON.parse(data);
                if (resources && resources.length > 0) {
                    console.log('✅ Cloud ID retrieved:', resources[0].id);
                    console.log('✅ Site Name:', resources[0].name);
                    console.log('✅ Site URL:', resources[0].url);
                    
                    // Test JIRA API call
                    testJiraAPI(accessToken, resources[0].id);
                } else {
                    console.error('❌ No accessible resources found');
                }
            } catch (e) {
                console.error('❌ Error parsing resources:', data);
            }
        });
    }).on('error', (error) => {
        console.error('❌ Error getting cloud ID:', error.message);
    });
}

function testJiraAPI(accessToken, cloudId) {
    const url = `https://api.atlassian.com/ex/jira/${cloudId}/rest/api/3/myself`;
    
    const options = {
        headers: {
            'Authorization': `Bearer ${accessToken}`,
            'Accept': 'application/json'
        }
    };

    console.log('\n🎫 Testing JIRA API access...');

    https.get(url, options, (res) => {
        let data = '';
        res.on('data', chunk => data += chunk);
        res.on('end', () => {
            try {
                const user = JSON.parse(data);
                if (user.displayName) {
                    console.log('✅ JIRA API SUCCESS!');
                    console.log(`   User: ${user.displayName}`);
                    console.log(`   Email: ${user.emailAddress}`);
                    console.log(`   Account ID: ${user.accountId}`);
                    console.log('\n🎉 OAuth2 integration is working perfectly!');
                } else {
                    console.error('❌ JIRA API failed:', data);
                }
            } catch (e) {
                console.error('❌ JIRA API error:', data);
            }
        });
    }).on('error', (error) => {
        console.error('❌ JIRA API request error:', error.message);
    });
}

testOAuth2();
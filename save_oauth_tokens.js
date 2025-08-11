#!/usr/bin/env node

require('dotenv').config();
const https = require('https');
const http = require('http');
const url = require('url');
const crypto = require('crypto');
const sqlite3 = require('sqlite3').verbose();

const ATLASSIAN_CLIENT_ID = process.env.ATLASSIAN_CLIENT_ID || 'gjeohgV7YnPbCsGS48qN9yxVyNgHIsvO';
const ATLASSIAN_CLIENT_SECRET = process.env.ATLASSIAN_CLIENT_SECRET;
const REDIRECT_URI = 'http://localhost:3000/callback';
const SCOPES = 'read:jira-work read:jira-user';
const DB_PATH = './jira_cache.db';

console.log('🔄 OAUTH2 TOKEN SAVER');
console.log('This will get fresh tokens and save them to the database for the main script');
console.log('='.repeat(70));

if (!ATLASSIAN_CLIENT_SECRET) {
    console.error('❌ Please add ATLASSIAN_CLIENT_SECRET to your .env file');
    process.exit(1);
}

// Initialize database
const db = new sqlite3.Database(DB_PATH);

db.serialize(() => {
    // First, check if table exists and add missing columns
    db.run(`
        CREATE TABLE IF NOT EXISTS oauth_tokens (
            id INTEGER PRIMARY KEY,
            access_token TEXT,
            refresh_token TEXT,
            expires_at TEXT,
            created_at TEXT
        )
    `);
    
    // Add cloud_id column if it doesn't exist (SQLite doesn't have IF NOT EXISTS for ALTER)
    db.run(`ALTER TABLE oauth_tokens ADD COLUMN cloud_id TEXT`, (err) => {
        if (err && !err.message.includes('duplicate column name')) {
            console.log('Note: cloud_id column already exists or other error:', err.message);
        }
    });
});

async function getAndSaveTokens() {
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
                        <h2>🎉 Tokens Saved!</h2>
                        <p>OAuth2 tokens have been saved to the database.</p>
                        <p>You can now run the main contributor analysis script.</p>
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
            
            // Exchange code for tokens and save
            exchangeAndSaveTokens(code, codeVerifier);
        }
    });

    server.listen(3000, () => {
        console.log('🚀 Server started on port 3000');
    });
}

function exchangeAndSaveTokens(code, codeVerifier) {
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
                    console.log('✅ Tokens received!');
                    
                    // Get cloud ID and save everything
                    getCloudIdAndSave(tokens);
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

function getCloudIdAndSave(tokens) {
    const options = {
        headers: {
            'Authorization': `Bearer ${tokens.access_token}`,
            'Accept': 'application/json'
        }
    };

    console.log('🌥️  Getting Cloud ID...');

    https.get('https://api.atlassian.com/oauth/token/accessible-resources', options, (res) => {
        let data = '';
        res.on('data', chunk => data += chunk);
        res.on('end', () => {
            try {
                const resources = JSON.parse(data);
                if (resources && resources.length > 0) {
                    const cloudId = resources[0].id;
                    console.log('✅ Cloud ID retrieved:', cloudId);
                    
                    // Save to database
                    saveTokensToDatabase(tokens, cloudId);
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

function saveTokensToDatabase(tokens, cloudId) {
    const expiresAt = new Date(Date.now() + (tokens.expires_in || 3600) * 1000).toISOString();
    
    console.log('💾 Saving tokens to database...');
    
    db.run(
        `INSERT OR REPLACE INTO oauth_tokens (access_token, refresh_token, cloud_id, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?)`,
        [
            tokens.access_token,
            tokens.refresh_token || null,
            cloudId,
            expiresAt,
            new Date().toISOString()
        ],
        function(err) {
            if (err) {
                console.error('❌ Error saving tokens:', err.message);
            } else {
                console.log('✅ Tokens saved to database successfully!');
                console.log(`   Access Token: ${tokens.access_token.substring(0, 20)}...`);
                console.log(`   Cloud ID: ${cloudId}`);
                console.log(`   Expires: ${expiresAt}`);
                console.log('\n🎉 Ready to run the main contributor analysis!');
                console.log('Run: node contributor_analysis_oauth2_updated.js --test --debug');
            }
            
            db.close();
        }
    );
}

getAndSaveTokens();
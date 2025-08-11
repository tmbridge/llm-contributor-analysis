#!/usr/bin/env node

// Load environment variables from .env file
require('dotenv').config();

const https = require('https');
const fs = require('fs');
const http = require('http');
const url = require('url');
const crypto = require('crypto');
const sqlite3 = require('sqlite3').verbose();

// Configuration
const GITHUB_TOKEN = process.env.GITHUB_PERSONAL_ACCESS_TOKEN;
const REPO_OWNER = 'NewellBrands';
const REPO_NAME = 'ecom-commercecloud';

// Atlassian OAuth2 Configuration
const ATLASSIAN_DOMAIN = process.env.ATLASSIAN_DOMAIN || 'https://newellbrands.atlassian.net';
const ATLASSIAN_CLIENT_ID = process.env.ATLASSIAN_CLIENT_ID || 'gjeohgV7YnPbCsGS48qN9yxVyNgHIsvO';
const ATLASSIAN_CLIENT_SECRET = process.env.ATLASSIAN_CLIENT_SECRET;

// GitHub API base URL
const GITHUB_API_BASE = 'https://api.github.com';

// Test mode configuration
const TEST_MODE = process.argv.includes('--test') || process.argv.includes('-t');
const TEST_COMMIT_LIMIT = 50;
const TEST_PR_LIMIT = 5;

// Debug mode configuration
const DEBUG_MODE = process.argv.includes('--debug') || process.argv.includes('-d');

// Rate limiting configuration
const RATE_LIMIT_DELAY = 1000; // 1 second between requests
const PER_PAGE = 30;

// OAuth2 configuration
const REDIRECT_URI = 'http://localhost:3000/callback';
const PORT = 3000;
const SCOPES = 'read:jira-work read:jira-user';

// SQLite database for caching
const DB_PATH = './jira_cache.db';

class ContributorAnalyzer {
    constructor() {
        this.contributors = new Map();
        this.jiraTickets = new Map();
        this.cycleTimeData = new Map();
        this.requestCount = 0;
        this.accessToken = null;
        this.refreshToken = null;
        this.cloudId = null;
        this.db = null;
        this.initDatabase();
    }

    // Initialize SQLite database for caching
    initDatabase() {
        this.db = new sqlite3.Database(DB_PATH);
        
        this.db.serialize(() => {
            // Cache for Jira issues
            this.db.run(`
                CREATE TABLE IF NOT EXISTS jira_issues (
                    issue_key TEXT PRIMARY KEY,
                    summary TEXT,
                    status TEXT,
                    assignee TEXT,
                    created TEXT,
                    updated TEXT,
                    changelog TEXT,
                    last_fetched TEXT
                )
            `);
            
            // Cache for OAuth tokens
            this.db.run(`
                CREATE TABLE IF NOT EXISTS oauth_tokens (
                    id INTEGER PRIMARY KEY,
                    access_token TEXT,
                    refresh_token TEXT,
                    expires_at TEXT,
                    created_at TEXT
                )
            `);
            
            // Add cloud_id column if it doesn't exist
            this.db.run(`ALTER TABLE oauth_tokens ADD COLUMN cloud_id TEXT`, (err) => {
                if (err && !err.message.includes('duplicate column name')) {
                    // Column might already exist, that's fine
                }
            });
        });
    }

    // Close database connection
    closeDatabase() {
        if (this.db) {
            this.db.close();
        }
    }

    // Sleep function for rate limiting
    async sleep(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }

    // Get stored OAuth tokens from database
    async getStoredTokens() {
        return new Promise((resolve) => {
            this.db.get(
                'SELECT * FROM oauth_tokens WHERE expires_at > datetime("now") ORDER BY created_at DESC LIMIT 1',
                (err, row) => {
                    if (err || !row) {
                        resolve(null);
                        return;
                    }
                    resolve({
                        access_token: row.access_token,
                        refresh_token: row.refresh_token,
                        cloud_id: row.cloud_id
                    });
                }
            );
        });
    }

    // Store OAuth tokens in database
    async storeTokens(tokens, cloudId) {
        return new Promise((resolve) => {
            const expiresAt = new Date(Date.now() + (tokens.expires_in || 3600) * 1000).toISOString();
            
            this.db.run(
                `INSERT OR REPLACE INTO oauth_tokens (access_token, refresh_token, cloud_id, expires_at, created_at)
                 VALUES (?, ?, ?, ?, ?)`,
                [
                    tokens.access_token,
                    tokens.refresh_token || null,
                    cloudId,
                    expiresAt,
                    new Date().toISOString()
                ],
                () => resolve()
            );
        });
    }

    // OAuth2 Authorization Code Flow with PKCE
    async authenticateWithOAuth2() {
        if (!ATLASSIAN_CLIENT_ID) {
            console.error('❌ ATLASSIAN_CLIENT_ID not configured');
            console.log('Please set ATLASSIAN_CLIENT_ID in your .env file');
            return false;
        }
        
        if (!ATLASSIAN_CLIENT_SECRET) {
            console.error('❌ ATLASSIAN_CLIENT_SECRET not configured');
            console.log('Please get your Client Secret from your Atlassian app and add it to your .env file:');
            console.log('1. Go to https://developer.atlassian.com/console/myapps/');
            console.log(`2. Find your app with Client ID: ${ATLASSIAN_CLIENT_ID}`);
            console.log('3. Copy the Client Secret');
            console.log('4. Add ATLASSIAN_CLIENT_SECRET=your_secret_here to your .env file');
            return false;
        }

        // Check for stored valid tokens first
        const storedTokens = await this.getStoredTokens();
        if (storedTokens) {
            console.log('✅ Using stored OAuth2 tokens');
            console.log(`   Cloud ID: ${storedTokens.cloud_id}`);
            console.log(`   Token: ${storedTokens.access_token.substring(0, 20)}...`);
            this.accessToken = storedTokens.access_token;
            this.refreshToken = storedTokens.refresh_token;
            this.cloudId = storedTokens.cloud_id;
            
            // Verify tokens are actually set
            if (!this.accessToken || !this.cloudId) {
                console.error('❌ Stored tokens are incomplete');
                return false;
            }
            
            return true;
        }

        console.log('🔐 Starting OAuth2 authentication...');
        
        // Generate PKCE code verifier and challenge
        const codeVerifier = crypto.randomBytes(32).toString('base64url');
        const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
        
        // Generate state parameter for security
        const state = crypto.randomBytes(16).toString('hex');
        
        // Build authorization URL using the URL from your app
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

        console.log(`🌐 Opening browser for authentication...`);
        console.log(`🔗 Authorization URL: ${authUrl.toString()}`);
        console.log('');
        console.log('📋 MANUAL AUTHENTICATION STEPS:');
        console.log('1. Copy the URL above');
        console.log('2. Paste it into your browser');
        console.log('3. Complete the OAuth2 authentication');
        console.log('4. The browser will redirect to localhost:3000/callback');
        console.log('5. Return to this terminal to see the results');
        console.log('');
        
        // Try to open browser (platform-specific)
        const { exec } = require('child_process');
        const platform = process.platform;
        
        try {
            if (platform === 'darwin') {
                exec(`open "${authUrl.toString()}"`, (error) => {
                    if (error) {
                        console.log('⚠️  Could not auto-open browser. Please manually copy the URL above.');
                    } else {
                        console.log('✅ Browser opened automatically');
                    }
                });
            } else if (platform === 'win32') {
                exec(`start "${authUrl.toString()}"`, (error) => {
                    if (error) {
                        console.log('⚠️  Could not auto-open browser. Please manually copy the URL above.');
                    } else {
                        console.log('✅ Browser opened automatically');
                    }
                });
            } else {
                exec(`xdg-open "${authUrl.toString()}"`, (error) => {
                    if (error) {
                        console.log('⚠️  Could not auto-open browser. Please manually copy the URL above.');
                    } else {
                        console.log('✅ Browser opened automatically');
                    }
                });
            }
        } catch (error) {
            console.log('⚠️  Could not auto-open browser. Please manually copy the URL above.');
        }

        // Wait for authorization code
        const authCode = await this.waitForAuthorizationCode(state);
        if (!authCode) {
            console.error('❌ Authorization failed or timed out');
            return false;
        }

        // Exchange authorization code for tokens
        const tokens = await this.exchangeCodeForTokens(authCode, codeVerifier);
        if (!tokens) {
            console.error('❌ Token exchange failed');
            return false;
        }

        this.accessToken = tokens.access_token;
        this.refreshToken = tokens.refresh_token;
        
        // Get cloud ID
        this.cloudId = await this.getCloudId();
        if (!this.cloudId) {
            console.error('❌ Failed to get cloud ID');
            return false;
        }

        // Store tokens for future use
        await this.storeTokens(tokens, this.cloudId);
        
        console.log('✅ OAuth2 authentication successful!');
        return true;
    }

    // Wait for authorization code from browser
    async waitForAuthorizationCode(expectedState) {
        return new Promise((resolve) => {
            const server = http.createServer((req, res) => {
                const parsedUrl = url.parse(req.url, true);
                
                if (parsedUrl.pathname === '/callback') {
                    const { code, state, error } = parsedUrl.query;
                    
                    // Send response to browser
                    res.writeHead(200, { 'Content-Type': 'text/html' });
                    res.end(`
                        <html>
                            <body style="font-family: Arial, sans-serif; text-align: center; padding: 50px;">
                                <h2>🎉 JIRA OAuth2 Authentication Complete!</h2>
                                <p>You can close this window and return to the terminal.</p>
                                <p style="color: #666;">The application will now have access to your JIRA data.</p>
                                <script>
                                    setTimeout(() => window.close(), 3000);
                                </script>
                            </body>
                        </html>
                    `);
                    
                    // Close server
                    server.close();
                    
                    if (error) {
                        console.error(`❌ OAuth error: ${error}`);
                        resolve(null);
                    } else if (state !== expectedState) {
                        console.error('❌ State mismatch - possible CSRF attack');
                        resolve(null);
                    } else {
                        console.log('✅ Authorization code received');
                        resolve(code);
                    }
                } else {
                    res.writeHead(404);
                    res.end('Not found');
                }
            });

            server.listen(PORT, () => {
                console.log(`🚀 Local server started on port ${PORT}`);
                console.log('⏳ Waiting for authorization...');
            });

            // Timeout after 5 minutes
            setTimeout(() => {
                server.close();
                console.error('❌ Authentication timeout');
                resolve(null);
            }, 5 * 60 * 1000);
        });
    }

    // Exchange authorization code for tokens
    async exchangeCodeForTokens(authCode, codeVerifier) {
        return new Promise((resolve, reject) => {
            const postData = JSON.stringify({
                grant_type: 'authorization_code',
                client_id: ATLASSIAN_CLIENT_ID,
                client_secret: ATLASSIAN_CLIENT_SECRET,
                code: authCode,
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

            console.log('🔄 Exchanging authorization code for tokens...');

            const req = https.request('https://auth.atlassian.com/oauth/token', options, (res) => {
                let data = '';
                res.on('data', chunk => data += chunk);
                res.on('end', () => {
                    try {
                        const tokens = JSON.parse(data);
                        if (tokens.access_token) {
                            console.log('✅ Access token received');
                            resolve(tokens);
                        } else {
                            console.error('❌ Token exchange failed:', data);
                            reject(new Error(`Token exchange failed: ${data}`));
                        }
                    } catch (e) {
                        console.error('❌ Invalid token response:', data);
                        reject(new Error(`Invalid token response: ${data}`));
                    }
                });
            });

            req.on('error', (error) => {
                console.error('❌ Token exchange error:', error.message);
                reject(error);
            });
            req.write(postData);
            req.end();
        });
    }

    // Get cloud ID for the Atlassian instance
    async getCloudId() {
        return new Promise((resolve, reject) => {
            const options = {
                headers: {
                    'Authorization': `Bearer ${this.accessToken}`,
                    'Accept': 'application/json'
                }
            };

            https.get('https://api.atlassian.com/oauth/token/accessible-resources', options, (res) => {
                let data = '';
                res.on('data', chunk => data += chunk);
                res.on('end', () => {
                    try {
                        const resources = JSON.parse(data);
                        if (resources && resources.length > 0) {
                            const cloudId = resources[0].id;
                            console.log('✅ Cloud ID retrieved:', cloudId);
                            resolve(cloudId);
                        } else {
                            console.error('❌ No accessible resources found');
                            resolve(null);
                        }
                    } catch (e) {
                        console.error('❌ Error parsing accessible resources:', data);
                        resolve(null);
                    }
                });
            }).on('error', (error) => {
                console.error('❌ Error getting cloud ID:', error.message);
                resolve(null);
            });
        });
    }

    // HTTP request helper for GitHub with rate limiting
    async makeGitHubRequest(url, headers = {}) {
        if (this.requestCount > 0) {
            await this.sleep(RATE_LIMIT_DELAY);
        }
        
        this.requestCount++;

        return new Promise((resolve, reject) => {
            const options = {
                headers: {
                    'User-Agent': 'Contributor-Analyzer/1.0',
                    'Authorization': `Bearer ${GITHUB_TOKEN}`,
                    'Accept': 'application/vnd.github.v3+json',
                    ...headers
                }
            };

            if (DEBUG_MODE) {
                console.log(`  🔧 GitHub API Debug (Request #${this.requestCount}): ${url}`);
            }

            https.get(url, options, (res) => {
                let data = '';
                res.on('data', chunk => data += chunk);
                res.on('end', () => {
                    if (DEBUG_MODE) {
                        console.log(`  🔧 GitHub Response: ${res.statusCode}, Rate limit remaining: ${res.headers['x-ratelimit-remaining'] || 'unknown'}`);
                    }
                    
                    try {
                        const jsonData = JSON.parse(data);
                        
                        if (jsonData.message && jsonData.message.includes('API rate limit')) {
                            reject(new Error(`GitHub API rate limit exceeded: ${jsonData.message}`));
                            return;
                        }
                        
                        resolve(jsonData);
                    } catch (e) {
                        reject(new Error(`Invalid JSON response: ${data.substring(0, 200)}`));
                    }
                });
            }).on('error', reject);
        });
    }

    // HTTP request helper for Jira (with OAuth2)
    async makeJiraRequest(endpoint, method = 'GET', postData = null) {
        if (!this.accessToken || !this.cloudId) {
            throw new Error('No valid access token or cloud ID available');
        }

        const url = `https://api.atlassian.com/ex/jira/${this.cloudId}${endpoint}`;

        return new Promise((resolve, reject) => {
            const options = {
                method: method,
                headers: {
                    'Authorization': `Bearer ${this.accessToken}`,
                    'Accept': 'application/json'
                }
            };

            if (postData) {
                options.headers['Content-Type'] = 'application/json';
                options.headers['Content-Length'] = Buffer.byteLength(postData);
            }

            if (DEBUG_MODE) {
                console.log(`  🔧 Jira API Debug: ${method} ${url}`);
            }

            const req = https.request(url, options, (res) => {
                let data = '';
                res.on('data', chunk => data += chunk);
                res.on('end', () => {
                    if (DEBUG_MODE) {
                        console.log(`  🔧 Jira Response: ${res.statusCode}`);
                    }
                    
                    if (res.statusCode === 401) {
                        reject(new Error('Jira authentication failed - token may be expired'));
                        return;
                    }
                    
                    try {
                        const jsonData = JSON.parse(data);
                        resolve(jsonData);
                    } catch (e) {
                        resolve(data);
                    }
                });
            });

            req.on('error', reject);

            if (postData) {
                req.write(postData);
            }
            req.end();
        });
    }

    // GitHub API requests
    async getCommits(page = 1, perPage = PER_PAGE) {
        const url = `${GITHUB_API_BASE}/repos/${REPO_OWNER}/${REPO_NAME}/commits?page=${page}&per_page=${perPage}`;
        const commits = await this.makeGitHubRequest(url);
        return Array.isArray(commits) ? commits : [];
    }

    async getPullRequests(page = 1, perPage = PER_PAGE, state = 'all') {
        const url = `${GITHUB_API_BASE}/repos/${REPO_OWNER}/${REPO_NAME}/pulls?page=${page}&per_page=${perPage}&state=${state}`;
        const pullRequests = await this.makeGitHubRequest(url);
        return Array.isArray(pullRequests) ? pullRequests : [];
    }

    // Jira API requests with caching
    async getJiraIssue(issueKey) {
        return new Promise((resolve, reject) => {
            // Check cache first
            this.db.get(
                'SELECT * FROM jira_issues WHERE issue_key = ?',
                [issueKey],
                async (err, row) => {
                    if (err) {
                        reject(err);
                        return;
                    }

                    // If cached and less than 1 hour old, use cache
                    if (row && (Date.now() - new Date(row.last_fetched).getTime()) < 3600000) {
                        if (DEBUG_MODE) {
                            console.log(`  📦 Using cached data for ${issueKey}`);
                        }
                        resolve({
                            key: row.issue_key,
                            fields: {
                                summary: row.summary,
                                status: { name: row.status },
                                assignee: { displayName: row.assignee },
                                created: row.created,
                                updated: row.updated
                            },
                            changelog: row.changelog ? JSON.parse(row.changelog) : null
                        });
                        return;
                    }

                    // Fetch from API
                    try {
                        const issue = await this.makeJiraRequest(`/rest/api/3/issue/${issueKey}?expand=changelog`);
                        
                        // Cache the result
                        this.db.run(
                            `INSERT OR REPLACE INTO jira_issues 
                             (issue_key, summary, status, assignee, created, updated, changelog, last_fetched)
                             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
                            [
                                issueKey,
                                issue.fields?.summary || '',
                                issue.fields?.status?.name || '',
                                issue.fields?.assignee?.displayName || '',
                                issue.fields?.created || '',
                                issue.fields?.updated || '',
                                JSON.stringify(issue.changelog || {}),
                                new Date().toISOString()
                            ]
                        );

                        resolve(issue);
                    } catch (error) {
                        reject(error);
                    }
                }
            );
        });
    }

    async searchJiraIssues(jql) {
        const postData = JSON.stringify({
            jql: jql,
            maxResults: 100,
            fields: ['summary', 'status', 'assignee', 'created', 'updated']
        });
        
        return this.makeJiraRequest('/rest/api/3/search', 'POST', postData);
    }

    // Initialize contributor data
    initializeContributor(username) {
        if (!this.contributors.has(username)) {
            this.contributors.set(username, {
                username,
                firstActionDate: null,
                lastActionDate: null,
                prsCreated: 0,
                codeReviews: 0,
                prComments: 0,
                reviewComments: 0,
                commits: 0,
                jiraTickets: new Set(),
                cycleTimes: []
            });
        }
        return this.contributors.get(username);
    }

    // Update contributor with earliest action date
    updateFirstActionDate(username, date) {
        const contributor = this.contributors.get(username);
        if (contributor) {
            const actionDate = new Date(date);
            if (!contributor.firstActionDate || actionDate < new Date(contributor.firstActionDate)) {
                contributor.firstActionDate = date;
            }
            if (!contributor.lastActionDate || actionDate > new Date(contributor.lastActionDate)) {
                contributor.lastActionDate = date;
            }
        }
    }

    // Extract Jira ticket keys from text
    extractJiraTickets(text) {
        if (!text) return [];
        const jiraPattern = /[A-Z]+-\d+/g;
        return text.match(jiraPattern) || [];
    }

    // Calculate cycle time from Jira ticket
    async calculateCycleTime(issueKey) {
        try {
            const issue = await this.getJiraIssue(issueKey);
            if (!issue || !issue.changelog) {
                console.log(`  No changelog found for ${issueKey}`);
                return null;
            }

            const statusTransitions = [];

            // Parse changelog to find status transitions (chronological order)
            for (const history of issue.changelog.histories || []) {
                for (const item of history.items || []) {
                    if (item.field === 'status') {
                        const fromStatus = item.fromString?.toLowerCase() || '';
                        const toStatus = item.toString?.toLowerCase() || '';
                        const changeDate = new Date(history.created);

                        statusTransitions.push({
                            from: fromStatus,
                            to: toStatus,
                            date: changeDate
                        });
                    }
                }
            }

            // Sort transitions by date to ensure chronological order
            statusTransitions.sort((a, b) => a.date - b.date);

            // Find the cycle: first start status → first end status after that
            let startDate = null;
            let endDate = null;
            let startTransition = null;
            let endTransition = null;

            for (const transition of statusTransitions) {
                // Look for start of development work
                if (!startDate && this.isStartStatus(transition.to)) {
                    startDate = transition.date;
                    startTransition = transition;
                }

                // Look for end of work (after we found a start)
                if (startDate && !endDate && this.isEndStatus(transition.to)) {
                    endDate = transition.date;
                    endTransition = transition;
                    break; // Take first end after start
                }
            }

            // Debug: Log status transitions for understanding the workflow
            if (DEBUG_MODE && statusTransitions.length > 0) {
                console.log(`  🔍 Status transitions for ${issueKey}:`);
                statusTransitions.forEach((transition, index) => {
                    if (index < 5) { // Show first 5 transitions
                        const marker = transition === startTransition ? ' [START]' : 
                                      transition === endTransition ? ' [END]' : '';
                        console.log(`    ${transition.from || 'null'} → ${transition.to || 'null'} (${transition.date.toISOString().split('T')[0]})${marker}`);
                    }
                });
                if (statusTransitions.length > 5) {
                    console.log(`    ... and ${statusTransitions.length - 5} more transitions`);
                }
            }

            if (startDate && endDate) {
                const cycleTime = (endDate - startDate) / (1000 * 60 * 60 * 24); // days
                if (cycleTime > 0) {
                    console.log(`  ✅ Cycle time calculated for ${issueKey}: ${cycleTime.toFixed(1)} days (${startTransition.to} → ${endTransition.to})`);
                    return cycleTime;
                } else {
                    if (DEBUG_MODE) {
                        console.log(`  ❌ Invalid cycle time for ${issueKey}: ${cycleTime.toFixed(1)} days (end before start)`);
                    }
                }
            }

            if (DEBUG_MODE) {
                console.log(`  ❌ No cycle time for ${issueKey}: startDate=${startDate ? 'found' : 'missing'}, endDate=${endDate ? 'found' : 'missing'}`);
            }

            return null;
        } catch (error) {
            console.warn(`Error calculating cycle time for ${issueKey}:`, error.message);
            return null;
        }
    }

    // Check if status indicates start of development work
    isStartStatus(status) {
        const startPatterns = [
            // Active development statuses from your JIRA workflow
            'in dev', 'in development', 'development',
            'in progress', 'work in progress',
            'in code review', 'code review',
            'ready to deploy',
            // Development pipeline statuses
            'ready for dev', 'ready for development',
            'ready for qa', 'in qa',
            'ready for uat', 'in uat'
        ];
        return startPatterns.some(pattern => status.includes(pattern));
    }

    // Check if status indicates completion/deployment
    isEndStatus(status) {
        const endPatterns = [
            // Final completion statuses from your JIRA workflow
            'done', 'closed', 'resolved',
            'cancelled', 'canceled',
            // Production release queue means development is complete
            'prod release queue', 'production release queue',
            // Sometimes blocked can be considered end of active cycle
            'blocked progress',
            // UAT completion often signals end of development cycle
            'ready for uat'
        ];
        return endPatterns.some(pattern => status.includes(pattern));
    }

    // Get a summary of status transitions for debugging
    getStatusSummary(transitions) {
        if (transitions.length === 0) return 'no transitions';
        const first = transitions[0];
        const last = transitions[transitions.length - 1];
        return `${first.from || 'start'} → ... → ${last.to || 'end'}`;
    }

    // Analyze all data
    async analyzeRepository() {
        console.log('🔧 CONTRIBUTOR ANALYSIS WITH OAUTH2 JIRA INTEGRATION');
        console.log('='.repeat(60));
        console.log(`GitHub Repository: ${REPO_OWNER}/${REPO_NAME}`);
        console.log(`Atlassian Domain: ${ATLASSIAN_DOMAIN}`);
        console.log(`Client ID: ${ATLASSIAN_CLIENT_ID ? ATLASSIAN_CLIENT_ID.substring(0, 10) + '...' : 'Not set'}`);
        console.log('='.repeat(60));
        console.log('');

        // Authenticate with OAuth2 first
        const authSuccess = await this.authenticateWithOAuth2();
        if (!authSuccess) {
            console.log('⚠️  Proceeding with GitHub analysis only (Jira integration disabled)');
        }

        if (TEST_MODE) {
            console.log('🧪 TEST MODE: Starting limited repository analysis...\n');
        } else {
            console.log('🔍 Starting comprehensive repository analysis...\n');
        }

        // 1. Analyze commits
        console.log('📝 Analyzing commits...');
        await this.analyzeCommits();

        // 2. Analyze pull requests
        console.log('🔀 Analyzing pull requests...');
        await this.analyzePullRequests();

        // 3. Analyze Jira tickets (if authenticated)
        if (authSuccess) {
            console.log('🎫 Analyzing Jira tickets and cycle times...');
            await this.analyzeJiraTickets();
        }

        // 4. Generate report
        console.log('📊 Generating report...');
        this.generateReport();

        // 5. Clean up
        this.closeDatabase();
    }

    // Analyze commits
    async analyzeCommits() {
        let page = 1;
        let totalCommits = 0;
        const oneYearAgo = new Date();
        oneYearAgo.setFullYear(oneYearAgo.getFullYear() - 1);

        while (true) {
            try {
                console.log(`  📄 Fetching commits page ${page}...`);
                const commits = await this.getCommits(page, PER_PAGE);
                
                if (!commits || commits.length === 0) {
                    console.log('  ✅ No more commits to fetch');
                    break;
                }

                let hasRecentCommits = false;
                for (const commit of commits) {
                    const commitDate = new Date(commit.commit.author.date);
                    
                    if (commitDate < oneYearAgo) {
                        break;
                    }

                    hasRecentCommits = true;
                    totalCommits++;
                    
                    const username = commit.author?.login || commit.commit.author.name;
                    if (username) {
                        const contributor = this.initializeContributor(username);
                        contributor.commits++;
                        this.updateFirstActionDate(username, commit.commit.author.date);
                    }

                    // Extract Jira tickets from commit message
                    const tickets = this.extractJiraTickets(commit.commit.message);
                    for (const ticket of tickets) {
                        if (username) {
                            const contributor = this.contributors.get(username);
                            if (contributor) {
                                contributor.jiraTickets.add(ticket);
                            }
                        }
                    }
                }

                if (!hasRecentCommits) {
                    console.log('  ✅ Reached commits older than 1 year');
                    break;
                }

                if (TEST_MODE && totalCommits >= TEST_COMMIT_LIMIT) {
                    console.log(`  🧪 Test mode: Limited to ${TEST_COMMIT_LIMIT} commits`);
                    break;
                }

                page++;
            } catch (error) {
                console.error('Error fetching commits:', error.message);
                break;
            }
        }

        console.log(`  ✅ Analyzed ${totalCommits} commits`);
    }

    // Analyze pull requests
    async analyzePullRequests() {
        let page = 1;
        let totalPRs = 0;
        const oneYearAgo = new Date();
        oneYearAgo.setFullYear(oneYearAgo.getFullYear() - 1);

        while (true) {
            try {
                console.log(`  📄 Fetching pull requests page ${page}...`);
                const pullRequests = await this.getPullRequests(page, PER_PAGE, 'all');
                
                if (!pullRequests || pullRequests.length === 0) {
                    console.log('  ✅ No more pull requests to fetch');
                    break;
                }

                let hasRecentPRs = false;
                for (const pr of pullRequests) {
                    const prDate = new Date(pr.created_at);
                    
                    if (prDate < oneYearAgo) {
                        break;
                    }

                    hasRecentPRs = true;
                    totalPRs++;
                    
                    const username = pr.user?.login;
                    if (username) {
                        const contributor = this.initializeContributor(username);
                        contributor.prsCreated++;
                        this.updateFirstActionDate(username, pr.created_at);
                    }

                    // Extract Jira tickets from PR title and body
                    const tickets = this.extractJiraTickets(pr.title + ' ' + (pr.body || ''));
                    for (const ticket of tickets) {
                        if (username) {
                            const contributor = this.contributors.get(username);
                            if (contributor) {
                                contributor.jiraTickets.add(ticket);
                            }
                        }
                    }
                }

                if (!hasRecentPRs) {
                    console.log('  ✅ Reached PRs older than 1 year');
                    break;
                }

                if (TEST_MODE && totalPRs >= TEST_PR_LIMIT) {
                    console.log(`  🧪 Test mode: Limited to ${TEST_PR_LIMIT} pull requests`);
                    break;
                }

                page++;
            } catch (error) {
                console.error('Error fetching pull requests:', error.message);
                break;
            }
        }

        console.log(`  ✅ Analyzed ${totalPRs} pull requests`);
    }

    // Analyze Jira tickets
    async analyzeJiraTickets() {
        if (!this.accessToken) {
            console.log('  ⚠️  No OAuth2 token available, skipping Jira analysis');
            return;
        }

        try {
            // Search for ODCD tickets from the last year
            const oneYearAgo = new Date();
            oneYearAgo.setFullYear(oneYearAgo.getFullYear() - 1);
            const jql = `project = ODCD AND created >= "${oneYearAgo.toISOString().split('T')[0]}" ORDER BY created DESC`;
            
            console.log(`  🔍 Searching for ODCD tickets with JQL: ${jql}`);
            const searchResults = await this.searchJiraIssues(jql);
            
            if (searchResults && searchResults.issues) {
                console.log(`  ✅ Found ${searchResults.issues.length} ODCD tickets`);
                
                for (const issue of searchResults.issues) {
                    const issueKey = issue.key;
                    this.jiraTickets.set(issueKey, issue);
                    
                    // Calculate cycle time
                    const cycleTime = await this.calculateCycleTime(issueKey);
                    if (cycleTime !== null) {
                        this.cycleTimeData.set(issueKey, cycleTime);
                    }
                }
            } else {
                console.log('  ❌ No ODCD tickets found or search failed');
            }
        } catch (error) {
            console.error('Error analyzing Jira tickets:', error.message);
        }
    }

    // Generate report
    generateReport() {
        const report = {
            generatedAt: new Date().toISOString(),
            repository: `${REPO_OWNER}/${REPO_NAME}`,
            analysisPeriod: 'Last 12 months',
            totalContributors: this.contributors.size,
            totalRequests: this.requestCount,
            jiraIntegration: this.accessToken ? 'enabled' : 'disabled',
            contributors: []
        };

        for (const [username, contributor] of this.contributors) {
            // Calculate average cycle time for this contributor
            const cycleTimes = [];
            for (const ticket of contributor.jiraTickets) {
                const cycleTime = this.cycleTimeData.get(ticket);
                if (cycleTime !== null && cycleTime !== undefined) {
                    cycleTimes.push(cycleTime);
                }
            }

            const avgCycleTime = cycleTimes.length > 0 
                ? (cycleTimes.reduce((a, b) => a + b, 0) / cycleTimes.length).toFixed(1)
                : 'N/A';

            // Categorize ticket areas
            const ticketAreas = this.categorizeTicketAreas(Array.from(contributor.jiraTickets));

            report.contributors.push({
                username: contributor.username,
                firstActionDate: contributor.firstActionDate,
                lastActionDate: contributor.lastActionDate,
                prsCreated: contributor.prsCreated,
                codeReviews: contributor.codeReviews,
                prComments: contributor.prComments,
                reviewComments: contributor.reviewComments,
                commits: contributor.commits,
                totalJiraTickets: contributor.jiraTickets.size,
                avgCycleTime: avgCycleTime,
                ticketAreas: ticketAreas
            });
        }

        // Sort by total activity
        report.contributors.sort((a, b) => {
            const aTotal = a.commits + a.prsCreated + a.codeReviews + a.prComments + a.reviewComments;
            const bTotal = b.commits + b.prsCreated + b.codeReviews + b.prComments + b.reviewComments;
            return bTotal - aTotal;
        });

        // Save report
        const reportPath = 'contributor_analysis_oauth2_report.json';
        fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));

        // Display table
        console.log('\n📊 CONTRIBUTOR ANALYSIS REPORT (OAuth2 Enabled)');
        console.log('='.repeat(140));
        console.log('Username'.padEnd(20) + 'First Action'.padEnd(12) + 'PRs'.padEnd(4) + 'Reviews'.padEnd(8) + 'Comments'.padEnd(9) + 'Commits'.padEnd(8) + 'Tickets'.padEnd(8) + 'Avg Cycle'.padEnd(10) + 'Areas');
        console.log('='.repeat(140));

        for (const contributor of report.contributors.slice(0, 20)) { // Show top 20
            const firstAction = contributor.firstActionDate ? contributor.firstActionDate.split('T')[0] : 'N/A';
            const areas = contributor.ticketAreas || 'General';
            console.log(
                contributor.username.padEnd(20) +
                firstAction.padEnd(12) +
                contributor.prsCreated.toString().padEnd(4) +
                contributor.codeReviews.toString().padEnd(8) +
                (contributor.prComments + contributor.reviewComments).toString().padEnd(9) +
                contributor.commits.toString().padEnd(8) +
                contributor.totalJiraTickets.toString().padEnd(8) +
                contributor.avgCycleTime.padEnd(10) +
                areas
            );
        }

        console.log('='.repeat(140));
        console.log(`\n📄 Full report saved to: ${reportPath}`);
        console.log(`💾 Jira cache database: ${DB_PATH}`);
        console.log(`📊 Total API requests made: ${this.requestCount}`);
        console.log(`🔐 Jira integration: ${this.accessToken ? '✅ Enabled with OAuth2' : '❌ Disabled'}`);
        if (this.cloudId) {
            console.log(`🌥️  Cloud ID: ${this.cloudId}`);
        }
    }

    // Categorize ticket areas based on content analysis
    categorizeTicketAreas(ticketKeys) {
        const areas = new Set();
        
        for (const ticketKey of ticketKeys) {
            // Get the ticket data from our cache/storage
            const ticket = this.jiraTickets.get(ticketKey);
            if (!ticket) continue;
            
            const summary = (ticket.fields?.summary || '').toLowerCase();
            const description = (ticket.fields?.description || '').toLowerCase();
            const content = `${summary} ${description}`;
            
            // Enterprise E-commerce Development Categories
            
            // Frontend/UI Development
            if (this.containsKeywords(content, [
                'ui', 'ux', 'frontend', 'front-end', 'client-side', 'browser', 'web',
                'react', 'reactjs', 'angular', 'angularjs', 'vue', 'vuejs', 'svelte', 'next.js', 'nuxt',
                'javascript', 'js', 'typescript', 'ts', 'jsx', 'tsx', 'es6', 'es2015',
                'css', 'scss', 'sass', 'less', 'stylus', 'css3', 'flexbox', 'grid',
                'html', 'html5', 'dom', 'bootstrap', 'tailwind', 'material-ui', 'mui',
                'component', 'components', 'widget', 'element', 'button', 'form', 'modal',
                'responsive', 'mobile', 'tablet', 'desktop', 'breakpoint', 'media query',
                'design', 'layout', 'styling', 'theme', 'branding', 'visual', 'ui/ux',
                'user interface', 'user experience', 'usability', 'interaction',
                'accessibility', 'a11y', 'wcag', 'aria', 'screen reader',
                'animation', 'transition', 'hover', 'click', 'scroll', 'gesture',
                'webpack', 'vite', 'parcel', 'rollup', 'babel', 'eslint', 'prettier',
                'spa', 'single page', 'pwa', 'progressive web app', 'service worker'
            ])) {
                areas.add('Frontend/UI');
            }
            
            // Backend/API Development
            if (this.containsKeywords(content, [
                'api', 'apis', 'backend', 'back-end', 'server', 'server-side',
                'service', 'services', 'microservice', 'microservices', 'endpoint', 'endpoints',
                'rest', 'restful', 'rest api', 'graphql', 'grpc', 'soap', 'rpc',
                'node.js', 'nodejs', 'express', 'fastify', 'koa', 'nestjs',
                'java', 'spring', 'spring boot', 'hibernate', 'maven', 'gradle',
                '.net', 'dotnet', 'c#', 'asp.net', 'entity framework',
                'python', 'django', 'flask', 'fastapi', 'sqlalchemy',
                'php', 'laravel', 'symfony', 'codeigniter', 'composer',
                'ruby', 'rails', 'ruby on rails', 'sinatra', 'gem',
                'go', 'golang', 'gin', 'echo', 'fiber',
                'database', 'db', 'sql', 'mysql', 'postgresql', 'postgres', 'sqlite',
                'nosql', 'mongodb', 'dynamodb', 'cassandra', 'couchdb',
                'redis', 'memcached', 'cache', 'caching', 'session', 'sessions',
                'authentication', 'auth', 'authorization', 'oauth', 'oauth2', 'saml',
                'jwt', 'token', 'bearer', 'cookie', 'cors', 'middleware',
                'orm', 'query', 'migration', 'schema', 'index', 'transaction'
            ])) {
                areas.add('Backend/API');
            }
            
            // E-commerce Business Logic
            if (this.containsKeywords(content, [
                'cart', 'shopping cart', 'basket', 'checkout', 'purchase', 'buy',
                'payment', 'payments', 'billing', 'invoice', 'transaction', 'charge',
                'stripe', 'paypal', 'square', 'braintree', 'adyen', 'worldpay',
                'credit card', 'debit card', 'wallet', 'apple pay', 'google pay',
                'order', 'orders', 'ordering', 'fulfillment', 'order management',
                'product', 'products', 'catalog', 'catalogue', 'item', 'items',
                'inventory', 'stock', 'sku', 'upc', 'barcode', 'variant', 'variants',
                'price', 'pricing', 'cost', 'msrp', 'discount', 'sale', 'promotion',
                'coupon', 'promo code', 'voucher', 'rebate', 'offer', 'deal',
                'shipping', 'delivery', 'logistics', 'fulfillment', 'warehouse',
                'ups', 'fedex', 'usps', 'dhl', 'freight', 'tracking',
                'tax', 'taxes', 'vat', 'gst', 'sales tax', 'tax calculation',
                'customer', 'customers', 'user', 'users', 'account', 'profile',
                'registration', 'signup', 'login', 'address', 'contact',
                'wishlist', 'favorites', 'saved items', 'comparison',
                'recommendation', 'suggest', 'personalization', 'upsell', 'cross-sell',
                'search', 'filter', 'sort', 'facet', 'elasticsearch', 'solr',
                'category', 'categories', 'taxonomy', 'navigation', 'menu',
                'brand', 'brands', 'manufacturer', 'vendor', 'supplier',
                'review', 'reviews', 'rating', 'feedback', 'testimonial',
                'subscription', 'recurring', 'membership', 'loyalty', 'points'
            ])) {
                areas.add('E-commerce Logic');
            }
            
            // DevOps/Infrastructure
            if (this.containsKeywords(content, [
                'deploy', 'deployment', 'release', 'build', 'pipeline', 'ci/cd',
                'continuous integration', 'continuous deployment', 'automation',
                'docker', 'container', 'containerization', 'image', 'dockerfile',
                'kubernetes', 'k8s', 'pod', 'service', 'ingress', 'helm',
                'aws', 'amazon web services', 'ec2', 's3', 'rds', 'lambda', 'ecs', 'eks',
                'azure', 'microsoft azure', 'gcp', 'google cloud', 'cloud platform',
                'terraform', 'cloudformation', 'ansible', 'chef', 'puppet',
                'infrastructure', 'infrastructure as code', 'iac', 'provisioning',
                'monitoring', 'observability', 'alerting', 'notification',
                'logging', 'logs', 'elk', 'elasticsearch', 'logstash', 'kibana',
                'prometheus', 'grafana', 'datadog', 'new relic', 'splunk',
                'jenkins', 'github actions', 'gitlab ci', 'circleci', 'travis ci',
                'nginx', 'apache', 'load balancer', 'reverse proxy', 'cdn',
                'ssl', 'tls', 'certificate', 'https', 'domain', 'dns',
                'backup', 'restore', 'disaster recovery', 'high availability',
                'scaling', 'autoscaling', 'cluster', 'node', 'server'
            ])) {
                areas.add('DevOps/Infrastructure');
            }
            
            // Data/Analytics
            if (this.containsKeywords(content, [
                'analytics', 'analysis', 'tracking', 'track', 'event', 'events',
                'metrics', 'kpi', 'measurement', 'reporting', 'report', 'reports',
                'dashboard', 'dashboards', 'visualization', 'chart', 'graph',
                'data', 'dataset', 'data warehouse', 'data lake', 'data pipeline',
                'etl', 'extract', 'transform', 'load', 'batch', 'streaming',
                'bigquery', 'redshift', 'snowflake', 'databricks', 'spark',
                'tableau', 'power bi', 'looker', 'qlik', 'superset',
                'google analytics', 'ga', 'ga4', 'gtm', 'google tag manager',
                'adobe analytics', 'omniture', 'segment', 'amplitude', 'mixpanel',
                'conversion', 'funnel', 'cohort', 'retention', 'churn',
                'a/b test', 'ab test', 'experiment', 'multivariate', 'split test',
                'pixel', 'beacon', 'tag', 'utm', 'campaign', 'attribution',
                'machine learning', 'ml', 'ai', 'artificial intelligence',
                'recommendation engine', 'personalization', 'algorithm'
            ])) {
                areas.add('Data/Analytics');
            }
            
            // Performance/Optimization
            if (this.containsKeywords(content, [
                'performance', 'optimization', 'optimize', 'speed', 'fast', 'slow',
                'loading', 'load time', 'page speed', 'response time', 'latency',
                'caching', 'cache', 'redis', 'memcached', 'varnish', 'edge cache',
                'cdn', 'content delivery network', 'cloudflare', 'fastly', 'akamai',
                'compress', 'compression', 'gzip', 'brotli', 'minify', 'minification',
                'bundle', 'bundling', 'code splitting', 'lazy loading', 'tree shaking',
                'lighthouse', 'pagespeed', 'gtmetrix', 'webpagetest',
                'core web vitals', 'cwv', 'lcp', 'fid', 'cls', 'fcp', 'ttfb',
                'memory', 'memory usage', 'memory leak', 'garbage collection',
                'cpu', 'cpu usage', 'profiling', 'benchmark', 'bottleneck',
                'scaling', 'scale', 'horizontal scaling', 'vertical scaling',
                'load balancing', 'load balancer', 'traffic', 'concurrent users',
                'database optimization', 'query optimization', 'index', 'indexing',
                'image optimization', 'webp', 'avif', 'responsive images'
            ])) {
                areas.add('Performance');
            }
            
            // Security
            if (this.containsKeywords(content, [
                'security', 'secure', 'vulnerability', 'vulnerabilities', 'exploit',
                'penetration', 'pen test', 'security audit', 'security review',
                'ssl', 'tls', 'https', 'certificate', 'encryption', 'decrypt',
                'authentication', 'authorization', 'access control', 'permission',
                'oauth', 'saml', 'sso', 'single sign on', 'two factor', '2fa', 'mfa',
                'compliance', 'gdpr', 'ccpa', 'pci', 'pci dss', 'hipaa', 'sox',
                'privacy', 'data protection', 'personal data', 'consent',
                'audit', 'audit trail', 'logging', 'security log',
                'firewall', 'waf', 'web application firewall', 'ddos', 'dos',
                'xss', 'cross site scripting', 'csrf', 'cross site request forgery',
                'sql injection', 'sqli', 'injection', 'owasp', 'owasp top 10',
                'sanitization', 'validation', 'escape', 'whitelist', 'blacklist',
                'hash', 'hashing', 'salt', 'bcrypt', 'scrypt', 'pbkdf2',
                'token', 'jwt', 'api key', 'secret', 'credential', 'password',
                'malware', 'virus', 'phishing', 'spam', 'bot', 'captcha'
            ])) {
                areas.add('Security');
            }
            
            // Testing/QA
            if (this.containsKeywords(content, [
                'test', 'testing', 'tests', 'qa', 'quality assurance', 'qc',
                'unit test', 'unit testing', 'unit tests', 'ut',
                'integration test', 'integration testing', 'api test', 'api testing',
                'e2e', 'end to end', 'end-to-end', 'system test', 'acceptance test',
                'functional test', 'functional testing', 'regression test', 'regression',
                'smoke test', 'smoke testing', 'sanity test', 'sanity check',
                'load test', 'load testing', 'stress test', 'performance test',
                'selenium', 'webdriver', 'cypress', 'playwright', 'puppeteer',
                'jest', 'mocha', 'jasmine', 'karma', 'chai', 'sinon',
                'junit', 'testng', 'nunit', 'xunit', 'pytest', 'rspec',
                'automation', 'automated testing', 'test automation', 'ci testing',
                'mock', 'mocking', 'stub', 'spy', 'fake', 'test double',
                'assertion', 'expect', 'should', 'verify', 'validate',
                'coverage', 'test coverage', 'code coverage', 'branch coverage',
                'test case', 'test scenario', 'test plan', 'test suite',
                'bug', 'defect', 'issue', 'failure', 'error', 'broken'
            ])) {
                areas.add('Testing/QA');
            }
            
            // Bug Fixes/Maintenance
            if (this.containsKeywords(content, [
                'bug', 'bugs', 'defect', 'defects', 'issue', 'issues', 'problem',
                'fix', 'fixes', 'fixed', 'fixing', 'resolve', 'resolved', 'resolving',
                'error', 'errors', 'exception', 'failure', 'crash', 'broken',
                'hotfix', 'hot fix', 'patch', 'patches', 'emergency fix',
                'maintenance', 'maintain', 'repair', 'restore', 'recover',
                'troubleshoot', 'troubleshooting', 'debug', 'debugging',
                'investigate', 'investigation', 'root cause', 'analysis',
                'regression', 'revert', 'rollback', 'backout', 'undo',
                'critical', 'urgent', 'blocker', 'p0', 'p1', 'high priority',
                'not working', 'failing', 'fail', 'down', 'outage', 'incident',
                'workaround', 'temporary fix', 'quick fix', 'band aid',
                'cleanup', 'clean up', 'refactor', 'code review', 'tech debt'
            ])) {
                areas.add('Bug Fixes');
            }
            
            // Integration/Third-party
            if (this.containsKeywords(content, [
                'integration', 'integrate', 'third party', 'third-party', '3rd party',
                'external', 'api integration', 'webhook', 'webhooks', 'callback',
                'partner', 'partners', 'vendor', 'vendors', 'supplier', 'suppliers',
                'marketplace', 'marketplaces', 'platform', 'platforms',
                'plugin', 'plugins', 'extension', 'extensions', 'addon', 'add-on',
                'connector', 'connection', 'sync', 'synchronization', 'import', 'export',
                'salesforce', 'hubspot', 'marketo', 'pardot', 'eloqua',
                'shopify', 'magento', 'woocommerce', 'bigcommerce', 'prestashop',
                'stripe', 'paypal', 'square', 'braintree', 'authorize.net',
                'mailchimp', 'sendgrid', 'twilio', 'slack', 'teams', 'zoom',
                'google', 'facebook', 'twitter', 'linkedin', 'instagram',
                'aws', 'azure', 'gcp', 'heroku', 'vercel', 'netlify',
                'analytics', 'tracking', 'monitoring', 'logging', 'alerting',
                'feed', 'feeds', 'rss', 'xml', 'json', 'csv', 'batch',
                'sso', 'single sign on', 'oauth', 'saml', 'ldap', 'active directory'
            ])) {
                areas.add('Integration');
            }
            
            // Mobile Development
            if (this.containsKeywords(content, [
                'mobile', 'mobile app', 'mobile application', 'app', 'ios', 'android',
                'react native', 'flutter', 'ionic', 'cordova', 'phonegap',
                'swift', 'objective-c', 'kotlin', 'java', 'xamarin',
                'app store', 'play store', 'google play', 'apple store',
                'push notification', 'push notifications', 'fcm', 'apns',
                'geolocation', 'gps', 'camera', 'photo', 'gallery',
                'touch', 'gesture', 'swipe', 'tap', 'scroll', 'pinch',
                'responsive', 'mobile-first', 'mobile friendly', 'touch friendly'
            ])) {
                areas.add('Mobile Development');
            }
            
            // Content Management
            if (this.containsKeywords(content, [
                'cms', 'content management', 'content', 'editorial', 'publishing',
                'page', 'pages', 'blog', 'article', 'post', 'news',
                'media', 'image', 'images', 'photo', 'video', 'file', 'upload',
                'seo', 'search engine optimization', 'meta tags', 'sitemap',
                'wordpress', 'drupal', 'contentful', 'strapi', 'sanity',
                'markdown', 'rich text', 'wysiwyg', 'editor', 'tinymce', 'ckeditor'
            ])) {
                areas.add('Content Management');
            }
        }
        
        return Array.from(areas).join(', ') || 'General Development';
    }
    
    // Helper method to check if content contains any of the keywords
    containsKeywords(content, keywords) {
        return keywords.some(keyword => content.includes(keyword));
    }
}

async function main() {
    try {
        const analyzer = new ContributorAnalyzer();
        await analyzer.analyzeRepository();
    } catch (error) {
        console.error('Analysis failed:', error.message);
        process.exit(1);
    }
}

if (require.main === module) {
    main();
}
#!/usr/bin/env node

// Load environment variables from .env file
require('dotenv').config();

const https = require('https');
const fs = require('fs');
const http = require('http');
const url = require('url');
const crypto = require('crypto');

// Configuration
const GITHUB_TOKEN = process.env.GITHUB_PERSONAL_ACCESS_TOKEN;
const REPO_OWNER = 'NewellBrands';
const REPO_NAME = 'ecom-commercecloud';

// Atlassian OAuth2 Configuration
const ATLASSIAN_DOMAIN = process.env.ATLASSIAN_DOMAIN || 'https://newellbrands.atlassian.net';
const ATLASSIAN_CLIENT_ID = process.env.ATLASSIAN_CLIENT_ID;
const ATLASSIAN_CLIENT_SECRET = process.env.ATLASSIAN_CLIENT_SECRET;

// GitHub API base URL (standard GitHub, not enterprise)
const GITHUB_API_BASE = 'https://api.github.com';

// Test mode configuration
const TEST_MODE = process.argv.includes('--test') || process.argv.includes('-t');
const TEST_COMMIT_LIMIT = 50; // Reduced for rate limiting
const TEST_PR_LIMIT = 5; // Reduced for rate limiting

// Debug mode configuration
const DEBUG_MODE = process.argv.includes('--debug') || process.argv.includes('-d');

// Rate limiting configuration
const RATE_LIMIT_DELAY = 2000; // 2 seconds between requests
const PER_PAGE = 30; // Smaller page size to reduce rate limit usage

// OAuth2 configuration
const REDIRECT_URI = 'http://localhost:3000/callback';
const PORT = 3000;

class ContributorAnalyzer {
    constructor() {
        this.contributors = new Map();
        this.jiraTickets = new Map();
        this.cycleTimeData = new Map();
        this.requestCount = 0;
        this.accessToken = null;
        this.refreshToken = null;
    }

    // Sleep function for rate limiting
    async sleep(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }

    // OAuth2 Authorization Code Flow
    async authenticateWithOAuth2() {
        if (!ATLASSIAN_CLIENT_ID || !ATLASSIAN_CLIENT_SECRET) {
            console.error('❌ OAuth2 credentials not configured');
            console.log('Please set ATLASSIAN_CLIENT_ID and ATLASSIAN_CLIENT_SECRET in your .env file');
            return false;
        }

        console.log('🔐 Starting OAuth2 authentication...');
        
        // Generate PKCE code verifier and challenge
        const codeVerifier = crypto.randomBytes(32).toString('base64url');
        const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
        
        // Generate state parameter for security
        const state = crypto.randomBytes(16).toString('hex');
        
        // Build authorization URL
        const authUrl = new URL('https://auth.atlassian.com/authorize');
        authUrl.searchParams.set('audience', 'api.atlassian.com');
        authUrl.searchParams.set('client_id', ATLASSIAN_CLIENT_ID);
        authUrl.searchParams.set('scope', 'read:jira-work read:jira-user');
        authUrl.searchParams.set('redirect_uri', REDIRECT_URI);
        authUrl.searchParams.set('state', state);
        authUrl.searchParams.set('response_type', 'code');
        authUrl.searchParams.set('prompt', 'consent');
        authUrl.searchParams.set('code_challenge', codeChallenge);
        authUrl.searchParams.set('code_challenge_method', 'S256');

        console.log(`🌐 Opening browser for authentication...`);
        console.log(`🔗 Authorization URL: ${authUrl.toString()}`);
        
        // Open browser (platform-specific)
        const { exec } = require('child_process');
        const platform = process.platform;
        
        if (platform === 'darwin') {
            exec(`open "${authUrl.toString()}"`);
        } else if (platform === 'win32') {
            exec(`start "${authUrl.toString()}"`);
        } else {
            exec(`xdg-open "${authUrl.toString()}"`);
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
                            <body>
                                <h2>Authentication Complete!</h2>
                                <p>You can close this window and return to the terminal.</p>
                                <script>window.close();</script>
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
                            resolve(tokens);
                        } else {
                            reject(new Error(`Token exchange failed: ${data}`));
                        }
                    } catch (e) {
                        reject(new Error(`Invalid token response: ${data}`));
                    }
                });
            });

            req.on('error', reject);
            req.write(postData);
            req.end();
        });
    }

    // Refresh access token if needed
    async refreshAccessToken() {
        if (!this.refreshToken) {
            return false;
        }

        return new Promise((resolve) => {
            const postData = JSON.stringify({
                grant_type: 'refresh_token',
                client_id: ATLASSIAN_CLIENT_ID,
                client_secret: ATLASSIAN_CLIENT_SECRET,
                refresh_token: this.refreshToken
            });

            const options = {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Content-Length': Buffer.byteLength(postData)
                }
            };

            const req = https.request('https://auth.atlassian.com/oauth/token', options, (res) => {
                let data = '';
                res.on('data', chunk => data += chunk);
                res.on('end', () => {
                    try {
                        const tokens = JSON.parse(data);
                        if (tokens.access_token) {
                            this.accessToken = tokens.access_token;
                            this.refreshToken = tokens.refresh_token || this.refreshToken;
                            resolve(true);
                        } else {
                            resolve(false);
                        }
                    } catch (e) {
                        resolve(false);
                    }
                });
            });

            req.on('error', () => resolve(false));
            req.write(postData);
            req.end();
        });
    }

    // HTTP request helper for GitHub with rate limiting
    async makeGitHubRequest(url, headers = {}) {
        // Add delay between requests
        if (this.requestCount > 0) {
            console.log(`  ⏳ Rate limiting: waiting ${RATE_LIMIT_DELAY}ms...`);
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
                console.log(`  🔧 GitHub API Debug (Request #${this.requestCount}):`);
                console.log(`     URL: ${url}`);
                console.log(`     Token: ${GITHUB_TOKEN ? '✅ Set (' + GITHUB_TOKEN.substring(0, 10) + '...)' : '❌ Not set'}`);
            }

            https.get(url, options, (res) => {
                let data = '';
                res.on('data', chunk => data += chunk);
                res.on('end', () => {
                    if (DEBUG_MODE) {
                        console.log(`  🔧 GitHub Response Debug:`);
                        console.log(`     Status: ${res.statusCode}`);
                        console.log(`     Data length: ${data.length} characters`);
                        console.log(`     Rate limit remaining: ${res.headers['x-ratelimit-remaining'] || 'unknown'}`);
                    }
                    
                    try {
                        const jsonData = JSON.parse(data);
                        
                        // Check for GitHub API errors
                        if (jsonData.message && jsonData.message.includes('API rate limit')) {
                            reject(new Error(`GitHub API rate limit exceeded: ${jsonData.message}`));
                            return;
                        }
                        
                        if (jsonData.message && jsonData.message.includes('Not Found')) {
                            reject(new Error(`GitHub repository not found: ${REPO_OWNER}/${REPO_NAME}`));
                            return;
                        }
                        
                        resolve(jsonData);
                    } catch (e) {
                        reject(new Error(`Invalid JSON response: ${data.substring(0, 200)}`));
                    }
                });
            }).on('error', (error) => {
                if (DEBUG_MODE) {
                    console.log(`  🔧 GitHub Error: ${error.message}`);
                }
                reject(error);
            });
        });
    }

    // HTTP request helper for Jira (with OAuth2)
    async makeJiraRequest(url, method = 'GET', postData = null) {
        return new Promise(async (resolve, reject) => {
            try {
                // Ensure we have an access token
                if (!this.accessToken) {
                    const refreshed = await this.refreshAccessToken();
                    if (!refreshed) {
                        reject(new Error('No valid access token available'));
                        return;
                    }
                }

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
                    console.log(`  🔧 Jira API Debug:`);
                    console.log(`     URL: ${url}`);
                    console.log(`     Method: ${method}`);
                    console.log(`     Token: ${this.accessToken ? '✅ Set (' + this.accessToken.substring(0, 10) + '...)' : '❌ Not set'}`);
                }

                const req = https.request(url, options, (res) => {
                    let data = '';
                    res.on('data', chunk => data += chunk);
                    res.on('end', () => {
                        if (DEBUG_MODE) {
                            console.log(`  🔧 Jira Response Debug:`);
                            console.log(`     Status: ${res.statusCode}`);
                            console.log(`     Data length: ${data.length} characters`);
                            if (data.length < 1000) {
                                console.log(`     Data: ${data}`);
                            }
                        }
                        
                        // Handle 401 by trying to refresh token
                        if (res.statusCode === 401) {
                            this.refreshAccessToken().then(refreshed => {
                                if (refreshed) {
                                    // Retry the request with new token
                                    this.makeJiraRequest(url, method, postData).then(resolve).catch(reject);
                                } else {
                                    reject(new Error('Authentication failed - token refresh unsuccessful'));
                                }
                            });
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

                req.on('error', (error) => {
                    if (DEBUG_MODE) {
                        console.log(`  🔧 Jira Error: ${error.message}`);
                    }
                    reject(error);
                });

                if (postData) {
                    req.write(postData);
                }
                req.end();
            } catch (error) {
                reject(error);
            }
        });
    }

    // GitHub API requests with smaller page sizes
    async getCommits(page = 1, perPage = PER_PAGE) {
        const url = `${GITHUB_API_BASE}/repos/${REPO_OWNER}/${REPO_NAME}/commits?page=${page}&per_page=${perPage}`;
        const commits = await this.makeGitHubRequest(url);
        
        // Ensure we return an array
        if (!Array.isArray(commits)) {
            console.warn('  ⚠️  Commits response is not an array:', typeof commits);
            return [];
        }
        
        return commits;
    }

    async getPullRequests(page = 1, perPage = PER_PAGE, state = 'all') {
        const url = `${GITHUB_API_BASE}/repos/${REPO_OWNER}/${REPO_NAME}/pulls?page=${page}&per_page=${perPage}&state=${state}`;
        const pullRequests = await this.makeGitHubRequest(url);
        
        // Ensure we return an array
        if (!Array.isArray(pullRequests)) {
            console.warn('  ⚠️  Pull requests response is not an array:', typeof pullRequests);
            return [];
        }
        
        return pullRequests;
    }

    async getPullRequestComments(prNumber) {
        const url = `${GITHUB_API_BASE}/repos/${REPO_OWNER}/${REPO_NAME}/issues/${prNumber}/comments?per_page=${PER_PAGE}`;
        const comments = await this.makeGitHubRequest(url);
        
        // Ensure we return an array
        if (!Array.isArray(comments)) {
            console.warn('  ⚠️  Comments response is not an array:', typeof comments);
            return [];
        }
        
        return comments;
    }

    async getPullRequestReviews(prNumber) {
        const url = `${GITHUB_API_BASE}/repos/${REPO_OWNER}/${REPO_NAME}/pulls/${prNumber}/reviews?per_page=${PER_PAGE}`;
        const reviews = await this.makeGitHubRequest(url);
        
        // Ensure we return an array
        if (!Array.isArray(reviews)) {
            console.warn('  ⚠️  Reviews response is not an array:', typeof reviews);
            return [];
        }
        
        return reviews;
    }

    async getPullRequestReviewComments(prNumber, reviewId) {
        const url = `${GITHUB_API_BASE}/repos/${REPO_OWNER}/${REPO_NAME}/pulls/${prNumber}/reviews/${reviewId}/comments?per_page=${PER_PAGE}`;
        const comments = await this.makeGitHubRequest(url);
        
        // Ensure we return an array
        if (!Array.isArray(comments)) {
            console.warn('  ⚠️  Review comments response is not an array:', typeof comments);
            return [];
        }
        
        return comments;
    }

    // Jira API requests
    async getJiraIssue(issueKey) {
        const url = `${ATLASSIAN_DOMAIN}/rest/api/3/issue/${issueKey}?expand=changelog`;
        return this.makeJiraRequest(url);
    }

    async searchJiraIssues(jql) {
        const url = `${ATLASSIAN_DOMAIN}/rest/api/3/search`;
        const postData = JSON.stringify({
            jql: jql,
            maxResults: 100,
            fields: ['summary', 'status', 'assignee', 'created', 'updated', 'statuscategorychangedate']
        });
        
        return this.makeJiraRequest(url, 'POST', postData);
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
                ticketAreas: new Set(),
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

            let inDevDate = null;
            let prodReleaseDate = null;
            const statusTransitions = [];

            // Parse changelog to find status transitions
            for (const history of issue.changelog.histories || []) {
                for (const item of history.items || []) {
                    if (item.field === 'status') {
                        const fromStatus = item.fromString?.toLowerCase();
                        const toStatus = item.toString?.toLowerCase();
                        const changeDate = new Date(history.created);
                        
                        statusTransitions.push({
                            from: fromStatus,
                            to: toStatus,
                            date: changeDate
                        });

                        if (fromStatus === 'in dev' || toStatus === 'in dev') {
                            inDevDate = changeDate;
                        }
                        if (fromStatus === 'prod release queue' || toStatus === 'prod release queue') {
                            prodReleaseDate = changeDate;
                        }
                    }
                }
            }

            // Log available status transitions for debugging
            if (DEBUG_MODE) {
                if (statusTransitions.length > 0) {
                    console.log(`  Status transitions for ${issueKey}:`);
                    statusTransitions.forEach(transition => {
                        console.log(`    ${transition.from || 'null'} → ${transition.to || 'null'} (${transition.date.toISOString().split('T')[0]})`);
                    });
                } else {
                    console.log(`  No status transitions found for ${issueKey}`);
                }
            }

            if (inDevDate && prodReleaseDate) {
                const cycleTime = (prodReleaseDate - inDevDate) / (1000 * 60 * 60 * 24); // days
                console.log(`  ✅ Cycle time calculated: ${cycleTime.toFixed(1)} days`);
                return cycleTime;
            } else {
                if (DEBUG_MODE) {
                    if (!inDevDate) console.log(`  ❌ No "In Dev" status found for ${issueKey}`);
                    if (!prodReleaseDate) console.log(`  ❌ No "Prod Release Queue" status found for ${issueKey}`);
                }
            }

            return null;
        } catch (error) {
            console.warn(`Error calculating cycle time for ${issueKey}:`, error.message);
            return null;
        }
    }

    // Analyze all data
    async analyzeRepository() {
        // Debug: Log environment variables
        console.log('🔧 ENVIRONMENT VARIABLES DEBUG:');
        console.log('='.repeat(50));
        console.log(`GITHUB_PERSONAL_ACCESS_TOKEN: ${process.env.GITHUB_PERSONAL_ACCESS_TOKEN ? '✅ Set (' + process.env.GITHUB_PERSONAL_ACCESS_TOKEN.substring(0, 10) + '...)' : '❌ Not set'}`);
        console.log(`ATLASSIAN_DOMAIN: ${ATLASSIAN_DOMAIN}`);
        console.log(`ATLASSIAN_CLIENT_ID: ${ATLASSIAN_CLIENT_ID ? '✅ Set (' + ATLASSIAN_CLIENT_ID.substring(0, 10) + '...)' : '❌ Not set'}`);
        console.log(`ATLASSIAN_CLIENT_SECRET: ${ATLASSIAN_CLIENT_SECRET ? '✅ Set (' + ATLASSIAN_CLIENT_SECRET.substring(0, 10) + '...)' : '❌ Not set'}`);
        console.log(`Rate limit delay: ${RATE_LIMIT_DELAY}ms between requests`);
        console.log(`Page size: ${PER_PAGE} items per request`);
        console.log('='.repeat(50));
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

        // 1. Get all commits (last year)
        console.log('📝 Analyzing commits...');
        await this.analyzeCommits();

        // 2. Get all pull requests
        console.log('🔀 Analyzing pull requests...');
        await this.analyzePullRequests();

        // 3. Get Jira tickets and calculate cycle times (if authenticated)
        if (authSuccess) {
            console.log('🎫 Analyzing Jira tickets and cycle times...');
            await this.analyzeJiraTickets();
        }

        // 4. Generate report
        console.log('📊 Generating report...');
        this.generateReport();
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
                        if (DEBUG_MODE) {
                            console.log(`  Reached commits older than 1 year at commit ${commit.sha.substring(0, 8)}`);
                        }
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
                        if (DEBUG_MODE) {
                            console.log(`  Reached PRs older than 1 year at PR #${pr.number}`);
                        }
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

                    // Analyze PR comments (only for recent PRs to save rate limit)
                    if (totalPRs <= 10) {
                        await this.analyzePRComments(pr.number);
                        await this.analyzePRReviews(pr.number);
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

    // Analyze PR comments
    async analyzePRComments(prNumber) {
        try {
            const comments = await this.getPullRequestComments(prNumber);
            
            for (const comment of comments) {
                const username = comment.user?.login;
                if (username) {
                    const contributor = this.initializeContributor(username);
                    contributor.prComments++;
                    this.updateFirstActionDate(username, comment.created_at);
                }
            }
        } catch (error) {
            console.warn(`Error fetching PR comments for #${prNumber}:`, error.message);
        }
    }

    // Analyze PR reviews
    async analyzePRReviews(prNumber) {
        try {
            const reviews = await this.getPullRequestReviews(prNumber);
            
            for (const review of reviews) {
                const username = review.user?.login;
                if (username) {
                    const contributor = this.initializeContributor(username);
                    contributor.codeReviews++;
                    this.updateFirstActionDate(username, review.submitted_at);
                }

                // Skip review comments to save rate limit
                // await this.analyzeReviewComments(prNumber, review.id);
            }
        } catch (error) {
            console.warn(`Error fetching PR reviews for #${prNumber}:`, error.message);
        }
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

        // Sort by total activity (commits + PRs + reviews + comments)
        report.contributors.sort((a, b) => {
            const aTotal = a.commits + a.prsCreated + a.codeReviews + a.prComments + a.reviewComments;
            const bTotal = b.commits + b.prsCreated + b.codeReviews + b.prComments + b.reviewComments;
            return bTotal - aTotal;
        });

        // Save report
        const reportPath = 'contributor_analysis_report.json';
        fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));

        // Display table
        console.log('\n📊 CONTRIBUTOR ANALYSIS REPORT');
        console.log('='.repeat(120));
        console.log('Username'.padEnd(20) + 'First Action'.padEnd(12) + 'PRs'.padEnd(4) + 'Reviews'.padEnd(8) + 'Comments'.padEnd(9) + 'Commits'.padEnd(8) + 'Tickets'.padEnd(8) + 'Avg Cycle'.padEnd(10) + 'Areas');
        console.log('='.repeat(120));

        for (const contributor of report.contributors) {
            const firstAction = contributor.firstActionDate ? contributor.firstActionDate.split('T')[0] : 'N/A';
            console.log(
                contributor.username.padEnd(20) +
                firstAction.padEnd(12) +
                contributor.prsCreated.toString().padEnd(4) +
                contributor.codeReviews.toString().padEnd(8) +
                (contributor.prComments + contributor.reviewComments).toString().padEnd(9) +
                contributor.commits.toString().padEnd(8) +
                contributor.totalJiraTickets.toString().padEnd(8) +
                contributor.avgCycleTime.padEnd(10) +
                contributor.ticketAreas
            );
        }

        console.log('='.repeat(120));
        console.log(`\n📄 Full report saved to: ${reportPath}`);
        console.log(`📊 Total API requests made: ${this.requestCount}`);
        console.log(`🔐 Jira integration: ${this.accessToken ? '✅ Enabled' : '❌ Disabled'}`);
    }

    // Categorize ticket areas
    categorizeTicketAreas(tickets) {
        const areas = new Set();
        for (const ticket of tickets) {
            // NewellBrands specific patterns (ODCD tickets)
            if (ticket.startsWith('ODCD-')) {
                const ticketNum = parseInt(ticket.replace('ODCD-', ''));
                if (ticketNum >= 33000 && ticketNum < 34000) areas.add('E-commerce Features');
                else if (ticketNum >= 32000 && ticketNum < 33000) areas.add('API Development');
                else if (ticketNum >= 31000 && ticketNum < 32000) areas.add('Bug Fixes');
                else if (ticketNum >= 11000 && ticketNum < 12000) areas.add('Legacy Issues');
                else if (ticketNum >= 27000 && ticketNum < 28000) areas.add('Performance');
                else areas.add('General Development');
            }
            // Generic patterns (for other ticket formats)
            else if (ticket.includes('ECOMM')) areas.add('E-commerce');
            else if (ticket.includes('UI')) areas.add('UI/UX');
            else if (ticket.includes('API')) areas.add('API');
            else if (ticket.includes('TEST')) areas.add('Testing');
            else if (ticket.includes('BUG')) areas.add('Bug Fixes');
            else if (ticket.includes('FEAT')) areas.add('Features');
            else if (ticket.includes('PERF')) areas.add('Performance');
            else if (ticket.includes('SEC')) areas.add('Security');
        }
        return Array.from(areas).join(', ') || 'General';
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
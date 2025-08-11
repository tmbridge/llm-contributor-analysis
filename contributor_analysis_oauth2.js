#!/usr/bin/env node

// Load environment variables from .env file
require('dotenv').config();

const https = require('https');
const fs = require('fs');
const sqlite3 = require('sqlite3').verbose();

// Configuration
const GITHUB_TOKEN = process.env.GITHUB_PERSONAL_ACCESS_TOKEN;
const REPO_OWNER = 'NewellBrands';
const REPO_NAME = 'ecom-commercecloud';

// Atlassian OAuth2 Configuration
const ATLASSIAN_DOMAIN = process.env.ATLASSIAN_DOMAIN || 'https://newellbrands.atlassian.net';
const ATLASSIAN_EMAIL = process.env.ATLASSIAN_EMAIL;
const ATLASSIAN_CLIENT_ID = process.env.ATLASSIAN_CLIENT_ID;
const ATLASSIAN_CLIENT_SECRET = process.env.ATLASSIAN_CLIENT_SECRET;

// GitHub API base URL (standard GitHub, not enterprise)
const GITHUB_API_BASE = 'https://api.github.com';

// Test mode configuration
const TEST_MODE = process.argv.includes('--test') || process.argv.includes('-t');
const TEST_COMMIT_LIMIT = 100;
const TEST_PR_LIMIT = 10;

// Debug mode configuration
const DEBUG_MODE = process.argv.includes('--debug') || process.argv.includes('-d');

// SQLite database for caching
const DB_PATH = './jira_cache.db';

class ContributorAnalyzer {
    constructor() {
        this.contributors = new Map();
        this.jiraTickets = new Map();
        this.cycleTimeData = new Map();
        this.db = null;
        this.accessToken = null;
        this.initDatabase();
    }

    // Initialize SQLite database for caching
    initDatabase() {
        this.db = new sqlite3.Database(DB_PATH);
        
        // Create tables for caching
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
            
            // Cache for Jira search results
            this.db.run(`
                CREATE TABLE IF NOT EXISTS jira_searches (
                    jql TEXT PRIMARY KEY,
                    results TEXT,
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
        });
    }

    // Close database connection
    closeDatabase() {
        if (this.db) {
            this.db.close();
        }
    }

    // Get OAuth access token
    async getAccessToken() {
        return new Promise((resolve, reject) => {
            // Check if we have a valid cached token
            this.db.get(
                'SELECT * FROM oauth_tokens WHERE expires_at > datetime("now") ORDER BY created_at DESC LIMIT 1',
                async (err, row) => {
                    if (err) {
                        reject(err);
                        return;
                    }

                    if (row) {
                        if (DEBUG_MODE) {
                            console.log('  📦 Using cached OAuth token');
                        }
                        this.accessToken = row.access_token;
                        resolve(row.access_token);
                        return;
                    }

                    // No valid token, need to get a new one
                    console.log('  🔐 Getting new OAuth access token...');
                    
                    if (!ATLASSIAN_CLIENT_ID || !ATLASSIAN_CLIENT_SECRET) {
                        reject(new Error('OAuth2 credentials not configured'));
                        return;
                    }

                    // For OAuth2, we need to use the authorization code flow
                    // Since this is a script, we'll use the client credentials flow if available
                    // Otherwise, we'll need to implement the full OAuth2 flow
                    
                    try {
                        // Try client credentials flow first
                        const tokenData = await this.getClientCredentialsToken();
                        
                        // Cache the token
                        this.db.run(
                            `INSERT OR REPLACE INTO oauth_tokens (access_token, refresh_token, expires_at, created_at)
                             VALUES (?, ?, ?, ?)`,
                            [
                                tokenData.access_token,
                                tokenData.refresh_token || null,
                                new Date(Date.now() + tokenData.expires_in * 1000).toISOString(),
                                new Date().toISOString()
                            ]
                        );

                        this.accessToken = tokenData.access_token;
                        resolve(tokenData.access_token);
                    } catch (error) {
                        reject(error);
                    }
                }
            );
        });
    }

    // Get client credentials token
    async getClientCredentialsToken() {
        return new Promise((resolve, reject) => {
            const postData = JSON.stringify({
                grant_type: 'client_credentials',
                client_id: ATLASSIAN_CLIENT_ID,
                client_secret: ATLASSIAN_CLIENT_SECRET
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
                        const tokenData = JSON.parse(data);
                        if (tokenData.access_token) {
                            resolve(tokenData);
                        } else {
                            reject(new Error(`OAuth token request failed: ${data}`));
                        }
                    } catch (e) {
                        reject(new Error(`Invalid OAuth response: ${data}`));
                    }
                });
            });

            req.on('error', reject);
            req.write(postData);
            req.end();
        });
    }

    // HTTP request helper for GitHub
    async makeGitHubRequest(url, headers = {}) {
        return new Promise((resolve, reject) => {
            const options = {
                headers: {
                    'User-Agent': 'Contributor-Analyzer/1.0',
                    'Authorization': `Bearer ${GITHUB_TOKEN}`,
                    ...headers
                }
            };

            https.get(url, options, (res) => {
                let data = '';
                res.on('data', chunk => data += chunk);
                res.on('end', () => {
                    try {
                        const jsonData = JSON.parse(data);
                        resolve(jsonData);
                    } catch (e) {
                        resolve(data);
                    }
                });
            }).on('error', (error) => {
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
                    await this.getAccessToken();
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

    // Get Jira issue with caching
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
                                status: row.status,
                                assignee: row.assignee,
                                created: row.created,
                                updated: row.updated
                            },
                            changelog: row.changelog ? JSON.parse(row.changelog) : null
                        });
                        return;
                    }

                    // Fetch from API
                    try {
                        const url = `${ATLASSIAN_DOMAIN}/rest/api/3/issue/${issueKey}?expand=changelog`;
                        const issue = await this.makeJiraRequest(url);
                        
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

    // Search Jira issues with caching
    async searchJiraIssues(jql) {
        return new Promise((resolve, reject) => {
            // Check cache first
            this.db.get(
                'SELECT * FROM jira_searches WHERE jql = ?',
                [jql],
                async (err, row) => {
                    if (err) {
                        reject(err);
                        return;
                    }

                    // If cached and less than 1 hour old, use cache
                    if (row && (Date.now() - new Date(row.last_fetched).getTime()) < 3600000) {
                        if (DEBUG_MODE) {
                            console.log(`  📦 Using cached search results for: ${jql.substring(0, 50)}...`);
                        }
                        resolve(JSON.parse(row.results));
                        return;
                    }

                    // Fetch from API
                    try {
                        const url = `${ATLASSIAN_DOMAIN}/rest/api/3/search`;
                        const postData = JSON.stringify({
                            jql: jql,
                            maxResults: 100,
                            fields: ['summary', 'status', 'assignee', 'created', 'updated', 'statuscategorychangedate']
                        });
                        
                        const results = await this.makeJiraRequest(url, 'POST', postData);
                        
                        // Cache the result
                        this.db.run(
                            `INSERT OR REPLACE INTO jira_searches (jql, results, last_fetched)
                             VALUES (?, ?, ?)`,
                            [jql, JSON.stringify(results), new Date().toISOString()]
                        );

                        resolve(results);
                    } catch (error) {
                        reject(error);
                    }
                }
            );
        });
    }

    // GitHub API requests
    async getCommits(page = 1, perPage = 100) {
        const url = `${GITHUB_API_BASE}/repos/${REPO_OWNER}/${REPO_NAME}/commits?page=${page}&per_page=${perPage}`;
        return this.makeGitHubRequest(url);
    }

    async getPullRequests(page = 1, perPage = 100, state = 'all') {
        const url = `${GITHUB_API_BASE}/repos/${REPO_OWNER}/${REPO_NAME}/pulls?page=${page}&per_page=${perPage}&state=${state}`;
        return this.makeGitHubRequest(url);
    }

    async getPullRequestComments(prNumber) {
        const url = `${GITHUB_API_BASE}/repos/${REPO_OWNER}/${REPO_NAME}/issues/${prNumber}/comments`;
        return this.makeGitHubRequest(url);
    }

    async getPullRequestReviews(prNumber) {
        const url = `${GITHUB_API_BASE}/repos/${REPO_OWNER}/${REPO_NAME}/pulls/${prNumber}/reviews`;
        return this.makeGitHubRequest(url);
    }

    async getPullRequestReviewComments(prNumber, reviewId) {
        const url = `${GITHUB_API_BASE}/repos/${REPO_OWNER}/${REPO_NAME}/pulls/${prNumber}/reviews/${reviewId}/comments`;
        return this.makeGitHubRequest(url);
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
        console.log(`ATLASSIAN_EMAIL: ${ATLASSIAN_EMAIL ? '✅ Set (' + ATLASSIAN_EMAIL + ')' : '❌ Not set'}`);
        console.log(`ATLASSIAN_CLIENT_ID: ${ATLASSIAN_CLIENT_ID ? '✅ Set (' + ATLASSIAN_CLIENT_ID.substring(0, 10) + '...)' : '❌ Not set'}`);
        console.log(`ATLASSIAN_CLIENT_SECRET: ${ATLASSIAN_CLIENT_SECRET ? '✅ Set (' + ATLASSIAN_CLIENT_SECRET.substring(0, 10) + '...)' : '❌ Not set'}`);
        console.log('='.repeat(50));
        console.log('');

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

        // 3. Get Jira tickets and calculate cycle times
        console.log('🎫 Analyzing Jira tickets and cycle times...');
        await this.analyzeJiraTickets();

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
                const commits = await this.getCommits(page, 100);
                
                if (!commits || commits.length === 0) {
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
                    break;
                }

                if (TEST_MODE && totalCommits >= TEST_COMMIT_LIMIT) {
                    console.log(`  🧪 Test mode: Limited to ${TEST_COMMIT_LIMIT} commits`);
                    break;
                }

                page++;
                
                // Rate limiting
                await new Promise(resolve => setTimeout(resolve, 100));
                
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
                const pullRequests = await this.getPullRequests(page, 100, 'all');
                
                if (!pullRequests || pullRequests.length === 0) {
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

                    // Analyze PR comments
                    await this.analyzePRComments(pr.number);

                    // Analyze PR reviews
                    await this.analyzePRReviews(pr.number);
                }

                if (!hasRecentPRs) {
                    break;
                }

                if (TEST_MODE && totalPRs >= TEST_PR_LIMIT) {
                    console.log(`  🧪 Test mode: Limited to ${TEST_PR_LIMIT} pull requests`);
                    break;
                }

                page++;
                
                // Rate limiting
                await new Promise(resolve => setTimeout(resolve, 100));
                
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

                // Analyze review comments
                await this.analyzeReviewComments(prNumber, review.id);
            }
        } catch (error) {
            console.warn(`Error fetching PR reviews for #${prNumber}:`, error.message);
        }
    }

    // Analyze review comments
    async analyzeReviewComments(prNumber, reviewId) {
        try {
            const comments = await this.getPullRequestReviewComments(prNumber, reviewId);
            
            for (const comment of comments) {
                const username = comment.user?.login;
                if (username) {
                    const contributor = this.initializeContributor(username);
                    contributor.reviewComments++;
                    this.updateFirstActionDate(username, comment.created_at);
                }
            }
        } catch (error) {
            console.warn(`Error fetching review comments for PR #${prNumber}, review ${reviewId}:`, error.message);
        }
    }

    // Analyze Jira tickets
    async analyzeJiraTickets() {
        if (!ATLASSIAN_CLIENT_ID || !ATLASSIAN_CLIENT_SECRET) {
            console.log('  ⚠️  OAuth2 credentials not configured, skipping Jira analysis');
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
        console.log(`💾 Jira cache database: ${DB_PATH}`);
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
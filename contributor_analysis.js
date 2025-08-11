#!/usr/bin/env node

// Load environment variables from .env file
require('dotenv').config();

const https = require('https');
const fs = require('fs');

// Configuration
const GITHUB_TOKEN = process.env.GITHUB_PERSONAL_ACCESS_TOKEN;
const REPO_OWNER = 'NewellBrands';
const REPO_NAME = 'ecom-commercecloud';
const ATLASSIAN_CLOUD_ID = process.env.ATLASSIAN_CLOUD_ID || '2dfaad54-855a-4ca3-9f1f-4317d35de40b';

// GitHub API base URL (standard GitHub, not enterprise)
const GITHUB_API_BASE = 'https://api.github.com';

// Test mode configuration
const TEST_MODE = process.argv.includes('--test') || process.argv.includes('-t');
const TEST_COMMIT_LIMIT = 100;
const TEST_PR_LIMIT = 10;

// Debug mode configuration
const DEBUG_MODE = process.argv.includes('--debug') || process.argv.includes('-d');

// Atlassian API base URL
const ATLASSIAN_API_BASE = `https://api.atlassian.com/ex/jira/${ATLASSIAN_CLOUD_ID}/rest/api/3`;

class ContributorAnalyzer {
    constructor() {
        this.contributors = new Map();
        this.jiraTickets = new Map();
        this.cycleTimeData = new Map();
    }

    // HTTP request helper
    async makeRequest(url, headers = {}) {
        return new Promise((resolve, reject) => {
            const options = {
                headers: {
                    'User-Agent': 'Contributor-Analyzer/1.0',
                    'Authorization': `Bearer ${GITHUB_TOKEN}`,
                    ...headers
                }
            };

            // Override Authorization for Jira requests
            if (headers['Authorization']) {
                options.headers['Authorization'] = headers['Authorization'];
            }

            if (DEBUG_MODE && url.includes('atlassian.com')) {
                console.log(`  🔧 HTTP Request Debug:`);
                console.log(`     URL: ${url}`);
                console.log(`     Method: GET`);
                console.log(`     Headers: ${JSON.stringify(options.headers, null, 2)}`);
            }

            https.get(url, options, (res) => {
                let data = '';
                res.on('data', chunk => data += chunk);
                res.on('end', () => {
                    if (DEBUG_MODE && url.includes('atlassian.com')) {
                        console.log(`  🔧 HTTP Response Debug:`);
                        console.log(`     Status: ${res.statusCode}`);
                        console.log(`     Headers: ${JSON.stringify(res.headers, null, 2)}`);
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
            }).on('error', (error) => {
                if (DEBUG_MODE && url.includes('atlassian.com')) {
                    console.log(`  🔧 HTTP Error: ${error.message}`);
                }
                reject(error);
            });
        });
    }

    // GitHub API requests
    async getCommits(page = 1, perPage = 100) {
        const url = `${GITHUB_API_BASE}/repos/${REPO_OWNER}/${REPO_NAME}/commits?page=${page}&per_page=${perPage}`;
        return this.makeRequest(url);
    }

    async getPullRequests(page = 1, perPage = 100, state = 'all') {
        const url = `${GITHUB_API_BASE}/repos/${REPO_OWNER}/${REPO_NAME}/pulls?page=${page}&per_page=${perPage}&state=${state}`;
        return this.makeRequest(url);
    }

    async getPullRequestComments(prNumber) {
        const url = `${GITHUB_API_BASE}/repos/${REPO_OWNER}/${REPO_NAME}/pulls/${prNumber}/comments`;
        return this.makeRequest(url);
    }

    async getPullRequestReviews(prNumber) {
        const url = `${GITHUB_API_BASE}/repos/${REPO_OWNER}/${REPO_NAME}/pulls/${prNumber}/reviews`;
        return this.makeRequest(url);
    }

    async getPullRequestReviewComments(prNumber, reviewId) {
        const url = `${GITHUB_API_BASE}/repos/${REPO_OWNER}/${REPO_NAME}/pulls/${prNumber}/reviews/${reviewId}/comments`;
        return this.makeRequest(url);
    }

    // Atlassian/Jira API requests
    async getJiraIssue(issueKey) {
        const url = `${ATLASSIAN_API_BASE}/issue/${issueKey}?expand=changelog`;
        
        if (DEBUG_MODE) {
            console.log(`  🔧 Jira API Debug for ${issueKey}:`);
            console.log(`     URL: ${url}`);
            console.log(`     Token: ${process.env.ATLASSIAN_TOKEN ? '✅ Set (' + process.env.ATLASSIAN_TOKEN.substring(0, 10) + '...)' : '❌ Not set'}`);
            console.log(`     Cloud ID: ${ATLASSIAN_CLOUD_ID}`);
        }
        
        return this.makeRequest(url, {
            'Authorization': `Bearer ${process.env.ATLASSIAN_TOKEN}`,
            'Accept': 'application/json'
        });
    }

    async searchJiraIssues(jql) {
        const url = `${ATLASSIAN_API_BASE}/search`;
        const postData = JSON.stringify({
            jql: jql,
            maxResults: 100,
            fields: ['summary', 'status', 'assignee', 'created', 'updated', 'statuscategorychangedate']
        });

        return new Promise((resolve, reject) => {
            const options = {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${process.env.ATLASSIAN_TOKEN}`,
                    'Accept': 'application/json',
                    'Content-Type': 'application/json',
                    'Content-Length': Buffer.byteLength(postData)
                }
            };

            const req = https.request(url, options, (res) => {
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
            });

            req.on('error', reject);
            req.write(postData);
            req.end();
        });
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
        console.log(`GITHUB_ENTERPRISE_HOST: ${process.env.GITHUB_ENTERPRISE_HOST ? '✅ Set (' + process.env.GITHUB_ENTERPRISE_HOST + ')' : '❌ Not set'}`);
        console.log(`ATLASSIAN_CLOUD_ID: ${process.env.ATLASSIAN_CLOUD_ID ? '✅ Set (' + process.env.ATLASSIAN_CLOUD_ID + ')' : '❌ Not set'}`);
        console.log(`ATLASSIAN_TOKEN: ${process.env.ATLASSIAN_TOKEN ? '✅ Set (' + process.env.ATLASSIAN_TOKEN.substring(0, 10) + '...)' : '❌ Not set'}`);
        console.log(`DEBUG: ${process.env.DEBUG ? '✅ Set (' + process.env.DEBUG + ')' : '❌ Not set'}`);
        console.log('='.repeat(50));
        console.log(`Script Cloud ID: ${ATLASSIAN_CLOUD_ID}`);
        console.log(`Script Token: ${process.env.ATLASSIAN_TOKEN ? '✅ Set (' + process.env.ATLASSIAN_TOKEN.substring(0, 10) + '...)' : '❌ Not set'}`);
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
        console.log('📊 Generating comprehensive report...');
        this.generateReport();
    }

    async analyzeCommits() {
        let page = 1;
        const oneYearAgo = new Date();
        oneYearAgo.setFullYear(oneYearAgo.getFullYear() - 1);

        if (TEST_MODE) {
            console.log(`🧪 TEST MODE: Analyzing only the most recent ${TEST_COMMIT_LIMIT} commits...`);
        } else {
            console.log(`Analyzing commits from ${oneYearAgo.toISOString().split('T')[0]} onwards...`);
        }

        let totalProcessed = 0;

        while (true) {
            try {
                const commits = await this.getCommits(page);
                if (!Array.isArray(commits) || commits.length === 0) {
                    console.log(`No more commits found on page ${page}`);
                    break;
                }

                console.log(`Processing ${commits.length} commits from page ${page}...`);
                let hasRecentCommits = false;
                let processedCount = 0;

                for (const commit of commits) {
                    const commitDate = new Date(commit.commit.author.date);
                    
                    // Check test mode limit
                    if (TEST_MODE && totalProcessed >= TEST_COMMIT_LIMIT) {
                        console.log(`🧪 TEST MODE: Reached limit of ${TEST_COMMIT_LIMIT} commits`);
                        return;
                    }
                    
                    if (!TEST_MODE && commitDate < oneYearAgo) {
                        console.log(`Reached commits older than one year, stopping at page ${page}`);
                        hasRecentCommits = false;
                        break;
                    }

                    hasRecentCommits = true;
                    processedCount++;
                    totalProcessed++;
                    const username = commit.author?.login || commit.commit.author.name;
                    if (username) {
                        const contributor = this.initializeContributor(username);
                        contributor.commits++;
                        this.updateFirstActionDate(username, commit.commit.author.date);

                        // Extract Jira tickets from commit message
                        const jiraTickets = this.extractJiraTickets(commit.commit.message);
                        jiraTickets.forEach(ticket => contributor.jiraTickets.add(ticket));
                    }
                }

                console.log(`Processed ${processedCount} commits from page ${page} (Total: ${totalProcessed})`);
                if (!hasRecentCommits) break;
                page++;
            } catch (error) {
                console.error('Error fetching commits:', error.message);
                break;
            }
        }
    }

    async analyzePullRequests() {
        let page = 1;
        const oneYearAgo = new Date();
        oneYearAgo.setFullYear(oneYearAgo.getFullYear() - 1);

        if (TEST_MODE) {
            console.log(`🧪 TEST MODE: Analyzing only the most recent ${TEST_PR_LIMIT} pull requests...`);
        } else {
            console.log(`Analyzing pull requests from ${oneYearAgo.toISOString().split('T')[0]} onwards...`);
        }

        let totalProcessed = 0;

        while (true) {
            try {
                const prs = await this.getPullRequests(page);
                if (!Array.isArray(prs) || prs.length === 0) {
                    console.log(`No more pull requests found on page ${page}`);
                    break;
                }

                console.log(`Processing ${prs.length} pull requests from page ${page}...`);
                let hasRecentPRs = false;
                let processedCount = 0;

                for (const pr of prs) {
                    const prDate = new Date(pr.created_at);
                    
                    // Check test mode limit
                    if (TEST_MODE && totalProcessed >= TEST_PR_LIMIT) {
                        console.log(`🧪 TEST MODE: Reached limit of ${TEST_PR_LIMIT} pull requests`);
                        return;
                    }
                    
                    if (!TEST_MODE && prDate < oneYearAgo) {
                        console.log(`Reached pull requests older than one year, stopping at page ${page}`);
                        hasRecentPRs = false;
                        break;
                    }

                    hasRecentPRs = true;
                    processedCount++;
                    totalProcessed++;
                    const username = pr.user?.login;
                    if (username) {
                        const contributor = this.initializeContributor(username);
                        contributor.prsCreated++;
                        this.updateFirstActionDate(username, pr.created_at);

                        // Extract Jira tickets from PR title and body
                        const jiraTickets = [
                            ...this.extractJiraTickets(pr.title),
                            ...this.extractJiraTickets(pr.body)
                        ];
                        jiraTickets.forEach(ticket => contributor.jiraTickets.add(ticket));

                        // Get PR comments
                        await this.analyzePRComments(pr.number);

                        // Get PR reviews
                        await this.analyzePRReviews(pr.number);
                    }
                }

                console.log(`Processed ${processedCount} pull requests from page ${page} (Total: ${totalProcessed})`);
                if (!hasRecentPRs) break;
                page++;
            } catch (error) {
                console.error('Error fetching pull requests:', error.message);
                break;
            }
        }
    }

    async analyzePRComments(prNumber) {
        try {
            const comments = await this.getPullRequestComments(prNumber);
            if (Array.isArray(comments)) {
                for (const comment of comments) {
                    const username = comment.user?.login;
                    if (username) {
                        const contributor = this.initializeContributor(username);
                        contributor.prComments++;
                        this.updateFirstActionDate(username, comment.created_at);

                        // Extract Jira tickets from comments
                        const jiraTickets = this.extractJiraTickets(comment.body);
                        jiraTickets.forEach(ticket => contributor.jiraTickets.add(ticket));
                    }
                }
            }
        } catch (error) {
            console.warn(`Error fetching PR comments for #${prNumber}:`, error.message);
        }
    }

    async analyzePRReviews(prNumber) {
        try {
            const reviews = await this.getPullRequestReviews(prNumber);
            if (Array.isArray(reviews)) {
                for (const review of reviews) {
                    const username = review.user?.login;
                    if (username) {
                        const contributor = this.initializeContributor(username);
                        contributor.codeReviews++;
                        this.updateFirstActionDate(username, review.submitted_at);

                        // Get review comments
                        await this.analyzeReviewComments(prNumber, review.id);
                    }
                }
            }
        } catch (error) {
            console.warn(`Error fetching PR reviews for #${prNumber}:`, error.message);
        }
    }

    async analyzeReviewComments(prNumber, reviewId) {
        try {
            const comments = await this.getPullRequestReviewComments(prNumber, reviewId);
            if (Array.isArray(comments)) {
                for (const comment of comments) {
                    const username = comment.user?.login;
                    if (username) {
                        const contributor = this.initializeContributor(username);
                        contributor.reviewComments++;
                        this.updateFirstActionDate(username, comment.created_at);
                    }
                }
            }
        } catch (error) {
            console.warn(`Error fetching review comments for PR #${prNumber}, review ${reviewId}:`, error.message);
        }
    }

    async analyzeJiraTickets() {
        // Collect all unique Jira tickets
        const allTickets = new Set();
        for (const contributor of this.contributors.values()) {
            contributor.jiraTickets.forEach(ticket => allTickets.add(ticket));
        }

        console.log(`Found ${allTickets.size} unique Jira tickets to analyze`);

        // Check if Atlassian credentials are available
        if (!process.env.ATLASSIAN_CLOUD_ID || !process.env.ATLASSIAN_TOKEN) {
            console.log('⚠️  Atlassian credentials not configured - cycle time calculations will be skipped');
            console.log('   Set ATLASSIAN_CLOUD_ID and ATLASSIAN_TOKEN environment variables for cycle time analysis');
            console.log(`   Current ATLASSIAN_CLOUD_ID: ${process.env.ATLASSIAN_CLOUD_ID ? 'Set' : 'Not set'}`);
            console.log(`   Current ATLASSIAN_TOKEN: ${process.env.ATLASSIAN_TOKEN ? 'Set' : 'Not set'}`);
            return;
        }

        console.log(`✅ Atlassian credentials found - attempting cycle time analysis for ${allTickets.size} tickets`);
        console.log('='.repeat(80));

        // Calculate cycle times for each ticket
        let processedCount = 0;
        for (const ticket of allTickets) {
            try {
                console.log(`\n🔍 Analyzing cycle time for ticket ${ticket}...`);
                console.log('-'.repeat(40));
                const cycleTime = await this.calculateCycleTime(ticket);
                if (cycleTime !== null) {
                    this.cycleTimeData.set(ticket, cycleTime);
                    processedCount++;
                    
                    // Add cycle time to contributors who worked on this ticket
                    for (const contributor of this.contributors.values()) {
                        if (contributor.jiraTickets.has(ticket)) {
                            contributor.cycleTimes.push(cycleTime);
                        }
                    }
                } else {
                    console.log(`  ❌ No cycle time data available for ${ticket}`);
                }
                console.log('-'.repeat(40));
            } catch (error) {
                console.warn(`Error analyzing ticket ${ticket}:`, error.message);
            }
        }
        
        console.log(`\n✅ Successfully analyzed cycle times for ${processedCount} tickets`);
        console.log('='.repeat(80));
    }

    generateReport() {
        console.log('\n' + '='.repeat(120));
        console.log('📊 COMPREHENSIVE CONTRIBUTOR ANALYSIS REPORT');
        console.log('='.repeat(120));

        // Convert contributors to array and sort by activity
        const contributorsArray = Array.from(this.contributors.values())
            .sort((a, b) => {
                const totalActivityA = a.prsCreated + a.codeReviews + a.commits;
                const totalActivityB = b.prsCreated + b.codeReviews + b.commits;
                return totalActivityB - totalActivityA;
            });

        // Calculate averages
        const totalContributors = contributorsArray.length;
        const avgPRs = contributorsArray.reduce((sum, c) => sum + c.prsCreated, 0) / totalContributors;
        const avgReviews = contributorsArray.reduce((sum, c) => sum + c.codeReviews, 0) / totalContributors;
        const avgComments = contributorsArray.reduce((sum, c) => sum + c.prComments, 0) / totalContributors;

        console.log(`\n📈 SUMMARY STATISTICS:`);
        console.log(`Total Contributors: ${totalContributors}`);
        console.log(`Average PRs per contributor: ${avgPRs.toFixed(1)}`);
        console.log(`Average code reviews per contributor: ${avgReviews.toFixed(1)}`);
        console.log(`Average PR comments per contributor: ${avgComments.toFixed(1)}`);

        // Generate detailed table
        console.log('\n' + '='.repeat(120));
        console.log('DETAILED CONTRIBUTOR ACTIVITY TABLE');
        console.log('='.repeat(120));

        // Table header
        console.log(
            'Contributor'.padEnd(20) +
            'First Action'.padEnd(12) +
            'PRs'.padEnd(4) +
            'Reviews'.padEnd(8) +
            'Comments'.padEnd(9) +
            'Commits'.padEnd(8) +
            'Tickets'.padEnd(8) +
            'Avg Cycle Time'.padEnd(15) +
            'Ticket Areas'
        );
        console.log('-'.repeat(120));

        // Table rows
        for (const contributor of contributorsArray) {
            const avgCycleTime = contributor.cycleTimes.length > 0 
                ? (contributor.cycleTimes.reduce((sum, time) => sum + time, 0) / contributor.cycleTimes.length).toFixed(1)
                : 'N/A';

            const firstAction = contributor.firstActionDate 
                ? new Date(contributor.firstActionDate).toISOString().split('T')[0]
                : 'N/A';

            const ticketAreas = this.categorizeTicketAreas(Array.from(contributor.jiraTickets));

            console.log(
                contributor.username.padEnd(20) +
                firstAction.padEnd(12) +
                contributor.prsCreated.toString().padEnd(4) +
                contributor.codeReviews.toString().padEnd(8) +
                contributor.prComments.toString().padEnd(9) +
                contributor.commits.toString().padEnd(8) +
                contributor.jiraTickets.size.toString().padEnd(8) +
                avgCycleTime.padEnd(15) +
                ticketAreas
            );
        }

        // Save detailed data to JSON file
        const reportData = {
            summary: {
                totalContributors,
                averagePRs: avgPRs,
                averageReviews: avgReviews,
                averageComments: avgComments,
                analysisDate: new Date().toISOString()
            },
            contributors: contributorsArray.map(c => ({
                username: c.username,
                firstActionDate: c.firstActionDate,
                lastActionDate: c.lastActionDate,
                prsCreated: c.prsCreated,
                codeReviews: c.codeReviews,
                prComments: c.prComments,
                reviewComments: c.reviewComments,
                commits: c.commits,
                jiraTickets: Array.from(c.jiraTickets),
                cycleTimes: c.cycleTimes,
                averageCycleTime: c.cycleTimes.length > 0 
                    ? c.cycleTimes.reduce((sum, time) => sum + time, 0) / c.cycleTimes.length
                    : null
            })),
            cycleTimeData: Object.fromEntries(this.cycleTimeData)
        };

        fs.writeFileSync('contributor_analysis_report.json', JSON.stringify(reportData, null, 2));
        console.log('\n💾 Detailed report saved to: contributor_analysis_report.json');
    }

    categorizeTicketAreas(tickets) {
        const areas = new Set();
        for (const ticket of tickets) {
            // NewellBrands specific patterns (ODCD tickets)
            if (ticket.startsWith('ODCD-')) {
                // Extract the number to categorize based on ranges or patterns
                const ticketNum = parseInt(ticket.replace('ODCD-', ''));
                
                // Categorize based on ticket number ranges (you can adjust these)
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

// Main execution
async function main() {
    try {
        const analyzer = new ContributorAnalyzer();
        await analyzer.analyzeRepository();
    } catch (error) {
        console.error('❌ Analysis failed:', error);
        process.exit(1);
    }
}

// Run the analysis
if (require.main === module) {
    main();
}

module.exports = ContributorAnalyzer; 
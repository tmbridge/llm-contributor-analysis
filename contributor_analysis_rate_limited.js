#!/usr/bin/env node

// Load environment variables from .env file
require('dotenv').config();

const https = require('https');
const fs = require('fs');

// Configuration
const GITHUB_TOKEN = process.env.GITHUB_PERSONAL_ACCESS_TOKEN;
const REPO_OWNER = 'NewellBrands';
const REPO_NAME = 'ecom-commercecloud';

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

class ContributorAnalyzer {
    constructor() {
        this.contributors = new Map();
        this.jiraTickets = new Map();
        this.cycleTimeData = new Map();
        this.requestCount = 0;
    }

    // Sleep function for rate limiting
    async sleep(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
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

    // Analyze all data
    async analyzeRepository() {
        // Debug: Log environment variables
        console.log('🔧 ENVIRONMENT VARIABLES DEBUG:');
        console.log('='.repeat(50));
        console.log(`GITHUB_PERSONAL_ACCESS_TOKEN: ${process.env.GITHUB_PERSONAL_ACCESS_TOKEN ? '✅ Set (' + process.env.GITHUB_PERSONAL_ACCESS_TOKEN.substring(0, 10) + '...)' : '❌ Not set'}`);
        console.log(`Rate limit delay: ${RATE_LIMIT_DELAY}ms between requests`);
        console.log(`Page size: ${PER_PAGE} items per request`);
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

        // 3. Generate report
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

    // Generate report
    generateReport() {
        const report = {
            generatedAt: new Date().toISOString(),
            repository: `${REPO_OWNER}/${REPO_NAME}`,
            analysisPeriod: 'Last 12 months',
            totalContributors: this.contributors.size,
            totalRequests: this.requestCount,
            contributors: []
        };

        for (const [username, contributor] of this.contributors) {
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
                avgCycleTime: 'N/A (Jira integration disabled)',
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
        console.log('\n💡 Note: Jira cycle time analysis is disabled. Focus on GitHub activity for now.');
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
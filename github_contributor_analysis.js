#!/usr/bin/env node

// Load environment variables from .env file
require('dotenv').config();

const https = require('https');
const fs = require('fs');
const AzureOpenAIClient = require('./azure-openai-client');

// Parse command line arguments
function parseCommandLineArgs() {
    const args = process.argv.slice(2);
    const config = {
        repoOwner: process.env.GITHUB_REPO_OWNER || 'NewellBrands',
        repoName: process.env.GITHUB_REPO_NAME || 'ecom-commercecloud',
        testMode: false,
        debugMode: false,
        showHelp: false
    };

    for (let i = 0; i < args.length; i++) {
        const arg = args[i];
        
        switch (arg) {
            case '--owner':
            case '-o':
                if (i + 1 < args.length) {
                    config.repoOwner = args[i + 1];
                    i++; // Skip next argument as it's the value
                } else {
                    console.error('Error: --owner flag requires a value');
                    process.exit(1);
                }
                break;
                
            case '--repo':
            case '-r':
                if (i + 1 < args.length) {
                    config.repoName = args[i + 1];
                    i++; // Skip next argument as it's the value
                } else {
                    console.error('Error: --repo flag requires a value');
                    process.exit(1);
                }
                break;
                
            case '--repository':
                if (i + 1 < args.length) {
                    const fullRepo = args[i + 1];
                    if (fullRepo.includes('/')) {
                        const [owner, name] = fullRepo.split('/');
                        config.repoOwner = owner;
                        config.repoName = name;
                    } else {
                        console.error('Error: --repository flag requires format "owner/repo"');
                        process.exit(1);
                    }
                    i++; // Skip next argument as it's the value
                } else {
                    console.error('Error: --repository flag requires a value');
                    process.exit(1);
                }
                break;
                
            case '--test':
            case '-t':
                config.testMode = true;
                break;
                
            case '--debug':
            case '-d':
                config.debugMode = true;
                break;
                
            case '--help':
            case '-h':
                config.showHelp = true;
                break;
                
            default:
                console.error(`Error: Unknown flag "${arg}"`);
                console.error('Use --help for usage information');
                process.exit(1);
        }
    }

    return config;
}

function showHelp() {
    console.log(`
GitHub Contributor Analysis Tool

USAGE:
    node github_contributor_analysis.js [OPTIONS]

OPTIONS:
    -o, --owner <OWNER>          Repository owner/organization name
    -r, --repo <REPO>           Repository name
    --repository <OWNER/REPO>   Repository in "owner/repo" format
    -t, --test                  Run in test mode (limited data)
    -d, --debug                 Enable debug output
    -h, --help                  Show this help message

EXAMPLES:
    # Analyze default repository (from .env file)
    node github_contributor_analysis.js

    # Analyze specific repository using separate flags
    node github_contributor_analysis.js --owner microsoft --repo vscode

    # Analyze specific repository using combined flag
    node github_contributor_analysis.js --repository microsoft/vscode

    # Run in test mode for faster analysis
    node github_contributor_analysis.js --repository facebook/react --test

    # Debug mode with custom repository
    node github_contributor_analysis.js -o google -r typescript --debug

ENVIRONMENT VARIABLES:
    GITHUB_PERSONAL_ACCESS_TOKEN    GitHub personal access token (required)
    GITHUB_REPO_OWNER              Default repository owner
    GITHUB_REPO_NAME               Default repository name
    GITHUB_API_BASE                GitHub API base URL (default: https://api.github.com)

OUTPUT:
    JSON Report: <owner>-<repo>-contributor-analysis.json
    HTML Report: reports/<owner>-<repo>-contributor-analysis.html
`);
}

// Parse command line arguments
const CLI_CONFIG = parseCommandLineArgs();

// Show help if requested
if (CLI_CONFIG.showHelp) {
    showHelp();
    process.exit(0);
}

// Configuration
const GITHUB_TOKEN = process.env.GITHUB_PERSONAL_ACCESS_TOKEN;
const REPO_OWNER = CLI_CONFIG.repoOwner;
const REPO_NAME = CLI_CONFIG.repoName;

// GitHub API base URL (standard GitHub, not enterprise)
const GITHUB_API_BASE = process.env.GITHUB_API_BASE || 'https://api.github.com';

// Test mode configuration
const TEST_MODE = CLI_CONFIG.testMode;
const TEST_COMMIT_LIMIT = 100;
const TEST_PR_LIMIT = 10;

// Debug mode configuration
const DEBUG_MODE = CLI_CONFIG.debugMode;

class GitHubContributorAnalyzer {
    constructor() {
        this.contributors = new Map();
    }

    // HTTP request helper for GitHub
    async makeGitHubRequest(url, headers = {}) {
        return new Promise((resolve, reject) => {
            const options = {
                headers: {
                    'User-Agent': 'GitHub-Contributor-Analyzer/1.0',
                    'Authorization': `Bearer ${GITHUB_TOKEN}`,
                    'Accept': 'application/vnd.github.v3+json',
                    ...headers
                }
            };

            if (DEBUG_MODE) {
                console.log(`  🔧 GitHub API Debug:`);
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
                    }
                    
                    try {
                        const jsonData = JSON.parse(data);
                        
                        // Check for GitHub API errors
                        if (jsonData.message) {
                            if (jsonData.message.includes('API rate limit')) {
                                reject(new Error(`GitHub API rate limit exceeded: ${jsonData.message}`));
                                return;
                            }
                            if (jsonData.message.includes('Not Found')) {
                                reject(new Error(`GitHub repository not found: ${REPO_OWNER}/${REPO_NAME}`));
                                return;
                            }
                            if (jsonData.message.includes('Bad credentials')) {
                                reject(new Error(`GitHub authentication failed: Invalid token. Please check your GITHUB_PERSONAL_ACCESS_TOKEN`));
                                return;
                            }
                            // Any other error message
                            reject(new Error(`GitHub API error: ${jsonData.message}`));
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

    // GitHub API requests
    async getCommits(page = 1, perPage = 100) {
        const url = `${GITHUB_API_BASE}/repos/${REPO_OWNER}/${REPO_NAME}/commits?page=${page}&per_page=${perPage}`;
        const commits = await this.makeGitHubRequest(url);
        
        // Ensure we return an array
        if (!Array.isArray(commits)) {
            console.warn('  ⚠️  Commits response is not an array:', typeof commits);
            return [];
        }
        
        return commits;
    }

    async getPullRequests(page = 1, perPage = 100, state = 'all') {
        const url = `${GITHUB_API_BASE}/repos/${REPO_OWNER}/${REPO_NAME}/pulls?page=${page}&per_page=${perPage}&state=${state}`;
        const pullRequests = await this.makeGitHubRequest(url);
        
        // Ensure we return an array
        if (!Array.isArray(pullRequests)) {
            console.warn('  ⚠️  Pull requests response is not an array:', typeof pullRequests);
            return [];
        }
        
        return pullRequests;
    }

    async getPullRequestFiles(prNumber) {
        const url = `${GITHUB_API_BASE}/repos/${REPO_OWNER}/${REPO_NAME}/pulls/${prNumber}/files`;
        const files = await this.makeGitHubRequest(url);
        
        // Ensure we return an array
        if (!Array.isArray(files)) {
            console.warn('  ⚠️  PR files response is not an array:', typeof files);
            return [];
        }
        
        return files;
    }

    async getPullRequestComments(prNumber) {
        const url = `${GITHUB_API_BASE}/repos/${REPO_OWNER}/${REPO_NAME}/issues/${prNumber}/comments`;
        const comments = await this.makeGitHubRequest(url);
        
        // Ensure we return an array
        if (!Array.isArray(comments)) {
            console.warn('  ⚠️  Comments response is not an array:', typeof comments);
            return [];
        }
        
        return comments;
    }

    async getPullRequestReviews(prNumber) {
        const url = `${GITHUB_API_BASE}/repos/${REPO_OWNER}/${REPO_NAME}/pulls/${prNumber}/reviews`;
        const reviews = await this.makeGitHubRequest(url);
        
        // Ensure we return an array
        if (!Array.isArray(reviews)) {
            console.warn('  ⚠️  Reviews response is not an array:', typeof reviews);
            return [];
        }
        
        return reviews;
    }

    async getPullRequestReviewComments(prNumber, reviewId) {
        const url = `${GITHUB_API_BASE}/repos/${REPO_OWNER}/${REPO_NAME}/pulls/${prNumber}/reviews/${reviewId}/comments`;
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
                activeDays: new Set(), // Track unique active days
                // Basic metrics
                commits: 0,
                prsCreated: 0,
                prsMerged: 0,
                codeReviews: 0,
                prComments: 0,
                reviewComments: 0,
                // Lines of code metrics
                totalLinesAdded: 0,
                totalLinesDeleted: 0,
                totalLinesChanged: 0,
                // Average per active day metrics (calculated at the end)
                avgPrsPerActiveDay: 0,
                avgCommitsPerActiveDay: 0,
                avgLocsPerActiveDay: 0,
                avgReviewsPerActiveDay: 0,
                avgCommentsPerActiveDay: 0,
                avgMergesPerActiveDay: 0,
                avgActiveDaysRatio: 0
            });
        }
        return this.contributors.get(username);
    }

    // Update contributor with date information and track active days
    updateActionDate(username, date) {
        const contributor = this.contributors.get(username);
        if (contributor) {
            const actionDate = new Date(date);
            const dayKey = actionDate.toISOString().split('T')[0]; // YYYY-MM-DD format
            
            // Track active days
            contributor.activeDays.add(dayKey);
            
            // Update first/last action dates
            if (!contributor.firstActionDate || actionDate < new Date(contributor.firstActionDate)) {
                const oldFirst = contributor.firstActionDate;
                contributor.firstActionDate = actionDate.toISOString();
                

            }
            if (!contributor.lastActionDate || actionDate > new Date(contributor.lastActionDate)) {
                contributor.lastActionDate = actionDate.toISOString();
            }
        }
    }

    // Analyze all data
    async analyzeRepository() {
        console.log('🔧 GITHUB CONTRIBUTOR ANALYSIS');
        console.log('='.repeat(50));
        console.log(`GITHUB_TOKEN: ${GITHUB_TOKEN ? '✅ Set (' + GITHUB_TOKEN.substring(0, 10) + '...)' : '❌ Not set'}`);
        console.log(`Repository: ${REPO_OWNER}/${REPO_NAME}`);
        console.log(`API Base: ${GITHUB_API_BASE}`);
        console.log('='.repeat(50));
        console.log('');

        if (TEST_MODE) {
            console.log('🧪 TEST MODE: Starting limited repository analysis...\n');
        } else {
            console.log('🔍 Starting comprehensive repository analysis...\n');
        }

        // 1. Analyze commits
        console.log('📝 Analyzing commits...');
        await this.analyzeCommits();

        // 2. Analyze pull requests (including files for LoC metrics)
        console.log('🔀 Analyzing pull requests...');
        await this.analyzePullRequests();

        // 3. Calculate per-day averages
        console.log('🧮 Calculating per-day averages...');
        this.calculateAverages();

        // 4. Generate report
        console.log('📊 Generating GitHub-focused report...');
        this.generateReport();
    }

    // Analyze commits
    async analyzeCommits() {
        let page = 1;
        let totalCommits = 0;
        const sixMonthsAgo = new Date();
        sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6);
        
        if (DEBUG_MODE) {
            console.log(`\n📅 Analysis period: Looking for commits since ${sixMonthsAgo.toISOString().split('T')[0]}`);
            console.log(`   Current date: ${new Date().toISOString().split('T')[0]}`);
        }

        while (true) {
            try {
                const commits = await this.getCommits(page, 100);
                
                if (!commits || commits.length === 0) {
                    break;
                }

                let hasRecentCommits = false;
                for (const commit of commits) {
                    const commitDate = new Date(commit.commit.author.date);
                    
                    if (commitDate < sixMonthsAgo) {
                        if (DEBUG_MODE) {
                            console.log(`  Reached commits older than 6 months at commit ${commit.sha.substring(0, 8)}`);
                        }
                        break;
                    }

                    hasRecentCommits = true;
                    totalCommits++;
                    
                    const username = commit.author?.login || commit.commit.author.name;
                    if (username) {
                        const contributor = this.initializeContributor(username);
                        contributor.commits++;
                        

                        
                        this.updateActionDate(username, commit.commit.author.date);
                    }
                }

                if (!hasRecentCommits) {
                    if (DEBUG_MODE) {
                        console.log(`  No more commits within 6-month window found on page ${page}`);
                    }
                    break;
                }

                if (TEST_MODE && totalCommits >= TEST_COMMIT_LIMIT) {
                    console.log(`  🧪 Test mode: Limited to ${TEST_COMMIT_LIMIT} commits`);
                    break;
                }
                
                // Safety check: don't fetch indefinitely 
                if (page > 50) {
                    console.log(`  ⚠️  Reached maximum pagination limit (50 pages)`);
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

    // Analyze pull requests with enhanced metrics
    async analyzePullRequests() {
        let page = 1;
        let totalPRs = 0;
        const sixMonthsAgo = new Date();
        sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6);
        
        if (DEBUG_MODE) {
            console.log(`\n📅 PR Analysis period: Looking for PRs since ${sixMonthsAgo.toISOString().split('T')[0]}`);
        }

        while (true) {
            try {
                const pullRequests = await this.getPullRequests(page, 100, 'all');
                
                if (!pullRequests || pullRequests.length === 0) {
                    break;
                }

                let hasRecentPRs = false;
                for (const pr of pullRequests) {
                    const prDate = new Date(pr.created_at);
                    
                    if (prDate < sixMonthsAgo) {
                        if (DEBUG_MODE) {
                            console.log(`  Reached PRs older than 6 months at PR #${pr.number}`);
                        }
                        break;
                    }

                    hasRecentPRs = true;
                    totalPRs++;
                    
                    const username = pr.user?.login;
                    if (username) {
                        const contributor = this.initializeContributor(username);
                        contributor.prsCreated++;
                        

                        
                        this.updateActionDate(username, pr.created_at);

                        // Track merged PRs
                        if (pr.merged_at) {
                            contributor.prsMerged++;
                            this.updateActionDate(username, pr.merged_at);
                        }
                    }

                    // Analyze PR files for lines of code metrics
                    await this.analyzePRFiles(pr.number);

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

    // Analyze PR files for lines of code metrics
    async analyzePRFiles(prNumber) {
        try {
            const files = await this.getPullRequestFiles(prNumber);
            
            for (const file of files) {
                // The file object contains additions, deletions, and changes
                const additions = file.additions || 0;
                const deletions = file.deletions || 0;
                const changes = file.changes || 0;

                // Note: We can't directly attribute file changes to specific contributors
                // from the files API, but we can analyze the PR author's contribution
                // This is a limitation - for more accurate per-contributor LoC tracking,
                // we'd need to analyze individual commits within each PR
                
                if (DEBUG_MODE) {
                    console.log(`    File: ${file.filename}, +${additions}, -${deletions}, total: ${changes}`);
                }
            }
        } catch (error) {
            console.warn(`Error fetching PR files for #${prNumber}:`, error.message);
        }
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
                    this.updateActionDate(username, comment.created_at);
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
                    this.updateActionDate(username, review.submitted_at);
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
                    this.updateActionDate(username, comment.created_at);
                }
            }
        } catch (error) {
            console.warn(`Error fetching review comments for PR #${prNumber}, review ${reviewId}:`, error.message);
        }
    }

    // Calculate average metrics per day since first action
    calculateAverages() {
        for (const [username, contributor] of this.contributors) {
            if (contributor.firstActionDate) {
                const firstActionDate = new Date(contributor.firstActionDate);
                const now = new Date();
                const daysSinceFirstAction = Math.ceil((now - firstActionDate) / (1000 * 60 * 60 * 24));
                const activeDaysCount = contributor.activeDays.size;
                
                if (daysSinceFirstAction > 0) {
                    // Calculate per-day averages based on days since first action
                    contributor.avgPrsPerActiveDay = (contributor.prsCreated / daysSinceFirstAction).toFixed(2);
                    contributor.avgCommitsPerActiveDay = (contributor.commits / daysSinceFirstAction).toFixed(2);
                    contributor.avgLocsPerActiveDay = (contributor.totalLinesChanged / daysSinceFirstAction).toFixed(2);
                    contributor.avgReviewsPerActiveDay = (contributor.codeReviews / daysSinceFirstAction).toFixed(2);
                    contributor.avgCommentsPerActiveDay = ((contributor.prComments + contributor.reviewComments) / daysSinceFirstAction).toFixed(2);
                    contributor.avgMergesPerActiveDay = (contributor.prsMerged / daysSinceFirstAction).toFixed(2);
                    
                    // Calculate average active days ratio (active days / days since first action)
                    contributor.avgActiveDaysRatio = (activeDaysCount / daysSinceFirstAction).toFixed(3);
                }
            }
        }
    }

    // Generate comprehensive GitHub-focused report
    generateReport() {
        const report = {
            generatedAt: new Date().toISOString(),
            repository: `${REPO_OWNER}/${REPO_NAME}`,
            analysisPeriod: 'Last 6 months',
            totalContributors: this.contributors.size,
            contributors: []
        };

        for (const [username, contributor] of this.contributors) {
            report.contributors.push({
                username: contributor.username,
                firstActionDate: contributor.firstActionDate,
                lastActionDate: contributor.lastActionDate,
                activeDays: contributor.activeDays.size,
                // Basic metrics
                commits: contributor.commits,
                prsCreated: contributor.prsCreated,
                prsMerged: contributor.prsMerged,
                codeReviews: contributor.codeReviews,
                prComments: contributor.prComments,
                reviewComments: contributor.reviewComments,
                // Lines of code metrics (placeholder - need commit-level analysis for accuracy)
                totalLinesAdded: contributor.totalLinesAdded,
                totalLinesDeleted: contributor.totalLinesDeleted,
                totalLinesChanged: contributor.totalLinesChanged,
                // Average per active day metrics
                avgPrsPerActiveDay: parseFloat(contributor.avgPrsPerActiveDay),
                avgCommitsPerActiveDay: parseFloat(contributor.avgCommitsPerActiveDay),
                avgLocsPerActiveDay: parseFloat(contributor.avgLocsPerActiveDay),
                avgReviewsPerActiveDay: parseFloat(contributor.avgReviewsPerActiveDay),
                avgCommentsPerActiveDay: parseFloat(contributor.avgCommentsPerActiveDay),
                avgMergesPerActiveDay: parseFloat(contributor.avgMergesPerActiveDay),
                avgActiveDaysRatio: parseFloat(contributor.avgActiveDaysRatio)
            });
        }

        // Sort by total activity
        report.contributors.sort((a, b) => {
            const aTotal = a.commits + a.prsCreated + a.codeReviews + a.prComments + a.reviewComments;
            const bTotal = b.commits + b.prsCreated + b.codeReviews + b.prComments + b.reviewComments;
            return bTotal - aTotal;
        });

        // Save report with repository-based filename
        const reportPath = `${REPO_OWNER}-${REPO_NAME}-contributor-analysis.json`;
        fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));

        // Display enhanced table
        console.log('\n📊 ENHANCED GITHUB CONTRIBUTOR ANALYSIS REPORT');
        console.log('='.repeat(190));
        console.log('Username'.padEnd(18) + 'Active'.padEnd(7) + 'PRs'.padEnd(5) + 'Merged'.padEnd(7) + 'Reviews'.padEnd(8) + 'Comments'.padEnd(9) + 'Commits'.padEnd(8) + 'Avg PR/day'.padEnd(10) + 'Avg Rev/day'.padEnd(11) + 'Avg Com/day'.padEnd(11) + 'Avg Merge/day'.padEnd(13) + 'Avg Commit/day'.padEnd(14) + 'Active %'.padEnd(9) + 'First Action');
        console.log('='.repeat(190));

        for (const contributor of report.contributors) {
            const firstAction = contributor.firstActionDate ? contributor.firstActionDate.split('T')[0] : 'N/A';
            console.log(
                contributor.username.padEnd(18) +
                contributor.activeDays.toString().padEnd(7) +
                contributor.prsCreated.toString().padEnd(5) +
                contributor.prsMerged.toString().padEnd(7) +
                contributor.codeReviews.toString().padEnd(8) +
                (contributor.prComments + contributor.reviewComments).toString().padEnd(9) +
                contributor.commits.toString().padEnd(8) +
                contributor.avgPrsPerActiveDay.toString().padEnd(10) +
                contributor.avgReviewsPerActiveDay.toString().padEnd(11) +
                contributor.avgCommentsPerActiveDay.toString().padEnd(11) +
                contributor.avgMergesPerActiveDay.toString().padEnd(13) +
                contributor.avgCommitsPerActiveDay.toString().padEnd(14) +
                (contributor.avgActiveDaysRatio ? (parseFloat(contributor.avgActiveDaysRatio) * 100).toFixed(1) + '%' : 'N/A').padEnd(9) +
                firstAction
            );
        }

        console.log('='.repeat(190));
        console.log(`\n📄 Full report saved to: ${reportPath}`);
        
        // Generate HTML report
        this.generateHtmlReport(report).catch(error => {
            console.error('❌ HTML report generation failed:', error.message);
        });
        
        console.log('\n✨ Enhanced GitHub-focused contributor analysis complete!');
        console.log('📈 New metrics include: merges, active days, and per-day averages for better productivity insights.');
    }

    // Generate interactive HTML report
    async generateHtmlReport(report) {
        // Ensure reports directory exists
        if (!fs.existsSync('reports')) {
            fs.mkdirSync('reports');
        }
        
        // Generate LLM insights
        console.log('🤖 Generating AI-powered engineering insights...');
        const llmInsights = await this.generateEngineeringInsights(report);
        
        const htmlContent = this.createHtmlTemplate(report, llmInsights);
        const htmlPath = `reports/${REPO_OWNER}-${REPO_NAME}-contributor-analysis.html`;
        
        fs.writeFileSync(htmlPath, htmlContent);
        console.log(`🌐 Interactive HTML report saved to: ${htmlPath}`);
    }

    // Generate LLM-powered engineering insights
    async generateEngineeringInsights(report) {
        try {
            const llmClient = new AzureOpenAIClient();
            
            // Prepare analysis data for the LLM
            const analysisData = {
                contributors: new Map(Object.entries(report.contributors || {})),
                totalCommits: report.summary?.totalCommits || 0,
                totalPullRequests: report.summary?.totalPRs || 0,
                repository: report.repository,
                analysisPeriod: report.analysisPeriod
            };
            
            return await llmClient.generateEngineeringInsights(analysisData);
            
        } catch (error) {
            console.error('⚠️  LLM insights generation failed:', error.message);
            console.log('📝 Using fallback insights...');
            
            // Return fallback insights
            const llmClient = new AzureOpenAIClient();
            return llmClient.getFallbackInsights();
        }
    }

    // Generate the insights section HTML based on LLM or fallback data
    generateInsightsSection(llmInsights) {
        if (!llmInsights || !llmInsights.categories) {
            return this.generateFallbackInsightsSection();
        }

        const insightCards = llmInsights.categories.map((category, index) => {
            const cardClass = this.getInsightCardClass(index);
            return `
                <div class="insight-card ${cardClass}">
                    <div class="insight-icon">${category.icon}</div>
                    <h3>${category.title}</h3>
                    <div class="insight-content">
                        ${category.content}
                    </div>
                </div>`;
        }).join('');

        const timestamp = llmInsights.fallback 
            ? 'Generated using fallback analysis' 
            : 'Generated using AI-powered analysis';

        return `
        <div class="insights-section">
            <div class="insights-header">
                <h2>📊 Engineering Manager Analysis</h2>
                <p class="subtitle">Strategic insights and actionable recommendations for team optimization</p>
                <p class="generation-info">${timestamp} • ${new Date(llmInsights.generated).toLocaleString()}</p>
            </div>
            
            <div class="insights-grid">
                ${insightCards}
            </div>
        </div>`;
    }

    // Generate fallback insights section when LLM is unavailable
    generateFallbackInsightsSection() {
        return `
        <div class="insights-section">
            <div class="insights-header">
                <h2>📊 Engineering Manager Analysis</h2>
                <p class="subtitle">Strategic insights and actionable recommendations for team optimization</p>
                <p class="generation-info">Standard analysis (LLM unavailable)</p>
            </div>
            
            <div class="insights-grid">
                <div class="insight-card critical">
                    <div class="insight-icon">⚠️</div>
                    <h3>Team Performance Assessment</h3>
                    <div class="insight-content">
                        Review team metrics to identify performance patterns and potential bottlenecks. Focus on sustainable development practices.
                    </div>
                </div>
                
                <div class="insight-card warning">
                    <div class="insight-icon">🔍</div>
                    <h3>Code Review Quality</h3>
                    <div class="insight-content">
                        Ensure consistent code review practices and reasonable turnaround times for better collaboration.
                    </div>
                </div>
                
                <div class="insight-card positive">
                    <div class="insight-icon">🤝</div>
                    <h3>Knowledge Sharing</h3>
                    <div class="insight-content">
                        Foster cross-team collaboration and knowledge transfer to reduce bus factor risks.
                    </div>
                </div>
            </div>
        </div>`;
    }

    // Get CSS class for insight card based on index
    getInsightCardClass(index) {
        const classes = ['critical', 'warning', 'positive', 'neutral', 'info', 'summary'];
        return classes[index % classes.length];
    }

    // Create the complete HTML template with embedded data
    createHtmlTemplate(report, llmInsights = null) {
        return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>GitHub Contributor Analysis - ${report.repository}</title>
    <style>
        * {
            margin: 0;
            padding: 0;
            box-sizing: border-box;
        }

        body {
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Oxygen, Ubuntu, Cantarell, sans-serif;
            line-height: 1.6;
            color: #333;
            background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
            min-height: 100vh;
        }

        .container {
            max-width: 1400px;
            margin: 0 auto;
            padding: 20px;
        }

        .header {
            text-align: center;
            color: white;
            margin-bottom: 30px;
        }

        .header h1 {
            font-size: 2.5rem;
            margin-bottom: 10px;
            text-shadow: 2px 2px 4px rgba(0,0,0,0.3);
        }

        .header p {
            font-size: 1.2rem;
            opacity: 0.9;
        }

        .insights-section {
            background: white;
            border-radius: 12px;
            padding: 30px;
            margin-bottom: 30px;
            box-shadow: 0 8px 32px rgba(0,0,0,0.1);
        }

        .insights-header {
            text-align: center;
            margin-bottom: 30px;
        }

        .insights-header h2 {
            color: #2c3e50;
            font-size: 2rem;
            margin-bottom: 10px;
        }

        .insights-header .subtitle {
            color: #7f8c8d;
            font-size: 1.1rem;
        }

        .insights-header .generation-info {
            color: #95a5a6;
            font-size: 0.9rem;
            margin-top: 5px;
            font-style: italic;
        }

        .insights-grid {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(350px, 1fr));
            gap: 20px;
            margin-bottom: 30px;
        }

        .insight-card {
            background: #f8f9fa;
            border-radius: 8px;
            padding: 20px;
            border-left: 4px solid #3498db;
            position: relative;
        }

        .insight-card.critical { border-left-color: #e74c3c; }
        .insight-card.warning { border-left-color: #f39c12; }
        .insight-card.positive { border-left-color: #27ae60; }
        .insight-card.neutral { border-left-color: #9b59b6; }

        .insight-icon {
            font-size: 1.5rem;
            margin-bottom: 10px;
        }

        .insight-card h3 {
            color: #2c3e50;
            margin-bottom: 10px;
            font-size: 1.2rem;
        }

        .insight-content {
            color: #555;
            margin-bottom: 15px;
            line-height: 1.5;
        }

        .action-item {
            background: #ecf0f1;
            padding: 10px;
            border-radius: 6px;
            font-size: 0.9rem;
            color: #2c3e50;
            font-weight: 500;
        }

        .executive-summary {
            margin-top: 30px;
        }

        .executive-summary h3 {
            color: #2c3e50;
            margin-bottom: 20px;
            font-size: 1.5rem;
            text-align: center;
        }

        .summary-section {
            margin-bottom: 20px;
            background: #f8f9fa;
            padding: 20px;
            border-radius: 8px;
        }

        .summary-section h4 {
            color: #34495e;
            margin-bottom: 15px;
            font-size: 1.2rem;
        }

        .summary-section ul {
            list-style: none;
        }

        .summary-section li {
            margin-bottom: 8px;
            padding-left: 20px;
            position: relative;
        }

        .summary-section li:before {
            content: "▶";
            position: absolute;
            left: 0;
            color: #3498db;
        }

        .controls {
            background: white;
            border-radius: 12px;
            padding: 25px;
            margin-bottom: 20px;
            box-shadow: 0 4px 20px rgba(0,0,0,0.08);
        }

        .controls h3 {
            color: #2c3e50;
            margin-bottom: 20px;
            font-size: 1.3rem;
        }

        .filter-grid {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
            gap: 15px;
            margin-bottom: 15px;
        }

        .filter-group {
            display: flex;
            flex-direction: column;
        }

        .filter-group label {
            margin-bottom: 5px;
            font-weight: 500;
            color: #555;
        }

        .filter-group input, .filter-group select {
            padding: 8px 12px;
            border: 2px solid #e0e6ed;
            border-radius: 6px;
            font-size: 14px;
            transition: border-color 0.3s ease;
        }

        .filter-group input:focus, .filter-group select:focus {
            outline: none;
            border-color: #667eea;
        }

        .clear-btn {
            background: #e74c3c;
            color: white;
            border: none;
            padding: 10px 20px;
            border-radius: 6px;
            cursor: pointer;
            font-size: 14px;
            transition: background-color 0.3s ease;
        }

        .clear-btn:hover {
            background: #c0392b;
        }

        .table-container {
            background: white;
            border-radius: 12px;
            overflow: hidden;
            box-shadow: 0 4px 20px rgba(0,0,0,0.08);
            margin-bottom: 20px;
        }

        table {
            width: 100%;
            border-collapse: collapse;
        }

        th {
            background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
            color: white;
            padding: 15px 10px;
            text-align: left;
            font-weight: 600;
            cursor: pointer;
            transition: background-color 0.3s ease;
            position: sticky;
            top: 0;
            z-index: 10;
        }

        th:hover {
            background: linear-gradient(135deg, #5a6fd8 0%, #6a4190 100%);
        }

        th.sortable:after {
            content: " ↕";
            opacity: 0.5;
            font-size: 12px;
        }

        th.sort-asc:after {
            content: " ↑";
            opacity: 1;
            color: #f1c40f;
        }

        th.sort-desc:after {
            content: " ↓";
            opacity: 1;
            color: #f1c40f;
        }

        td {
            padding: 12px 10px;
            border-bottom: 1px solid #eee;
            transition: background-color 0.2s ease;
        }

        tr:hover {
            background-color: #f8f9fa;
        }

        tr.bot {
            background-color: #fff3cd;
        }

        tr.bot:hover {
            background-color: #ffeaa7;
        }

        .no-results {
            text-align: center;
            padding: 40px;
            color: #666;
            font-style: italic;
        }

        .stats {
            background: white;
            border-radius: 12px;
            padding: 20px;
            box-shadow: 0 4px 20px rgba(0,0,0,0.08);
        }

        .stats-grid {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
            gap: 20px;
        }

        .stat-item {
            text-align: center;
            padding: 20px;
            background: #f8f9fa;
            border-radius: 8px;
        }

        .stat-value {
            font-size: 2rem;
            font-weight: bold;
            color: #667eea;
            margin-bottom: 5px;
        }

        .stat-label {
            color: #666;
            font-size: 0.9rem;
        }

        @media (max-width: 768px) {
            .container {
                padding: 10px;
            }
            
            .header h1 {
                font-size: 2rem;
            }
            
            .filter-grid {
                grid-template-columns: 1fr;
            }
            
            .insights-grid {
                grid-template-columns: 1fr;
            }
            
            table {
                font-size: 12px;
            }
            
            th, td {
                padding: 8px 6px;
            }
        }
    </style>
</head>
<body>
    <div class="container">
        <div class="header">
            <h1>🚀 GitHub Contributor Analysis</h1>
            <p>Repository: ${report.repository} | Period: ${report.analysisPeriod} | Generated: ${new Date(report.generatedAt).toLocaleDateString()}</p>
        </div>

${this.generateInsightsSection(llmInsights)}

        <div class="controls">
            <h3>🔍 Filter & Search</h3>
            <div class="filter-grid">
                <div class="filter-group">
                    <label for="search">Search Username:</label>
                    <input type="text" id="search" placeholder="Type to search...">
                </div>
                <div class="filter-group">
                    <label for="minCommits">Min Commits:</label>
                    <input type="number" id="minCommits" min="0" placeholder="0">
                </div>
                <div class="filter-group">
                    <label for="minPRs">Min PRs:</label>
                    <input type="number" id="minPRs" min="0" placeholder="0">
                </div>
                <div class="filter-group">
                    <label for="minActivity">Min Activity %:</label>
                    <input type="number" id="minActivity" min="0" max="100" placeholder="0">
                </div>
                <div class="filter-group">
                    <label for="userType">User Type:</label>
                    <select id="userType">
                        <option value="all">All Users</option>
                        <option value="human">Human Only</option>
                        <option value="bot">Bots Only</option>
                    </select>
                </div>
                <div class="filter-group">
                    <button class="clear-btn" onclick="clearFilters()">Clear Filters</button>
                </div>
            </div>
        </div>

        <div class="table-container">
            <table id="contributorTable">
                <thead>
                    <tr>
                        <th class="sortable" onclick="sortTable('username')">Username</th>
                        <th class="sortable" onclick="sortTable('activeDays')">Active Days</th>
                        <th class="sortable" onclick="sortTable('commits')">Commits</th>
                        <th class="sortable" onclick="sortTable('prsCreated')">PRs</th>
                        <th class="sortable" onclick="sortTable('prsMerged')">Merged</th>
                        <th class="sortable" onclick="sortTable('codeReviews')">Reviews</th>
                        <th class="sortable" onclick="sortTable('totalComments')">Comments</th>
                        <th class="sortable" onclick="sortTable('avgPrsPerActiveDay')">Avg PR/day</th>
                        <th class="sortable" onclick="sortTable('avgCommitsPerActiveDay')">Avg Commits/day</th>
                        <th class="sortable" onclick="sortTable('avgReviewsPerActiveDay')">Avg Reviews/day</th>
                        <th class="sortable" onclick="sortTable('avgMergesPerActiveDay')">Avg Merges/day</th>
                        <th class="sortable" onclick="sortTable('avgActiveDaysRatio')">Activity %</th>
                        <th class="sortable" onclick="sortTable('firstActionDate')">First Action</th>
                    </tr>
                </thead>
                <tbody id="tableBody">
                </tbody>
            </table>
            <div id="noResults" class="no-results" style="display: none;">
                No contributors match your current filters.
            </div>
        </div>

        <div class="stats">
            <div class="stats-grid">
                <div class="stat-item">
                    <div class="stat-value" id="totalContributors">${report.totalContributors}</div>
                    <div class="stat-label">Total Contributors</div>
                </div>
                <div class="stat-item">
                    <div class="stat-value" id="visibleContributors">${report.totalContributors}</div>
                    <div class="stat-label">Visible Contributors</div>
                </div>
                <div class="stat-item">
                    <div class="stat-value" id="totalCommits">0</div>
                    <div class="stat-label">Total Commits</div>
                </div>
                <div class="stat-item">
                    <div class="stat-value" id="totalPRs">0</div>
                    <div class="stat-label">Total PRs</div>
                </div>
                <div class="stat-item">
                    <div class="stat-value" id="avgActivityRate">0%</div>
                    <div class="stat-label">Avg Activity Rate</div>
                </div>
            </div>
        </div>
    </div>

    <script>
        // Data from JSON report - embedded for offline functionality
        const reportData = ${JSON.stringify(report, null, 2)};

        let filteredData = [...reportData.contributors];
        let currentSort = { field: null, direction: null };

        // Add calculated total comments
        filteredData.forEach(contributor => {
            contributor.totalComments = contributor.prComments + contributor.reviewComments;
        });

        function formatDate(dateString) {
            if (!dateString) return 'N/A';
            return new Date(dateString).toLocaleDateString();
        }

        function formatGeneratedDate(dateString) {
            return new Date(dateString).toLocaleString();
        }

        function renderTable() {
            const tbody = document.getElementById('tableBody');
            const noResults = document.getElementById('noResults');
            
            if (filteredData.length === 0) {
                tbody.innerHTML = '';
                noResults.style.display = 'block';
                return;
            }
            
            noResults.style.display = 'none';
            
            tbody.innerHTML = filteredData.map(contributor => {
                const isBot = contributor.username.includes('[bot]') || contributor.username.includes('bot');
                const activityPercentage = contributor.avgActiveDaysRatio ? 
                    (parseFloat(contributor.avgActiveDaysRatio) * 100).toFixed(1) + '%' : 'N/A';
                
                return \`
                    <tr class="\${isBot ? 'bot' : ''}">
                        <td>\${contributor.username}</td>
                        <td>\${contributor.activeDays}</td>
                        <td>\${contributor.commits}</td>
                        <td>\${contributor.prsCreated}</td>
                        <td>\${contributor.prsMerged}</td>
                        <td>\${contributor.codeReviews}</td>
                        <td>\${contributor.totalComments}</td>
                        <td>\${contributor.avgPrsPerActiveDay}</td>
                        <td>\${contributor.avgCommitsPerActiveDay}</td>
                        <td>\${contributor.avgReviewsPerActiveDay}</td>
                        <td>\${contributor.avgMergesPerActiveDay}</td>
                        <td>\${activityPercentage}</td>
                        <td>\${formatDate(contributor.firstActionDate)}</td>
                    </tr>
                \`;
            }).join('');
        }

        function updateStats() {
            const visibleCount = filteredData.length;
            const totalCommits = filteredData.reduce((sum, c) => sum + c.commits, 0);
            const totalPRs = filteredData.reduce((sum, c) => sum + c.prsCreated, 0);
            const avgActivityRate = filteredData.length > 0 ? 
                (filteredData.reduce((sum, c) => sum + (parseFloat(c.avgActiveDaysRatio) || 0), 0) / filteredData.length * 100).toFixed(1) : 0;

            document.getElementById('visibleContributors').textContent = visibleCount;
            document.getElementById('totalCommits').textContent = totalCommits;
            document.getElementById('totalPRs').textContent = totalPRs;
            document.getElementById('avgActivityRate').textContent = avgActivityRate + '%';
        }

        function sortTable(field) {
            const direction = currentSort.field === field && currentSort.direction === 'asc' ? 'desc' : 'asc';
            currentSort = { field, direction };
            
            // Update header indicators
            document.querySelectorAll('th').forEach(th => {
                th.classList.remove('sort-asc', 'sort-desc');
            });
            document.querySelector(\`th[onclick="sortTable('\${field}')"]\`).classList.add(\`sort-\${direction}\`);
            
            filteredData.sort((a, b) => {
                let aVal = a[field];
                let bVal = b[field];
                
                // Handle special cases
                if (field === 'totalComments') {
                    aVal = a.prComments + a.reviewComments;
                    bVal = b.prComments + b.reviewComments;
                }
                
                // Convert to appropriate types for comparison
                if (typeof aVal === 'string' && !isNaN(Date.parse(aVal))) {
                    aVal = new Date(aVal);
                    bVal = new Date(bVal);
                } else if (typeof aVal === 'string') {
                    aVal = aVal.toLowerCase();
                    bVal = bVal.toLowerCase();
                }
                
                if (direction === 'asc') {
                    return aVal < bVal ? -1 : aVal > bVal ? 1 : 0;
                } else {
                    return aVal > bVal ? -1 : aVal < bVal ? 1 : 0;
                }
            });
            
            renderTable();
        }

        function applyFilters() {
            const search = document.getElementById('search').value.toLowerCase();
            const minCommits = parseInt(document.getElementById('minCommits').value) || 0;
            const minPRs = parseInt(document.getElementById('minPRs').value) || 0;
            const minActivity = parseFloat(document.getElementById('minActivity').value) || 0;
            const userType = document.getElementById('userType').value;
            
            filteredData = reportData.contributors.filter(contributor => {
                const matchesSearch = contributor.username.toLowerCase().includes(search);
                const matchesCommits = contributor.commits >= minCommits;
                const matchesPRs = contributor.prsCreated >= minPRs;
                const activityPercent = (parseFloat(contributor.avgActiveDaysRatio) || 0) * 100;
                const matchesActivity = activityPercent >= minActivity;
                
                let matchesUserType = true;
                if (userType === 'human') {
                    matchesUserType = !contributor.username.includes('[bot]') && !contributor.username.includes('bot');
                } else if (userType === 'bot') {
                    matchesUserType = contributor.username.includes('[bot]') || contributor.username.includes('bot');
                }
                
                return matchesSearch && matchesCommits && matchesPRs && matchesActivity && matchesUserType;
            });
            
            // Add calculated total comments
            filteredData.forEach(contributor => {
                contributor.totalComments = contributor.prComments + contributor.reviewComments;
            });
            
            renderTable();
            updateStats();
        }

        function clearFilters() {
            document.getElementById('search').value = '';
            document.getElementById('minCommits').value = '';
            document.getElementById('minPRs').value = '';
            document.getElementById('minActivity').value = '';
            document.getElementById('userType').value = 'all';
            
            filteredData = [...reportData.contributors];
            filteredData.forEach(contributor => {
                contributor.totalComments = contributor.prComments + contributor.reviewComments;
            });
            
            renderTable();
            updateStats();
        }

        // Event listeners
        document.addEventListener('DOMContentLoaded', function() {
            renderTable();
            updateStats();
        });

        document.getElementById('search').addEventListener('input', applyFilters);
        document.getElementById('minCommits').addEventListener('input', applyFilters);
        document.getElementById('minPRs').addEventListener('input', applyFilters);
        document.getElementById('minActivity').addEventListener('input', applyFilters);
        document.getElementById('userType').addEventListener('change', applyFilters);
    </script>
</body>
</html>`;
    }
}

async function main() {
    try {
        const analyzer = new GitHubContributorAnalyzer();
        await analyzer.analyzeRepository();
    } catch (error) {
        console.error('Analysis failed:', error.message);
        process.exit(1);
    }
}

if (require.main === module) {
    main();
}
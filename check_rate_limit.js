#!/usr/bin/env node

// Load environment variables from .env file
require('dotenv').config();

const https = require('https');

const GITHUB_TOKEN = process.env.GITHUB_PERSONAL_ACCESS_TOKEN;

console.log('🔍 Checking GitHub API Rate Limit...');
console.log(`Token: ${GITHUB_TOKEN ? '✅ Set (' + GITHUB_TOKEN.substring(0, 10) + '...)' : '❌ Not set'}`);

if (!GITHUB_TOKEN) {
    console.error('❌ GitHub token not configured');
    process.exit(1);
}

async function checkRateLimit() {
    const url = 'https://api.github.com/rate_limit';
    
    return new Promise((resolve, reject) => {
        const options = {
            headers: {
                'Authorization': `Bearer ${GITHUB_TOKEN}`,
                'Accept': 'application/vnd.github.v3+json',
                'User-Agent': 'Rate-Limit-Checker/1.0'
            }
        };

        https.get(url, options, (res) => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => {
                try {
                    const rateLimit = JSON.parse(data);
                    
                    console.log('\n📊 RATE LIMIT STATUS:');
                    console.log('='.repeat(50));
                    
                    // Core API rate limit
                    const core = rateLimit.resources.core;
                    console.log(`Core API:`);
                    console.log(`  Limit: ${core.limit}`);
                    console.log(`  Remaining: ${core.remaining}`);
                    console.log(`  Reset: ${new Date(core.reset * 1000).toLocaleString()}`);
                    console.log(`  Used: ${core.limit - core.remaining}/${core.limit}`);
                    
                    // Search API rate limit
                    const search = rateLimit.resources.search;
                    console.log(`\nSearch API:`);
                    console.log(`  Limit: ${search.limit}`);
                    console.log(`  Remaining: ${search.remaining}`);
                    console.log(`  Reset: ${new Date(search.reset * 1000).toLocaleString()}`);
                    console.log(`  Used: ${search.limit - search.remaining}/${search.limit}`);
                    
                    // GraphQL API rate limit
                    const graphql = rateLimit.resources.graphql;
                    console.log(`\nGraphQL API:`);
                    console.log(`  Limit: ${graphql.limit}`);
                    console.log(`  Remaining: ${graphql.remaining}`);
                    console.log(`  Reset: ${new Date(graphql.reset * 1000).toLocaleString()}`);
                    console.log(`  Used: ${graphql.limit - graphql.remaining}/${graphql.limit}`);
                    
                    console.log('='.repeat(50));
                    
                    if (core.remaining === 0) {
                        console.log('❌ Rate limit exceeded! Wait for reset or use a different token.');
                        const resetTime = new Date(core.reset * 1000);
                        const now = new Date();
                        const timeUntilReset = Math.ceil((resetTime - now) / (1000 * 60));
                        console.log(`⏰ Reset in approximately ${timeUntilReset} minutes`);
                    } else {
                        console.log('✅ Rate limit OK - you can run the analysis!');
                    }
                    
                    resolve(rateLimit);
                } catch (e) {
                    reject(new Error(`Invalid response: ${data}`));
                }
            });
        }).on('error', reject);
    });
}

// Run the check
checkRateLimit()
    .then(() => {
        console.log('\n✅ Rate limit check completed');
    })
    .catch((error) => {
        console.error('\n❌ Rate limit check failed:', error.message);
        process.exit(1);
    }); 
#!/usr/bin/env node

// Load environment variables from .env file
require('dotenv').config();

const https = require('https');

// Jira Configuration (using standard REST API)
const JIRA_URL = process.env.JIRA_URL || 'https://newellbrands.atlassian.net';
const JIRA_USERNAME = process.env.JIRA_USERNAME;
const JIRA_API_TOKEN = process.env.JIRA_API_TOKEN;

console.log('🔍 Testing Jira REST API v3...');
console.log(`JIRA_URL: ${JIRA_URL}`);
console.log(`JIRA_USERNAME: ${JIRA_USERNAME ? '✅ Set (' + JIRA_USERNAME + ')' : '❌ Not set'}`);
console.log(`JIRA_API_TOKEN: ${JIRA_API_TOKEN ? '✅ Set (' + JIRA_API_TOKEN.substring(0, 10) + '...)' : '❌ Not set'}`);

if (!JIRA_USERNAME || !JIRA_API_TOKEN) {
    console.error('❌ Jira credentials not configured');
    console.log('\n📝 Please set these environment variables in your .env file:');
    console.log('   JIRA_USERNAME=your_email@newellbrands.com');
    console.log('   JIRA_API_TOKEN=your_jira_api_token_here');
    process.exit(1);
}

async function testJiraAPI() {
    // Test 1: Get user info
    console.log('\n🔍 Test 1: Getting user info...');
    try {
        const userUrl = `${JIRA_URL}/rest/api/3/myself`;
        const auth = Buffer.from(`${JIRA_USERNAME}:${JIRA_API_TOKEN}`).toString('base64');
        
        console.log(`  🔧 Debug: Using Basic Auth with username: ${JIRA_USERNAME}`);
        console.log(`  🔧 Debug: Auth header: Basic ${auth.substring(0, 20)}...`);
        
        const userData = await makeRequest(userUrl, {
            'Authorization': `Basic ${auth}`,
            'Accept': 'application/json'
        });
        
        console.log(`✅ User authenticated: ${userData.displayName} (${userData.emailAddress})`);
    } catch (error) {
        console.error(`❌ User authentication failed: ${error.message}`);
        return;
    }

    // Test 2: Search for ODCD tickets
    console.log('\n🔍 Test 2: Searching for ODCD tickets...');
    try {
        const searchUrl = `${JIRA_URL}/rest/api/3/search`;
        const auth = Buffer.from(`${JIRA_USERNAME}:${JIRA_API_TOKEN}`).toString('base64');
        
        const postData = JSON.stringify({
            jql: 'project = ODCD ORDER BY created DESC',
            maxResults: 5,
            fields: ['summary', 'key', 'status']
        });
        
        const searchData = await makeRequest(searchUrl, {
            'Authorization': `Basic ${auth}`,
            'Accept': 'application/json',
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(postData)
        }, 'POST', postData);
        
        if (searchData.issues && searchData.issues.length > 0) {
            console.log(`✅ Found ${searchData.issues.length} ODCD tickets:`);
            searchData.issues.forEach(issue => {
                console.log(`  ${issue.key}: ${issue.fields.summary}`);
            });
        } else {
            console.log('❌ No ODCD tickets found');
        }
    } catch (error) {
        console.error(`❌ ODCD search failed: ${error.message}`);
    }

    // Test 3: Get specific ticket with changelog
    console.log('\n🔍 Test 3: Getting ticket ODCD-33856 with changelog...');
    try {
        const ticketUrl = `${JIRA_URL}/rest/api/3/issue/ODCD-33856?expand=changelog`;
        const auth = Buffer.from(`${JIRA_USERNAME}:${JIRA_API_TOKEN}`).toString('base64');
        
        const ticketData = await makeRequest(ticketUrl, {
            'Authorization': `Basic ${auth}`,
            'Accept': 'application/json'
        });
        
        console.log(`✅ Ticket found: ${ticketData.key} - ${ticketData.fields.summary}`);
        console.log(`   Status: ${ticketData.fields.status.name}`);
        console.log(`   Changelog entries: ${ticketData.changelog?.histories?.length || 0}`);
        
        if (ticketData.changelog?.histories?.length > 0) {
            console.log('   Recent status changes:');
            ticketData.changelog.histories.slice(0, 3).forEach(history => {
                history.items.forEach(item => {
                    if (item.field === 'status') {
                        console.log(`     ${item.fromString || 'null'} → ${item.toString || 'null'} (${history.created.split('T')[0]})`);
                    }
                });
            });
        }
    } catch (error) {
        console.error(`❌ Ticket fetch failed: ${error.message}`);
    }
}

function makeRequest(url, headers, method = 'GET', postData = null) {
    return new Promise((resolve, reject) => {
        const options = {
            method: method,
            headers: headers
        };

        console.log(`  🔧 Making ${method} request to: ${url}`);
        console.log(`  🔧 Headers: ${JSON.stringify(headers, null, 2)}`);

        const req = https.request(url, options, (res) => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => {
                try {
                    const jsonData = JSON.parse(data);
                    resolve(jsonData);
                } catch (e) {
                    reject(new Error(`Invalid JSON response: ${data}`));
                }
            });
        });

        req.on('error', (error) => {
            reject(error);
        });

        if (postData) {
            req.write(postData);
        }
        req.end();
    });
}

// Run the test
testJiraAPI()
    .then(() => {
        console.log('\n✅ Jira REST API test completed');
    })
    .catch((error) => {
        console.error('\n❌ Test failed:', error.message);
        process.exit(1);
    }); 
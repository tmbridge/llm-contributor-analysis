#!/usr/bin/env node

// Load environment variables from .env file
require('dotenv').config();

const https = require('https');

// Jira Configuration
const JIRA_URL = process.env.JIRA_URL || 'https://newellbrands.atlassian.net';
const JIRA_USERNAME = process.env.JIRA_USERNAME;
const JIRA_API_TOKEN = process.env.JIRA_API_TOKEN;

console.log('🔍 Testing Jira Authentication Methods...');
console.log(`JIRA_URL: ${JIRA_URL}`);
console.log(`JIRA_USERNAME: ${JIRA_USERNAME}`);
console.log(`JIRA_API_TOKEN: ${JIRA_API_TOKEN ? '✅ Set (' + JIRA_API_TOKEN.substring(0, 10) + '...)' : '❌ Not set'}`);

if (!JIRA_USERNAME || !JIRA_API_TOKEN) {
    console.error('❌ Jira credentials not configured');
    process.exit(1);
}

async function testAuth() {
    const testUrl = `${JIRA_URL}/rest/api/3/myself`;
    
    // Method 1: Basic Auth with email:token
    console.log('\n🔍 Method 1: Basic Auth (email:token)');
    try {
        const auth1 = Buffer.from(`${JIRA_USERNAME}:${JIRA_API_TOKEN}`).toString('base64');
        const result1 = await makeRequest(testUrl, {
            'Authorization': `Basic ${auth1}`,
            'Accept': 'application/json'
        });
        console.log('✅ Method 1 SUCCESS:', result1.displayName);
        return;
    } catch (error) {
        console.log('❌ Method 1 failed:', error.message);
    }

    // Method 2: Bearer token
    console.log('\n🔍 Method 2: Bearer Token');
    try {
        const result2 = await makeRequest(testUrl, {
            'Authorization': `Bearer ${JIRA_API_TOKEN}`,
            'Accept': 'application/json'
        });
        console.log('✅ Method 2 SUCCESS:', result2.displayName);
        return;
    } catch (error) {
        console.log('❌ Method 2 failed:', error.message);
    }

    // Method 3: API Key header
    console.log('\n🔍 Method 3: API Key Header');
    try {
        const result3 = await makeRequest(testUrl, {
            'X-API-Key': JIRA_API_TOKEN,
            'Accept': 'application/json'
        });
        console.log('✅ Method 3 SUCCESS:', result3.displayName);
        return;
    } catch (error) {
        console.log('❌ Method 3 failed:', error.message);
    }

    // Method 4: Query parameter
    console.log('\n🔍 Method 4: Query Parameter');
    try {
        const result4 = await makeRequest(`${testUrl}?api_token=${JIRA_API_TOKEN}`, {
            'Accept': 'application/json'
        });
        console.log('✅ Method 4 SUCCESS:', result4.displayName);
        return;
    } catch (error) {
        console.log('❌ Method 4 failed:', error.message);
    }

    console.log('\n❌ All authentication methods failed');
    console.log('\n💡 Suggestions:');
    console.log('1. Check if your API token is still valid');
    console.log('2. Try creating a new API token at: https://id.atlassian.com/manage-profile/security/api-tokens');
    console.log('3. Make sure your email address is correct');
    console.log('4. Check if your Jira instance requires different authentication');
}

function makeRequest(url, headers) {
    return new Promise((resolve, reject) => {
        const options = {
            method: 'GET',
            headers: headers
        };

        const req = https.request(url, options, (res) => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => {
                if (res.statusCode === 200) {
                    try {
                        const jsonData = JSON.parse(data);
                        resolve(jsonData);
                    } catch (e) {
                        reject(new Error(`Invalid JSON response: ${data}`));
                    }
                } else {
                    reject(new Error(`HTTP ${res.statusCode}: ${data}`));
                }
            });
        });

        req.on('error', (error) => {
            reject(error);
        });

        req.end();
    });
}

// Run the test
testAuth()
    .then(() => {
        console.log('\n✅ Authentication test completed');
    })
    .catch((error) => {
        console.error('\n❌ Test failed:', error.message);
    }); 
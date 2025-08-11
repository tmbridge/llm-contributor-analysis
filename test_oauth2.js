#!/usr/bin/env node

// Load environment variables from .env file
require('dotenv').config();

const https = require('https');

// Atlassian OAuth2 Configuration
const ATLASSIAN_DOMAIN = process.env.ATLASSIAN_DOMAIN || 'https://newellbrands.atlassian.net';
const ATLASSIAN_EMAIL = process.env.ATLASSIAN_EMAIL;
const ATLASSIAN_CLIENT_ID = process.env.ATLASSIAN_CLIENT_ID;
const ATLASSIAN_CLIENT_SECRET = process.env.ATLASSIAN_CLIENT_SECRET;

console.log('🔍 Testing Atlassian OAuth2 Authentication...');
console.log(`ATLASSIAN_DOMAIN: ${ATLASSIAN_DOMAIN}`);
console.log(`ATLASSIAN_EMAIL: ${ATLASSIAN_EMAIL ? '✅ Set (' + ATLASSIAN_EMAIL + ')' : '❌ Not set'}`);
console.log(`ATLASSIAN_CLIENT_ID: ${ATLASSIAN_CLIENT_ID ? '✅ Set (' + ATLASSIAN_CLIENT_ID.substring(0, 10) + '...)' : '❌ Not set'}`);
console.log(`ATLASSIAN_CLIENT_SECRET: ${ATLASSIAN_CLIENT_SECRET ? '✅ Set (' + ATLASSIAN_CLIENT_SECRET.substring(0, 10) + '...)' : '❌ Not set'}`);

if (!ATLASSIAN_CLIENT_ID || !ATLASSIAN_CLIENT_SECRET) {
    console.error('❌ OAuth2 credentials not configured');
    process.exit(1);
}

async function testOAuth2() {
    // Step 1: Get access token
    console.log('\n🔐 Step 1: Getting OAuth2 access token...');
    try {
        const tokenData = await getClientCredentialsToken();
        console.log(`✅ Access token obtained: ${tokenData.access_token.substring(0, 20)}...`);
        console.log(`   Expires in: ${tokenData.expires_in} seconds`);
        
        // Step 2: Test Jira API access
        console.log('\n🔍 Step 2: Testing Jira API access...');
        const userData = await testJiraAccess(tokenData.access_token);
        console.log(`✅ Jira API access successful: ${userData.displayName} (${userData.emailAddress})`);
        
        // Step 3: Test ODCD project access
        console.log('\n🔍 Step 3: Testing ODCD project access...');
        await testODCDAccess(tokenData.access_token);
        
    } catch (error) {
        console.error(`❌ OAuth2 test failed: ${error.message}`);
    }
}

async function getClientCredentialsToken() {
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

        console.log('  🔧 Requesting token from: https://auth.atlassian.com/oauth/token');

        const req = https.request('https://auth.atlassian.com/oauth/token', options, (res) => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => {
                console.log(`  🔧 Token response status: ${res.statusCode}`);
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

async function testJiraAccess(accessToken) {
    return new Promise((resolve, reject) => {
        const url = `${ATLASSIAN_DOMAIN}/rest/api/3/myself`;
        
        const options = {
            method: 'GET',
            headers: {
                'Authorization': `Bearer ${accessToken}`,
                'Accept': 'application/json'
            }
        };

        console.log(`  🔧 Testing Jira access: ${url}`);

        const req = https.request(url, options, (res) => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => {
                console.log(`  🔧 Jira response status: ${res.statusCode}`);
                try {
                    const userData = JSON.parse(data);
                    resolve(userData);
                } catch (e) {
                    reject(new Error(`Invalid Jira response: ${data}`));
                }
            });
        });

        req.on('error', reject);
        req.end();
    });
}

async function testODCDAccess(accessToken) {
    return new Promise((resolve, reject) => {
        const url = `${ATLASSIAN_DOMAIN}/rest/api/3/search`;
        const postData = JSON.stringify({
            jql: 'project = ODCD ORDER BY created DESC',
            maxResults: 5,
            fields: ['summary', 'key', 'status']
        });
        
        const options = {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${accessToken}`,
                'Accept': 'application/json',
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(postData)
            }
        };

        console.log(`  🔧 Testing ODCD access: ${url}`);

        const req = https.request(url, options, (res) => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => {
                console.log(`  🔧 ODCD response status: ${res.statusCode}`);
                try {
                    const searchData = JSON.parse(data);
                    if (searchData.issues && searchData.issues.length > 0) {
                        console.log(`  ✅ Found ${searchData.issues.length} ODCD tickets:`);
                        searchData.issues.forEach(issue => {
                            console.log(`    ${issue.key}: ${issue.fields.summary}`);
                        });
                    } else {
                        console.log('  ⚠️  No ODCD tickets found (this might be normal)');
                    }
                    resolve(searchData);
                } catch (e) {
                    reject(new Error(`Invalid ODCD response: ${data}`));
                }
            });
        });

        req.on('error', reject);
        req.write(postData);
        req.end();
    });
}

// Run the test
testOAuth2()
    .then(() => {
        console.log('\n✅ OAuth2 test completed successfully!');
        console.log('\n🎉 Ready to run the full analysis with:');
        console.log('   node contributor_analysis_oauth2.js --test --debug');
    })
    .catch((error) => {
        console.error('\n❌ OAuth2 test failed:', error.message);
        process.exit(1);
    }); 
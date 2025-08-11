#!/usr/bin/env node

// Load environment variables from .env file
require('dotenv').config();

const https = require('https');

// Configuration
const ATLASSIAN_CLOUD_ID = '2dfaad54-855a-4ca3-9f1f-4317d35de40b';
const ATLASSIAN_TOKEN = process.env.ATLASSIAN_TOKEN;

// Atlassian API base URL
const ATLASSIAN_API_BASE = `https://api.atlassian.com/ex/jira/${ATLASSIAN_CLOUD_ID}/rest/api/3`;

console.log('🔍 Testing Jira search API...');
console.log(`Cloud ID: ${ATLASSIAN_CLOUD_ID}`);
console.log(`Token: ${ATLASSIAN_TOKEN ? '✅ Set (' + ATLASSIAN_TOKEN.substring(0, 10) + '...)' : '❌ Not set'}`);

if (!ATLASSIAN_TOKEN) {
    console.error('❌ Atlassian token not configured');
    process.exit(1);
}

async function testSearch() {
    const url = `${ATLASSIAN_API_BASE}/search`;
    const postData = JSON.stringify({
        jql: 'project = ODCD ORDER BY created DESC',
        maxResults: 1,
        fields: ['summary', 'key']
    });
    
    return new Promise((resolve, reject) => {
        const options = {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${ATLASSIAN_TOKEN}`,
                'Accept': 'application/json',
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(postData)
            }
        };

        console.log(`\n🔍 Testing search for ODCD tickets...`);
        console.log(`URL: ${url}`);
        console.log(`JQL: project = ODCD ORDER BY created DESC`);

        const req = https.request(url, options, (res) => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => {
                try {
                    console.log(`✅ Response status: ${res.statusCode}`);
                    const jsonData = JSON.parse(data);
                    
                    if (jsonData.issues && jsonData.issues.length > 0) {
                        console.log(`\n✅ SUCCESS! Found ${jsonData.issues.length} ODCD tickets`);
                        jsonData.issues.forEach(issue => {
                            console.log(`  ${issue.key}: ${issue.fields.summary}`);
                        });
                    } else {
                        console.log(`\n❌ No ODCD tickets found`);
                        console.log('Raw response:', data);
                    }
                    
                    resolve(jsonData);
                } catch (e) {
                    console.error('❌ Error parsing response:', e.message);
                    console.log('Raw response:', data);
                    reject(e);
                }
            });
        });

        req.on('error', (error) => {
            console.error('❌ Request failed:', error.message);
            reject(error);
        });

        req.write(postData);
        req.end();
    });
}

// Run the test
testSearch()
    .then(() => {
        console.log('\n✅ Search test completed');
    })
    .catch((error) => {
        console.error('\n❌ Test failed:', error.message);
        process.exit(1);
    }); 
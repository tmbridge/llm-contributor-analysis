#!/usr/bin/env node

// Load environment variables from .env file
require('dotenv').config();

const https = require('https');

// Configuration
const ATLASSIAN_CLOUD_ID = process.env.ATLASSIAN_CLOUD_ID;
const ATLASSIAN_TOKEN = process.env.ATLASSIAN_TOKEN;

// Atlassian API base URL
const ATLASSIAN_API_BASE = `https://api.atlassian.com/ex/jira/${ATLASSIAN_CLOUD_ID}/rest/api/3`;

console.log('🔍 Testing Jira API connection...');
console.log(`Cloud ID: ${ATLASSIAN_CLOUD_ID}`);
console.log(`Token: ${ATLASSIAN_TOKEN ? 'Set' : 'Not set'}`);

if (!ATLASSIAN_CLOUD_ID || !ATLASSIAN_TOKEN) {
    console.error('❌ Atlassian credentials not configured');
    process.exit(1);
}

async function searchJiraTickets() {
    const url = `${ATLASSIAN_API_BASE}/search`;
    const postData = JSON.stringify({
        jql: 'project = ODCD ORDER BY created DESC',
        maxResults: 10,
        fields: ['summary', 'status', 'key', 'created']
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

        console.log(`\n🔍 Searching for ODCD tickets...`);
        console.log(`URL: ${url}`);

        const req = https.request(url, options, (res) => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => {
                try {
                    console.log(`✅ Response status: ${res.statusCode}`);
                    const jsonData = JSON.parse(data);
                    
                    if (jsonData.issues && jsonData.issues.length > 0) {
                        console.log(`\n📋 Found ${jsonData.issues.length} ODCD tickets:`);
                        jsonData.issues.forEach(issue => {
                            console.log(`  ${issue.key}: ${issue.fields.summary} (${issue.fields.status.name})`);
                        });
                    } else {
                        console.log('❌ No ODCD tickets found');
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

// Run the search
searchJiraTickets()
    .then(() => {
        console.log('\n✅ Search completed successfully');
    })
    .catch((error) => {
        console.error('\n❌ Search failed:', error.message);
        process.exit(1);
    }); 
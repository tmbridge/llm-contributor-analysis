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
console.log(`Cloud ID: ${ATLASSIAN_CLOUD_ID ? 'Set' : 'Not set'}`);
console.log(`Token: ${ATLASSIAN_TOKEN ? 'Set' : 'Not set'}`);

if (!ATLASSIAN_CLOUD_ID || !ATLASSIAN_TOKEN) {
    console.error('❌ Atlassian credentials not configured');
    process.exit(1);
}

// Test with a sample ticket
const testTicket = 'ODCD-33632';

async function testJiraTicket(issueKey) {
    const url = `${ATLASSIAN_API_BASE}/issue/${issueKey}?expand=changelog`;
    
    return new Promise((resolve, reject) => {
        const options = {
            headers: {
                'Authorization': `Bearer ${ATLASSIAN_TOKEN}`,
                'Accept': 'application/json'
            }
        };

        console.log(`\n🔍 Fetching ticket ${issueKey}...`);
        console.log(`URL: ${url}`);

        https.get(url, options, (res) => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => {
                try {
                    const jsonData = JSON.parse(data);
                    console.log(`✅ Response status: ${res.statusCode}`);
                    console.log(`✅ Ticket found: ${jsonData.key} - ${jsonData.fields.summary}`);
                    
                    if (jsonData.changelog && jsonData.changelog.histories) {
                        console.log(`\n📋 Status transitions found:`);
                        const statusTransitions = [];
                        
                        for (const history of jsonData.changelog.histories) {
                            for (const item of history.items) {
                                if (item.field === 'status') {
                                    const fromStatus = item.fromString;
                                    const toStatus = item.toString;
                                    const changeDate = new Date(history.created);
                                    
                                    statusTransitions.push({
                                        from: fromStatus,
                                        to: toStatus,
                                        date: changeDate
                                    });
                                    
                                    console.log(`  ${fromStatus || 'null'} → ${toStatus || 'null'} (${changeDate.toISOString().split('T')[0]})`);
                                }
                            }
                        }
                        
                        if (statusTransitions.length === 0) {
                            console.log('  No status transitions found');
                        }
                    } else {
                        console.log('❌ No changelog found');
                    }
                    
                    resolve(jsonData);
                } catch (e) {
                    console.error('❌ Error parsing response:', e.message);
                    console.log('Raw response:', data);
                    reject(e);
                }
            });
        }).on('error', (error) => {
            console.error('❌ Request failed:', error.message);
            reject(error);
        });
    });
}

// Run the test
testJiraTicket(testTicket)
    .then(() => {
        console.log('\n✅ Test completed successfully');
    })
    .catch((error) => {
        console.error('\n❌ Test failed:', error.message);
        process.exit(1);
    }); 
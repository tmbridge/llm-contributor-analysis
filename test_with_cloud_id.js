#!/usr/bin/env node

// Load environment variables from .env file
require('dotenv').config();

const https = require('https');

// Configuration
const ATLASSIAN_CLOUD_ID = '2dfaad54-855a-4ca3-9f1f-4317d35de40b';
const ATLASSIAN_TOKEN = process.env.ATLASSIAN_TOKEN;

// Atlassian API base URL
const ATLASSIAN_API_BASE = `https://api.atlassian.com/ex/jira/${ATLASSIAN_CLOUD_ID}/rest/api/3`;

console.log('🔍 Testing Jira API connection...');
console.log(`Cloud ID: ${ATLASSIAN_CLOUD_ID}`);
console.log(`Token: ${ATLASSIAN_TOKEN ? 'Set' : 'Not set'}`);

if (!ATLASSIAN_TOKEN) {
    console.error('❌ Atlassian token not configured');
    process.exit(1);
}

async function testConnection() {
    const url = `${ATLASSIAN_API_BASE}/myself`;
    
    return new Promise((resolve, reject) => {
        const options = {
            headers: {
                'Authorization': `Bearer ${ATLASSIAN_TOKEN}`,
                'Accept': 'application/json'
            }
        };

        console.log(`\n🔍 Testing connection...`);
        console.log(`URL: ${url}`);

        https.get(url, options, (res) => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => {
                try {
                    console.log(`✅ Response status: ${res.statusCode}`);
                    
                    if (res.statusCode === 200) {
                        const jsonData = JSON.parse(data);
                        console.log(`✅ SUCCESS! Connection working`);
                        console.log(`   User: ${jsonData.displayName} (${jsonData.emailAddress})`);
                        console.log(`   Account ID: ${jsonData.accountId}`);
                        resolve(jsonData);
                    } else {
                        console.log(`❌ Failed with status ${res.statusCode}`);
                        console.log('Raw response:', data);
                        reject(new Error(`HTTP ${res.statusCode}`));
                    }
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

async function searchJiraTickets() {
    const url = `${ATLASSIAN_API_BASE}/search`;
    const postData = JSON.stringify({
        jql: 'project = ODCD ORDER BY created DESC',
        maxResults: 5,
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
                        
                        // Test the first ticket for cycle time
                        const firstTicket = jsonData.issues[0];
                        console.log(`\n🔍 Testing cycle time for ${firstTicket.key}...`);
                        testTicketCycleTime(firstTicket.key);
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

async function testTicketCycleTime(issueKey) {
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

// Run the tests
async function runTests() {
    try {
        console.log('='.repeat(60));
        console.log('🧪 TESTING ATLASSIAN API CONNECTION');
        console.log('='.repeat(60));
        
        // Test 1: Basic connection
        await testConnection();
        
        // Test 2: Search for tickets
        await searchJiraTickets();
        
        console.log('\n✅ All tests completed successfully');
        console.log('\n📝 Update your .env file with:');
        console.log('ATLASSIAN_CLOUD_ID=2dfaad54-855a-4ca3-9f1f-4317d35de40b');
        
    } catch (error) {
        console.error('\n❌ Test failed:', error.message);
        process.exit(1);
    }
}

runTests(); 
#!/usr/bin/env node

const https = require('https');

/**
 * Azure OpenAI Client for generating Engineering Manager insights
 */
class AzureOpenAIClient {
    constructor() {
        this.endpoint = process.env.AZURE_OPENAI_ENDPOINT;
        this.apiKey = process.env.AZURE_OPENAI_KEY;
        this.deploymentName = process.env.AZURE_OPENAI_DEPLOYMENT_NAME;
        this.apiVersion = process.env.AZURE_OPENAI_API_VERSION || '2024-05-01-preview';
        this.maxTokens = parseInt(process.env.LLM_MAX_TOKENS) || 1000;
        this.temperature = parseFloat(process.env.LLM_TEMPERATURE) || 0.7;
        this.timeout = parseInt(process.env.LLM_TIMEOUT_MS) || 60000; // Increased to 60 seconds
        
        // Validate required configuration
        if (!this.endpoint || !this.apiKey || !this.deploymentName) {
            throw new Error('Missing required Azure OpenAI configuration. Please check your .env file.');
        }
    }

    /**
     * Make a request to Azure OpenAI API
     * @param {string} prompt - The prompt to send to the LLM
     * @returns {Promise<string>} - The generated response
     */
    async generateInsights(prompt) {
        return new Promise((resolve, reject) => {
            const url = new URL(`${this.endpoint}/openai/deployments/${this.deploymentName}/chat/completions?api-version=${this.apiVersion}`);
            
            // Debug logging
            if (process.env.DEBUG === 'true') {
                console.log('Azure OpenAI Request URL:', url.toString());
                console.log('Deployment:', this.deploymentName);
            }
            
            const requestData = JSON.stringify({
                messages: [
                    {
                        role: "system",
                        content: "You are an experienced engineering manager analyzing team metrics. Provide actionable insights and recommendations based on contributor data. Focus on team productivity, collaboration patterns, and code quality trends. Keep responses concise and professional."
                    },
                    {
                        role: "user",
                        content: prompt
                    }
                ],
                max_tokens: this.maxTokens,
                temperature: this.temperature,
                stream: false
            });

            const options = {
                hostname: url.hostname,
                port: 443,
                path: url.pathname + url.search,
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'api-key': this.apiKey,
                    'Content-Length': Buffer.byteLength(requestData)
                },
                timeout: this.timeout
            };

            const req = https.request(options, (res) => {
                let data = '';

                res.on('data', (chunk) => {
                    data += chunk;
                });

                res.on('end', () => {
                    try {
                        if (res.statusCode !== 200) {
                            reject(new Error(`Azure OpenAI API error: ${res.statusCode} - ${data}`));
                            return;
                        }

                        const response = JSON.parse(data);
                        
                        if (response.choices && response.choices.length > 0) {
                            const content = response.choices[0].message.content;
                            resolve(content);
                        } else {
                            reject(new Error('No response content from Azure OpenAI'));
                        }
                    } catch (error) {
                        reject(new Error(`Failed to parse Azure OpenAI response: ${error.message}`));
                    }
                });
            });

            req.on('error', (error) => {
                reject(new Error(`Azure OpenAI request failed: ${error.message}`));
            });

            req.on('timeout', () => {
                req.destroy();
                reject(new Error('Azure OpenAI request timed out'));
            });

            req.write(requestData);
            req.end();
        });
    }

    /**
     * Generate engineering insights from contributor data
     * @param {Object} analysisData - The contributor analysis data
     * @returns {Promise<Object>} - Generated insights with categories
     */
    async generateEngineeringInsights(analysisData) {
        try {
            // Prepare data summary for the LLM
            const dataRollup = this.prepareDataSummary(analysisData);
            
            const prompt = `
Analyze this GitHub contributor data and provide engineering management insights:

${dataRollup}

Please provide insights in the following categories:
1. Team Performance & Productivity
2. Code Quality & Review Patterns  
3. Collaboration & Knowledge Sharing
4. Risk Assessment & Mitigation
5. Growth & Development Opportunities
6. Resource Allocation & Planning

For each category, provide:
- Key observation
- Impact on team effectiveness
- Specific actionable recommendation

Format as structured text with clear category headers.
            `.trim();

            const response = await this.generateInsights(prompt);
            return this.parseInsightsResponse(response);
            
        } catch (error) {
            console.error('Error generating LLM insights:', error.message);
            return this.getFallbackInsights();
        }
    }

    /**
     * Prepare a concise data summary for the LLM
     * @param {Object} analysisData - Raw analysis data
     * @returns {string} - Formatted data summary
     */
    prepareDataSummary(analysisData) {
        const contributors = analysisData.contributors || new Map();
        const topContributors = Array.from(contributors.entries())
            .sort((a, b) => (b[1].totalCommits || 0) - (a[1].totalCommits || 0))
            .slice(0, 10);

        let summary = `Team Size: ${contributors.size} contributors\n\n`;
        summary += `Top Contributors by Commits:\n`;
        
        topContributors.forEach(([name, data], index) => {
            summary += `${index + 1}. ${name}: ${data.totalCommits || 0} commits, ${data.avgCommitsPerDay || 0} commits/day, ${data.avgReviewsPerDay || 0} reviews/day\n`;
        });

        // Add aggregate metrics if available
        if (analysisData.totalCommits) {
            summary += `\nTeam Totals: ${analysisData.totalCommits} commits, ${analysisData.totalPullRequests || 0} PRs\n`;
        }

        return summary;
    }

    /**
     * Parse the LLM response into structured insights
     * @param {string} response - Raw LLM response
     * @returns {Object} - Structured insights object
     */
    parseInsightsResponse(response) {
        const insights = {
            summary: "AI-Generated Engineering Management Analysis",
            categories: [],
            generated: new Date().toISOString()
        };

        try {
            // Simple parsing - split by numbered categories or headers
            const sections = response.split(/\d+\.\s+|\n#+\s+/).filter(s => s.trim());
            
            const categories = [
                "Team Performance & Productivity",
                "Code Quality & Review Patterns", 
                "Collaboration & Knowledge Sharing",
                "Risk Assessment & Mitigation",
                "Growth & Development Opportunities",
                "Resource Allocation & Planning"
            ];

            sections.forEach((section, index) => {
                if (section.trim() && index < categories.length) {
                    insights.categories.push({
                        title: categories[index] || `Insight ${index + 1}`,
                        content: section.trim(),
                        icon: this.getCategoryIcon(index)
                    });
                }
            });

            // If parsing fails, create a single insight with the full response
            if (insights.categories.length === 0) {
                insights.categories.push({
                    title: "Engineering Analysis",
                    content: response,
                    icon: "🤖"
                });
            }

        } catch (error) {
            console.error('Error parsing insights:', error.message);
            insights.categories.push({
                title: "Analysis Results",
                content: response,
                icon: "📊"
            });
        }

        return insights;
    }

    /**
     * Get icon for insight category
     * @param {number} index - Category index
     * @returns {string} - Emoji icon
     */
    getCategoryIcon(index) {
        const icons = ["📈", "🔍", "🤝", "⚠️", "🌱", "🎯"];
        return icons[index] || "💡";
    }

    /**
     * Provide fallback insights when LLM is unavailable
     * @returns {Object} - Default insights structure
     */
    getFallbackInsights() {
        return {
            summary: "Standard Engineering Management Analysis (LLM Unavailable)",
            categories: [
                {
                    title: "Team Performance & Productivity",
                    content: "Review contributor metrics to identify top performers and potential bottlenecks. Consider workload distribution and optimize for sustainable development pace.",
                    icon: "📈"
                },
                {
                    title: "Code Quality & Review Patterns",
                    content: "Ensure consistent code review practices across the team. Monitor review turnaround times and establish quality gates for different types of changes.",
                    icon: "🔍"
                },
                {
                    title: "Collaboration & Knowledge Sharing",
                    content: "Foster knowledge sharing through pair programming, documentation, and cross-team collaboration. Address any knowledge silos or bus factor risks.",
                    icon: "🤝"
                }
            ],
            generated: new Date().toISOString(),
            fallback: true
        };
    }
}

module.exports = AzureOpenAIClient;
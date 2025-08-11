# Setup Instructions

## Quick Start

1. **Clone the repository**
   ```bash
   git clone https://github.com/tmbridge/llm-contributor-analysis.git
   cd llm-contributor-analysis
   ```

2. **Install dependencies**
   ```bash
   npm install
   ```

3. **Configure environment variables**
   ```bash
   cp env.example .env
   # Edit .env with your credentials
   ```

4. **Run the analysis**
   ```bash
   node github_contributor_analysis.js --test
   ```

## Environment Variables Required

### Azure OpenAI (for LLM insights)
- `AZURE_OPENAI_KEY` - Your Azure OpenAI API key
- `AZURE_OPENAI_ENDPOINT` - Your Azure OpenAI endpoint URL
- `AZURE_OPENAI_DEPLOYMENT_NAME` - Your model deployment name
- `AZURE_OPENAI_API_VERSION` - API version (default: 2024-05-01-preview)

### GitHub Access
- `GITHUB_PERSONAL_ACCESS_TOKEN` - GitHub Personal Access Token with repo read access
- `GITHUB_REPO_OWNER` - Repository owner/organization name
- `GITHUB_REPO_NAME` - Repository name

### Optional JIRA Integration
- `JIRA_URL` - Your JIRA instance URL
- `JIRA_USERNAME` - JIRA username
- `JIRA_API_TOKEN` - JIRA API token

## Features

✨ **AI-Powered Analysis**: Azure OpenAI generates intelligent engineering management insights

📊 **Rich Reports**: Interactive HTML reports with team productivity metrics

🔄 **Fallback System**: Works even when LLM is unavailable

🛡️ **Secure**: Environment-based configuration, no hardcoded secrets

## Output

The tool generates:
- JSON report with raw data
- Interactive HTML report with AI insights
- Console output with summary metrics

Check the `reports/` directory for generated HTML files.
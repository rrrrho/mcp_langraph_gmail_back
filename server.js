import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import CLIAuthenticator from './auth/auth-cli.js';
import fs from 'fs';
import yaml from "js-yaml";
import dotenv from "dotenv";
import Tools from './tools/tools.js';

// load environment variables
dotenv.config();

// initialize CLI authenticator for Google OAuth
const cliAuth = new CLIAuthenticator();

// authenticate with Gmail on server startup
export async function initializeAuthentication() {
    try {
        console.log('Initializing Gmail authentication...');

        // authenticate using CLI flow will prompt user if no stored tokens
        let gmailClient = await cliAuth.getGmailClient();
        let authenticatedUserEmail = await cliAuth.getUserEmail(gmailClient);

        console.log(`✅ Successfully authenticated as: ${authenticatedUserEmail}`);
        return { gmailClient, authenticatedUserEmail };
    } catch (error) {
        console.error('❌ Authentication failed:', error.message);
        console.log('💡 Please ensure you complete the authentication flow when prompted.');
        process.exit(1); // exit since authentication is required for this server
    }
}

// create and configure the MCP server with email tools
export async function createMcpServer() {
    // load tools configuration from YAML file
    let toolsConfig;

    try {
        const yamlContent = fs.readFileSync('./tools/tools-config.yaml', 'utf8');
        toolsConfig = yaml.load(yamlContent);
    } catch (error) {
        // return null if tools-config.yaml is not found
        console.warn('Warning: Could not load tools-config.yaml. Please ensure the file exists.');
        return null;
    }

    // create instance of email tools
    const tools = new Tools();

    // initialize MCP server with metadata
    const server = new McpServer({
        name: "gmail-mcp-server",
        version: "1.0.0"
    }, {
        capabilities: {
            tools: {}
        }
    });

        // register createEmail tool with schema validation
    server.registerTool("createEmail",
        {
            title: "Create and send email",
            description: toolsConfig.tools.createEmail.description,
            inputSchema: {
                receivers: z.array(z.string()).describe(toolsConfig.tools.createEmail.inputSchema.receivers.description),
                carbonCopy: z.array(z.string()).optional().describe(toolsConfig.tools.createEmail.inputSchema.carbonCopy.description),
                subject: z.string().describe(toolsConfig.tools.createEmail.inputSchema.subject.description),
                content: z.string().describe(toolsConfig.tools.createEmail.inputSchema.content.description)
            }
        },
        async ({receivers, carbonCopy, subject, content}) => {
            const result = await tools.createEmail(receivers, carbonCopy || [], subject, content);
            return {
                content: [{
                    type: "text",
                    text: JSON.stringify(result, null, 2)
                }]
            };
        }
    );

    // register getEmail tool with schema validation
    server.registerTool("getEmail",
        {
            title: "Get email details",
            description: toolsConfig.tools.getEmail.description,
            inputSchema: {
                emailId: z.string().describe(toolsConfig.tools.getEmail.inputSchema.emailId.description)
            }
        },
        async ({emailId}) => {
            const result = await tools.getEmail(emailId);
            return {
                content: [{
                    type: "text",
                    text: JSON.stringify(result, null, 2)
                }]
            };
        }

    )

    // register replyEmail tool with schema validation
    server.registerTool("replyEmail",
        {
            title: "Reply to email",
            description: toolsConfig.tools.replyEmail.description,
            inputSchema: {
                emailId: z.string().describe(toolsConfig.tools.replyEmail.inputSchema.emailId.description),
                content: z.string().describe(toolsConfig.tools.replyEmail.inputSchema.content.description)
            }
        },
        async ({emailId, content}) => {
            const result = await tools.replyEmail(emailId, content);
            return {
                content: [{
                    type: "text",
                    text: JSON.stringify(result, null, 2)
                }]
            };
        }

    )

    // register searchEmail tool with schema validation
    server.registerTool("searchEmail",
        {
            title: "Search inbox for emails",
            description: toolsConfig.tools.searchEmail.description,
            inputSchema: {
                query: z.string().describe(toolsConfig.tools.searchEmail.inputSchema.query.description),
                maxResults: z.number().optional().default(10).describe(toolsConfig.tools.searchEmail.inputSchema.maxResults.description)
            }
        },
        async ({query, maxResults}) => {
            const result = await tools.searchEmail(query, maxResults);
            return {
                content: [{
                    type: "text",
                    text: JSON.stringify(result, null, 2)
                }]
            };
        }
    )

    return server;
}
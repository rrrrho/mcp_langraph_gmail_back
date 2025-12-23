import { initializeAuthentication } from './server.js';
import { createMcpServer } from './server.js'
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js"
import express from "express";
import { randomUUID } from 'crypto';
import cors from "cors";
import CLIAuthenticator from './auth/auth-cli.js';
import { streamAgent } from './agents/agent.js';

// initialize Express app
const app = express();
app.use(express.json());

// configure CORS middleware for cross-origin requests
app.use(cors({
    origin: "*", // allow requests from all origins for development
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
        'Origin',
        'X-Requested-With',
        'Content-Type',
        'Accept',
        'Authorization',
        'mcp-session-id'
    ]
}));


// initialize CLI authenticator for Google OAuth
const cliAuth = new CLIAuthenticator();

// initialize authentication on startup
console.log('Server Starting...\n');
export const { gmailClient, authenticatedUserEmail } = await initializeAuthentication();

// initialize server components
const transports = {}; // store MCP transport sessions
let mcpServer = null;
// create MCP server after successful authentication
mcpServer = await createMcpServer();

// start the server
const PORT = 3001;

app.listen(PORT, () => {
    console.log(`Server ready and authenticated as: ${authenticatedUserEmail}\n`);
    console.log('The server will automatically prompt for authentication on startup if needed.\n');

    console.log(`Server running at: https://${process.env.USERNAME}-${PORT}.${process.env.PROXY_DOMAIN}`)
});

// main MCP endpoint for handling tool requests
app.post('/mcp', async (req, res) => {
    try {
        // check for existing session ID in headers
        const sessionId = req.headers['mcp-session-id'];
        let transport;

        if (sessionId && transports[sessionId]) {
            // reuse existing transport for this session
            transport = transports[sessionId];
        } else if (!sessionId && isInitializeRequest(req.body)) {
            // create new session for initialization request
            transport = new StreamableHTTPServerTransport({
                sessionIdGenerator: () => randomUUID(),
                onsessioninitialized: (sessionId) => {
                    console.log("Session initialized: ", sessionId);
                    transports[sessionId] = transport;
                },
            });

            // clean up transport when session closes
            transport.onclose = () => {
                if (transport.sessionId) {
                    delete transports[transport.sessionId];
                }
            };

            // connect the transport to the MCP server
            await mcpServer.connect(transport);
        } else {
            // invalid request: no session ID and no session initialization
            res.status(400).json({
                jsonrpc: '2.0',
                error: {
                    code: -32000,
                    message: 'Bad Request: No valid session ID provided',
                },
                id: null,
            });
            return;
        }

        // handle the MCP request through the transport
        await transport.handleRequest(req, res, req.body);
    } catch (error) {
        console.error('MCP request error:', error);
        if (!res.headersSent) {
            res.status(500).json({
                jsonrpc: '2.0',
                id: req.body?.id || null,
                error: {
                    code: -32603,
                    message: 'Internal error',
                    data: error.message
                }
            });
        }
    }
});

// simple authentication status endpoint for frontend
app.get('/status', (_req, res) => {
    res.json({
        authenticated: !!gmailClient,
        userEmail: authenticatedUserEmail,
        method: 'cli'
    });
});

// health check endpoint to monitor server status
app.get('/health', (_req, res) => {
    const health = {
        status: 'ok'
    };
    res.json(health);
});

// logout endpoint: clears stored tokens and exits server
app.post('/logout', async (_req, res) => {
    try {
        // clear stored authentication tokens
        await cliAuth.clearStoredTokens();
        console.log('✅ Logged out successfully.');

        // send response to client
        res.json({
            success: true,
            message: 'Logged out successfully. Please restart the server to re-authenticate.'
        });

        // exit server after short delay to allow response to be sent
        setTimeout(() => {
            process.exit(0);
        }, 1000);

    } catch (error) {
        console.error('❌ Logout error:', error.message);
        res.status(500).json({
            error: 'Logout failed',
            message: error.message
        });
    }
});

// streaming chat endpoint for realtime AI agent responses
app.post('/api/chat/stream', async (req, res) => {
    try {
        const { message, sessionId } = req.body;

        // validate that message is provided
        if (!message) {
            return res.status(400).json({ error: 'Message is required' });
        }

        // generate unique session ID if not provided
        const actualSessionId = sessionId || `session-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;

        // set up Server-Sent Events headers for streaming
        res.writeHead(200, {
            'Content-Type': 'text/event-stream',
            'Cache-Control': 'no-cache',
            'Connection': 'keep-alive',
            'Access-Control-Allow-Origin': req.headers.origin || '*',
            'Access-Control-Allow-Credentials': 'true'
        });

        // send initial connection confirmation with session ID
        res.write(`data: ${JSON.stringify({
            type: 'connected',
            sessionId: actualSessionId
        })}\n\n`)

        let fullResponse = '';
        try {
            // stream agent response with realtime updates
            await streamAgent(
                message,
                (chunk) => {
                    // send incremental response chunks to client
                    const data = {
                        type: 'chunk',
                        content: chunk,
                        timestamp: new Date().toISOString()
                    };
                    res.write(`data: ${JSON.stringify(data)}\n\n`);
                    fullResponse = chunk;
                },
                actualSessionId
            );

            // send completion signal with final response
            res.write(`data: ${JSON.stringify({
                type: 'complete',
                content: fullResponse,
                sessionId: actualSessionId,
                timestamp: new Date().toISOString()
            })}\n\n`);

            } catch (streamError) {
                // send error message to client
                res.write(`data: ${JSON.stringify({
                    type: 'error',
                    error: streamError.message,
                })}\n\n`);
            }

            res.end();
        } catch (error) {
            console.error('Stream error:', error);
            if (!res.headersSent) {
                res.status(500).json({
                    error: 'Internal server error',
                    message: error.message
                });
            }
        }
});
    
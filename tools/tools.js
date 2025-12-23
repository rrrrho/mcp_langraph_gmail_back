import { htmlToText } from 'html-to-text';
import { gmailClient, authenticatedUserEmail } from './../app.js';

// email tools class that provides Gmail functionality
class Tools {
    // convert string to base64 url format for Gmail API
    toBase64Url(str) {
        return Buffer.from(str)
            .toString("base64")
            .replace(/\+/g, "-")
            .replace(/\//g, "_")
            .replace(/=+$/, "");
    }

    // check if Gmail authentication is properly set up
    checkAuth() {
        return gmailClient && authenticatedUserEmail;
    }

    // create and send a new email
    async createEmail(receivers, carbonCopy, subject, content) {
        try {
            // check if user is authenticated
            if (!this.checkAuth()) {
                return {
                    success: false,
                    error: "Not authenticated. Please restart the server to authenticate.",
                    data: null
                };
            }

            // format recipients
            const to = receivers.join(", ");
            const cc = carbonCopy && carbonCopy.length > 0 ? carbonCopy.join(", ") : "";

            // construct email message in RFC 2822 format
            const message =
                `From: ${authenticatedUserEmail}\r\n` +
                `To: ${to}\r\n` +
                (cc ? `Cc: ${cc}\r\n` : "") +
                `Subject: ${subject}\r\n` +
                `Content-Type: text/plain; charset="UTF-8"\r\n\r\n${content}`;

            // encode message for Gmail API
            const encodedMessage = this.toBase64Url(message);

            // send the email via Gmail API
            const response = await gmailClient.users.messages.send({
                userId: "me",
                requestBody: { raw: encodedMessage },
            });

            return {
                success: true,
                message: "Email sent successfully!",
                data: {
                    messageId: response.data.id,
                    threadId: response.data.threadId,
                    recipients: receivers,
                    carbonCopy: carbonCopy || [],
                    subject: subject
                }
            };
        } catch (error) {
            console.error("Error sending email:", error);
            return {
                success: false,
                error: `Failed to send email: ${error.message}`,
                data: null
            };
        }
    }

    // get complete details of a specific email by ID
    async getEmail(emailId) {
        try {
            // check if user is authenticated
            if (!this.checkAuth()) {
                return {
                    success: false,
                    error: "Not authenticated. Please restart the server to authenticate.",
                    data: null
                };
            }

            // fetch the email from Gmail API
            const message = await gmailClient.users.messages.get({
                userId: "me",
                id: emailId,
            });

            const headers = message.data.payload.headers;
            const getHeader = (name) => headers.find(h => h.name.toLowerCase() === name.toLowerCase())?.value || "";

            // extract email body content
            let body = "";
            if (message.data.payload.body.data) {
                body = Buffer.from(message.data.payload.body.data, 'base64').toString();
            } else if (message.data.payload.parts) {
                // handle multipart messages
                for (const part of message.data.payload.parts) {
                    if (part.mimeType === 'text/plain' && part.body.data) {
                        body = Buffer.from(part.body.data, 'base64').toString();
                        break;
                    } else if (part.mimeType === 'text/html' && part.body.data) {
                        const htmlBody = Buffer.from(part.body.data, 'base64').toString();
                        body = htmlToText(htmlBody);
                        break;
                    }
                }
            }

            // return structured email data
            return {
                success: true,
                message: "Email retrieved successfully",
                data: {
                    id: emailId,
                    sender: getHeader("from"),
                    receiver: getHeader("to"),
                    subject: getHeader("subject"),
                    date: getHeader("date"),
                    body: body,
                    threadId: message.data.threadId
                }
            };
        } catch (error) {
            console.error("Error getting email:", error);
            return {
                success: false,
                error: `Failed to get email: ${error.message}`,
                data: null
            };
        }
    }

    // reply to an existing email
    async replyEmail(emailId, content) {
        try {
            // check if user is authenticated
            if (!this.checkAuth()) {
                return {
                    success: false,
                    error: "Not authenticated. Please restart the server to authenticate.",
                    data: null
                };
            }

            // get the original email details
            const originalEmail = await this.getEmail(emailId);

            if (!originalEmail.success) {
                return originalEmail; // return the error response from getEmail
            }

            // extract sender's email address from the original email
            const fromEmail = originalEmail.data.sender;

            // helper function to extract email from "Name <email@domain.com>" format
            const extractEmail = (emailString) => {
                const match = emailString.match(/<(.+?)>/);
                return match ? match[1] : emailString;
            };

            const replyTo = extractEmail(fromEmail);

            // create the reply message with proper headers
            const replyMessage = [
                `To: ${replyTo}`,
                `In-Reply-To: ${emailId}`,
                '',
                content
            ].join('\r\n');

            // encode the reply message
            const encodedMessage = this.toBase64Url(replyMessage);

            // send the reply via Gmail API
            const response = await gmailClient.users.messages.send({
                userId: "me",
                requestBody: {
                    raw: encodedMessage,
                    threadId: originalEmail.data.threadId
                },
            });

            return {
                success: true,
                message: "Reply sent successfully!",
                data: {
                    messageId: response.data.id,
                    threadId: response.data.threadId,
                    replyTo: replyTo,
                    originalEmailId: emailId,
                    replyContent: content
                }
            };
        } catch (error) {
            console.error("Error sending reply:", error);
            return {
                success: false,
                error: `Failed to send reply: ${error.message}`,
                data: null
            };
        }
    }

    // search for emails in the inbox using Gmail query syntax
    async searchEmail(query, maxResults = 10) {
        try {
            // check if user is authenticated
            if (!this.checkAuth()) {
                return {
                    success: false,
                    error: "Not authenticated. Please restart the server to authenticate.",
                    data: null
                };
            }

            // get list of email IDs matching the search query
            const listResp = await gmailClient.users.messages.list({
                userId: "me",
                q: query,
                maxResults: maxResults,
            });

            const messages = listResp.data.messages || [];

            if (messages.length === 0) {
                return {
                    success: true,
                    message: "No emails found matching the search query",
                    data: {
                        query: query,
                        maxResults: maxResults,
                        totalFound: 0,
                        emails: []
                    }
                };
            }

            // get full details for each email found
            const emailDetails = [];
            for (const {id} of messages) {
                const emailResponse = await this.getEmail(id);

                // check if getEmail failed
                if (!emailResponse.success) {
                    return emailResponse; // return the error response
                }

                const email = emailResponse.data;

                // build email summary object
                emailDetails.push({
                    id: email.id,
                    sender: email.sender,
                    receiver: email.receiver,
                    subject: email.subject,
                    date: email.date,
                    // limit body to 500 characters for performance
                    body: email.body.substring(0, 500) + (email.body.length > 500 ? "..." : ""),
                    threadId: email.threadId
                });
            }

            return {
                success: true,
                message: `Found ${emailDetails.length} emails matching the search query`,
                data: {
                    query: query,
                    maxResults: maxResults,
                    totalFound: emailDetails.length,
                    emails: emailDetails
                }
            };
        } catch (error) {
            console.error("Error searching emails:", error);
            return {
                success: false,
                error: `Failed to search emails: ${error.message}`,
                data: null
            };
        }
    }
}

export default Tools;
/**
 * What a chat message may say besides its words, files and agent (contracts/product-api.md, "Chats"),
 * for clients that ask first: this API refuses a field it doesn't know, and a client can be newer than
 * its server. The agent settings list them, as they do the permission modes.
 */
export const MESSAGE_FIELDS = ['about', 'answer'] as const;
export type MessageField = (typeof MESSAGE_FIELDS)[number];

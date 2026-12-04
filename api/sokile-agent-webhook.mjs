import { createWebhookHandler } from '../server/sokile-agent-webhook.mjs';

export const config = { api: { bodyParser: false } };
export default createWebhookHandler();

import { createInstantlyWebhookHandler } from '../server/sokile-instantly-webhook.mjs';

export const config = { api: { bodyParser: false } };
export default createInstantlyWebhookHandler();

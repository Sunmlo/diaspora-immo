import { createDispatchHandler } from './handler.mjs';

// Deploy with verify_jwt=true. The handler also requires the exact service-role
// bearer: an ordinary authenticated user's valid JWT is not sufficient.
Deno.serve(createDispatchHandler({ env: (name: string) => Deno.env.get(name) }));

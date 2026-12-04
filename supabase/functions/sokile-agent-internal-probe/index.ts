// Internal installation probe retired after its one fixed-recipient send.
// No credentials, database access, provider access or business parameters remain.
Deno.serve(() => new Response(JSON.stringify({status:'retired'}), {
  status:410,
  headers:{'Content-Type':'application/json','Cache-Control':'no-store','X-Robots-Tag':'noindex, nofollow'},
}));

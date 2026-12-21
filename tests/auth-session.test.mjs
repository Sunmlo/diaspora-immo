import { test } from "node:test";
import assert from "node:assert/strict";
import { canManagePrograms, readAuthResponse, userSessionFromAuth, isAdminSession, applySessionRefresh, authCallbackState, authFormError, passwordTooLong, PASSWORD_MAX_BYTES_MESSAGE } from "../src/auth-session.mjs";

const reply = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const valid = { user: { id: "synthetic-user", email: " Contact@Sokile.com ", user_metadata: { name: "Test" } }, access_token: "synthetic-access", refresh_token: "synthetic-refresh" };

test("a 400 with error_code and msg never creates a session", async () => {
  const data = await readAuthResponse(reply(400, { code: 400, error_code: "invalid_credentials", msg: "Invalid login credentials" }));
  assert.match(data.error.message, /incorrect/);
  assert.equal(userSessionFromAuth(data), null);
});
test("any non-2xx response is rejected, even with a session-shaped body", async () => {
  assert.equal(userSessionFromAuth(await readAuthResponse(reply(403, valid))), null);
});
test("legacy error responses and malformed bodies are rejected", async () => {
  for (const body of [{ error: "invalid_grant" }, null, "unexpected"]) {
    assert.ok((await readAuthResponse(reply(200, body))).error);
  }
  assert.ok((await readAuthResponse({ ok: true, json: async () => { throw new Error("json"); } })).error);
});
test("incomplete 200 responses never create a local profile", () => {
  for (const data of [{}, { ...valid, access_token: null }, { ...valid, refresh_token: null }, { ...valid, user: {} }]) {
    assert.equal(userSessionFromAuth(data), null);
  }
});
test("confirmed server identity supplies the normalized account email", async () => {
  const session = userSessionFromAuth(await readAuthResponse(reply(200, valid)));
  assert.equal(session.email, "contact@sokile.com");
  assert.equal(session.id, "synthetic-user");
  assert.equal(session.name, "Test");
  assert.ok(isAdminSession(session, "contact@sokile.com"));
});
test("an email alone never grants admin UI access", () => {
  assert.equal(isAdminSession({ email: "contact@sokile.com" }, "contact@sokile.com"), false);
  assert.equal(isAdminSession({ id: "test", token: "synthetic", email: "other@example.com" }, "contact@sokile.com"), false);
});
test("email confirmation failure has a useful message and no session", async () => {
  const data = await readAuthResponse(reply(400, { error_code: "email_not_confirmed" }));
  assert.match(data.error.message, /Confirmez/);
  assert.equal(userSessionFromAuth(data), null);
});

test("a delayed refresh cannot restore a signed-out session", () => {
  assert.equal(applySessionRefresh(null, valid.refresh_token, valid), null);
});
test("a delayed success or error cannot replace a newer sign-in", () => {
  const current = { ...userSessionFromAuth(valid), refresh_token:"synthetic-newer" };
  assert.equal(applySessionRefresh(current, valid.refresh_token, valid), current);
  assert.equal(applySessionRefresh(current, valid.refresh_token, null), current);
});
test("refresh updates only the session that requested it", () => {
  const current = userSessionFromAuth(valid);
  const refreshed = { ...valid, access_token:"synthetic-rotated-access", refresh_token:"synthetic-rotated-refresh" };
  assert.deepEqual(applySessionRefresh(current, valid.refresh_token, refreshed), userSessionFromAuth(refreshed));
  assert.equal(applySessionRefresh(current, valid.refresh_token, null), null);
});

test("an expired email link offers recovery without reflecting untrusted provider text", () => {
  const state = authCallbackState("#error=access_denied&error_code=otp_expired&error_description=untrusted-provider-text");
  assert.equal(state.mode, "forgot");
  assert.equal(state.token, "");
  assert.match(state.error, /expiré/);
  assert.doesNotMatch(state.error, /untrusted/);
});
test("recovery requires its own token and does not reinterpret signup callbacks", () => {
  assert.deepEqual(authCallbackState("#type=recovery&access_token=synthetic-recovery"), { mode: "reset", token: "synthetic-recovery", error: "" });
  assert.equal(authCallbackState("#type=recovery").mode, "forgot");
  assert.equal(authCallbackState("#type=signup&access_token=synthetic-signup"), null);
  assert.equal(authCallbackState("#guide"), null);
  assert.equal(authCallbackState(""), null);
});
test("registration and recovery reject malformed email and weak passwords before sending", () => {
  assert.match(authFormError("forgot", {email:"   "}), /email/);
  assert.match(authFormError("forgot", {email:"not-an-email"}), /email/);
  assert.equal(authFormError("forgot", {email:" Test@Example.com "}), "");
  assert.match(authFormError("signup", {email:"test@example.com",password:"short"}), /8 caractères/);
  assert.match(authFormError("reset", {password:"short"}), /8 caractères/);
  assert.equal(authFormError("reset", {password:"synthetic-password"}), "");
  assert.match(authFormError("signup", {email:"test@example.com",password:"synthetic-password",accountType:"pro",agency:"  "}), /agence/);
  // Existing accounts retain the server's login policy.
  assert.equal(authFormError("login", {email:"test@example.com",password:"short"}), "");
});

test("program management is restricted to signed-in professionals, excluding administrators", () => {
 const pro={id:'pro-user',token:'synthetic-token',email:'pro@example.test',account_type:'pro'};
 const adminEmail='contact@sokile.com';
 assert.equal(canManagePrograms(pro,adminEmail),true);
 for(const user of [null,{}, {...pro,account_type:'particulier'}, {...pro,account_type:undefined}, {...pro,token:''}, {...pro,email:'Contact@Sokile.com'}]){
  assert.equal(canManagePrograms(user,adminEmail),false);
 }
});

import { watchSession } from '../src/auth-session.mjs';
function harness(refresh, session={refresh_token:'test',expires_at:3600}) {
 let time=0, tick, result=[];
 const events=new EventTarget(), page=new EventTarget();
 const stop=watchSession({session,refresh,onResult:(...x)=>result.push(x),events,page,now:()=>time,
  every:fn=>{tick=fn;return 1},cancel:()=>{tick=null}});
 return {events,page,result,stop,setTime:t=>{time=t},tick:()=>tick?.()};
}
test('session expiration is retained from server or relative lifetime',()=>{
 assert.equal(userSessionFromAuth({...valid,expires_at:1234},1000).expires_at,1234);
 assert.equal(userSessionFromAuth({...valid,expires_in:3600},100000).expires_at,3700);
});
test('an open session refreshes ahead of expiration once, without reloading',async()=>{
 let calls=0;const h=harness(async()=>{calls++;return valid});
 await h.tick();assert.equal(calls,0);
 h.setTime(3510000);await h.tick();await h.tick();
 assert.equal(calls,1);assert.equal(h.result.length,1);h.stop();
});
test('return from sleep triggers refresh and avoids concurrent requests',async()=>{
 let calls=0,resolve;const h=harness(()=>{calls++;return new Promise(r=>resolve=r)});
 h.setTime(4000000);h.page.dispatchEvent(new Event('visibilitychange'));
 h.events.dispatchEvent(new Event('focus'));assert.equal(calls,1);
 resolve(valid);await new Promise(r=>setImmediate(r));assert.equal(h.result.length,1);h.stop();
});
test('temporary network and server failures retry without signing out',async()=>{
 let calls=0;const h=harness(async()=>{calls++;if(calls===1)throw Error('offline');if(calls===2)return {error:{status:503}};return valid});
 h.setTime(4000000);await h.tick();assert.equal(h.result.length,0);
 await h.tick();assert.equal(calls,1);
 h.setTime(4030000);await h.tick();assert.equal(h.result.length,0);
 h.setTime(4060000);await h.tick();assert.equal(h.result.length,1);h.stop();
});
test('terminal refresh errors are reported and unmounted requests cannot restore session',async()=>{
 const h=harness(async()=>({error:{status:400}}));h.setTime(4000000);await h.tick();assert.equal(h.result.length,1);h.stop();
 let resolve;const late=harness(()=>new Promise(r=>resolve=r));late.setTime(4000000);const pending=late.tick();late.stop();resolve(valid);await pending;assert.equal(late.result.length,0);
});

test("new passwords enforce the 72 UTF-8 byte limit without changing login", () => {
  for (const password of ["a".repeat(72), "é".repeat(36), "😀".repeat(18)]) {
    assert.equal(passwordTooLong(password), false);
    assert.equal(authFormError("signup", {email:"test@example.com", password}), "");
    assert.equal(authFormError("reset", {password}), "");
  }
  for (const password of ["a".repeat(73), "é".repeat(37), "😀".repeat(19)]) {
    assert.equal(passwordTooLong(password), true);
    assert.equal(authFormError("signup", {email:"test@example.com", password}), PASSWORD_MAX_BYTES_MESSAGE);
    assert.equal(authFormError("reset", {password}), PASSWORD_MAX_BYTES_MESSAGE);
    assert.equal(authFormError("login", {email:"test@example.com", password}), "");
  }
});

test("only the known provider password-length error is translated; other validation errors remain generic", async () => {
  for (const msg of ["Password cannot be longer than 72 characters", "Password cannot be longer than 72 bytes."]) {
    const data = await readAuthResponse(reply(400, {error_code:"validation_failed", msg}));
    assert.equal(data.error.message, PASSWORD_MAX_BYTES_MESSAGE);
  }
  const unknown = await readAuthResponse(reply(400, {error_code:"validation_failed", msg:"untrusted provider text"}));
  assert.doesNotMatch(unknown.error.message, /untrusted provider text/);
});

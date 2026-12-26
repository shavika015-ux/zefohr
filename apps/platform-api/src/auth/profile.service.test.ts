import assert from "node:assert/strict";
import test from "node:test";
import { ProfileService, type ProfileActor } from "./profile.service.js";

const admin: ProfileActor = {
  id:"user-1",tenantId:"tenant-1",email:"admin@example.test",fullName:"Admin",
  role:"owner",activeRoleCode:"super_admin",
};
const sessionId = "8adf62da-e1a0-4a5a-9e5f-4cc2e4579bca";

function service(parent: Record<string,any>, tenant: Record<string,any> = {}) {
  return new ProfileService(parent as never,tenant as never,{} as never);
}

test("profile activity is restricted to the active Super Admin role", async () => {
  let queried = false;
  const target = service({ query:async()=>{ queried=true; return {rows:[]}; } });
  await assert.rejects(
    () => target.activity({...admin,activeRoleCode:"hr_admin"},{ limit:"20" }),
    /Super Admin/,
  );
  assert.equal(queried,false);
});

test("activity combines platform and tenant audit entries before pagination", async () => {
  let platformCall = 0;
  let tenantCall = 0;
  const parent = {
    query:async()=> {
      platformCall += 1;
      return platformCall === 1 ? {rows:[{total:"1"}]} : {rows:[{
        id:"platform-id",action:"auth.login",entity:"account",
        created_at:new Date("2026-01-01T10:00:00Z"),ip_address:null,
      }]};
    },
  };
  const tenant = {
    withTenantTransaction:async(work: (client: { query:()=>Promise<{rows:Array<Record<string,any>>}> })=>Promise<unknown>) =>
      work({query:async()=> {
        tenantCall += 1;
        if (tenantCall === 1) return {rows:[{ready:true}]};
        if (tenantCall === 2) return {rows:[{total:"1"}]};
        return {rows:[{
          id:"tenant-id",action:"updated",master_key:"department",
          created_at:new Date("2026-01-02T10:00:00Z"),
        }]};
      }}),
  };
  const result = await service(parent,tenant).activity(admin,{limit:"1",offset:"0"});
  assert.equal(result.total,2);
  assert.equal(result.items[0]?.entity,"department");
});

test("remote session revocation keeps the current session family active", async () => {
  const statements: Array<{ sql: string; values?: unknown[] }> = [];
  const parent = {
    query:async()=>({ rows:[{ family_id:sessionId }] }),
    transaction:async(work: (client: { query:(sql:string,values?:unknown[])=>Promise<{rowCount:number}> })=>Promise<unknown>) =>
      work({ query:async(sql:string,values?:unknown[])=>{ statements.push({sql,values}); return {rowCount:2}; } }),
  };
  const result = await service(parent).revokeOtherSessions(admin,"refresh-cookie","127.0.0.1");
  assert.deepEqual(result,{ revoked:2,current_session_preserved:true });
  assert.match(statements[0]?.sql ?? "",/family_id<>\$2/);
  assert.equal(statements[1]?.values?.[2],"auth.sessions.other_sessions_revoked");
});

test("the current session cannot be remotely revoked", async () => {
  const parent = {
    query:async()=>({ rows:[{ family_id:sessionId }] }),
    transaction:async()=>{ throw new Error("Must not start a transaction"); },
  };
  await assert.rejects(
    () => service(parent).revokeSession(admin,sessionId,"refresh-cookie","127.0.0.1"),
    /current session/,
  );
});

test("ordinary profiles never receive government identifiers or avatar storage keys", async () => {
  const parent = {
    query:async()=>({ rows:[{
      id:"user-1",full_name:"Ada User",email:"ada@example.test",phone:null,role:"employee",
      workspace_name:"Example",avatar_key:"private/avatar/key",avatar_type:"image/png",
      avatar_updated_at:new Date("2026-01-01T00:00:00Z"),mfa_enabled:true,
      plan_name:"Growth",subscription_status:"active",end_date:new Date("2026-12-31T00:00:00Z"),
      pan:"ABCDE1234F",aadhaar:"123456789012",
    }] }),
  };
  const result = await service(parent).getProfile({
    ...admin,id:"user-2",tenantId:null,activeRoleCode:"employee",role:"employee",
  });
  const user = result.user as Record<string,unknown>;
  assert.equal(user.company,null);
  assert.equal(user.subscription,null);
  assert.equal(user.avatar_url,"/auth/profile/avatar?v=1767225600000");
  assert.equal("pan" in user,false);
  assert.equal("aadhaar" in user,false);
  assert.equal("avatar_key" in user,false);
});

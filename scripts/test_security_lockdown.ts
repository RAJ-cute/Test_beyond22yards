import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { middleware } from "../apps/web/middleware";
import { POST as gatewayPOST } from "../apps/web/app/gateway/route";
import { GET as authCallbackGET } from "../apps/web/app/auth/callback/route";

const ORIGIN = "http://localhost:3006";

function extractCookieValue(res: Response, name: string): string {
  const rawList = typeof (res.headers as any).getSetCookie === "function"
    ? ((res.headers as any).getSetCookie() as string[])
    : [res.headers.get("set-cookie") || ""];
  for (const header of rawList) {
    const match = header.match(new RegExp(`(?:^|,)\\s*${name}=([^;]+)`));
    if (match) return decodeURIComponent(match[1]);
  }
  return "";
}

async function gwCall(opts: {
  method: "GET" | "POST";
  path: string;
  body?: unknown;
  careerId?: string;
  csrf: string;
  sid?: string;
  extraHeaders?: Record<string, string>;
  rawBody?: string;
}) {
  const cookies = [`ifm_csrf=${opts.csrf}`, ...(opts.sid ? [`ifm_sid=${opts.sid}`] : [])].join("; ");
  const req = new NextRequest(`${ORIGIN}/gateway`, {
    method: "POST",
    headers: {
      host: "localhost:3006",
      origin: ORIGIN,
      referer: `${ORIGIN}/`,
      "sec-fetch-site": "same-origin",
      "sec-fetch-mode": "cors",
      "sec-fetch-dest": "empty",
      "content-type": "application/json",
      "x-ifm-client": "1",
      "x-ifm-csrf": opts.csrf,
      cookie: cookies,
      ...(opts.extraHeaders || {}),
    },
    body: opts.rawBody ?? JSON.stringify({
      method: opts.method,
      path: opts.path,
      ...(opts.careerId ? { careerId: opts.careerId } : {}),
      ...(opts.body !== undefined ? { body: opts.body } : {}),
    }),
  });
  const res = await gatewayPOST(req);
  const data = await res.json().catch(() => ({}));
  const newSid = extractCookieValue(res, "ifm_sid");
  return { status: res.status, data, sid: newSid || opts.sid || "" };
}

async function main() {
  // 1. Middleware blocks ALL external /api/* access
  for (const apiPath of ["/api/players", "/api/health", "/api/career", "/api/save/export?careerId=abc", "/api/franchises"]) {
    const res = middleware(new NextRequest(`${ORIGIN}${apiPath}`, { method: "GET" }));
    assert.equal(res.status, 404, `Expected 404 for ${apiPath}`);
  }
  assert.equal(
    middleware(new NextRequest(`${ORIGIN}/api/career`, { method: "POST" })).status,
    404,
    "Expected 404 for POST /api/career"
  );

  // 2. Middleware blocks direct /gateway probes
  assert.equal(middleware(new NextRequest(`${ORIGIN}/gateway`, { method: "GET" })).status, 404);
  assert.equal(
    middleware(new NextRequest(`${ORIGIN}/gateway`, { method: "POST", headers: { host: "localhost:3006" } })).status,
    404
  );
  assert.equal(
    middleware(
      new NextRequest(`${ORIGIN}/gateway`, {
        method: "POST",
        headers: {
          host: "localhost:3006",
          origin: "https://evil.example",
          "sec-fetch-site": "cross-site",
          "x-ifm-client": "1",
        },
      })
    ).status,
    404
  );
  assert.equal(
    middleware(
      new NextRequest(`${ORIGIN}/gateway`, {
        method: "POST",
        headers: {
          host: "localhost:3006",
          origin: ORIGIN,
          "sec-fetch-mode": "navigate",
          "sec-fetch-dest": "document",
          "x-ifm-client": "1",
        },
      })
    ).status,
    404
  );

  // 3. Normal page load sets CSRF cookie
  const pageRes = middleware(new NextRequest(`${ORIGIN}/`, { method: "GET" }));
  const csrfA = extractCookieValue(pageRes, "ifm_csrf");
  assert.ok(csrfA.length >= 32, "Middleware sets strong ifm_csrf cookie");

  // 4. Gateway rejects invalid CSRF, path traversal, and prototype pollution
  const badCsrf = await gwCall({
    method: "GET",
    path: "/franchises",
    csrf: csrfA,
    extraHeaders: { "x-ifm-csrf": "tampered_token_value_1234567890123456" },
  });
  assert.equal(badCsrf.status, 403);

  const traversal = await gwCall({ method: "GET", path: "/../etc/passwd", csrf: csrfA });
  assert.equal(traversal.status, 404);

  const protoPollute = await gwCall({
    method: "POST",
    path: "/career",
    csrf: csrfA,
    rawBody: '{"method":"POST","path":"/career","body":{"__proto__":{"polluted":true}}}',
  });
  assert.equal(protoPollute.status, 400);

  // 5. Session A creates a career and receives HttpOnly signed session cookie
  const createdA = await gwCall({
    method: "POST",
    path: "/career",
    csrf: csrfA,
    body: { managerName: "OwnerA", strategyStyle: "Balanced" },
  });
  assert.equal(createdA.status, 201);
  const careerIdA = createdA.data.career.id;
  const sidA = createdA.sid;
  assert.ok(careerIdA && sidA, "Career creation issues signed HttpOnly session");

  // 6. Session B (different CSRF/session) CANNOT read or export Session A's career
  const pageResB = middleware(new NextRequest(`${ORIGIN}/`, { method: "GET" }));
  const csrfB = extractCookieValue(pageResB, "ifm_csrf");
  const hijackRead = await gwCall({ method: "GET", path: `/career/${careerIdA}`, careerId: careerIdA, csrf: csrfB });
  assert.equal(hijackRead.status, 403, "Foreign session is blocked from reading Session A career");

  const hijackExport = await gwCall({
    method: "POST",
    path: "/save/export",
    careerId: careerIdA,
    body: { careerId: careerIdA },
    csrf: csrfB,
  });
  assert.equal(hijackExport.status, 403, "Foreign session is blocked from exporting Session A save");

  // 7. Session A can accept a job, start auction, export signed save without secretEngineState
  const teams = (await gwCall({ method: "GET", path: "/franchises", csrf: csrfA, sid: sidA })).data.franchises;
  assert.ok(teams.length >= 2);
  const acceptRes = await gwCall({
    method: "POST",
    path: `/career/${careerIdA}/accept-job`,
    careerId: careerIdA,
    csrf: csrfA,
    sid: sidA,
    body: { franchiseId: teams[0].id },
  });
  assert.equal(acceptRes.status, 200);

  // Rival franchise mutation is blocked
  const rivalUpgrade = await gwCall({
    method: "POST",
    path: `/franchises/${teams[1].id}/facilities/upgrade`,
    careerId: careerIdA,
    csrf: csrfA,
    sid: sidA,
    body: { facilityType: "medicalFacilityLevel" },
  });
  assert.equal(rivalUpgrade.status, 403, "Cannot mutate rival franchise");

  const exportRes = await gwCall({
    method: "POST",
    path: "/save/export",
    careerId: careerIdA,
    csrf: csrfA,
    sid: sidA,
    body: { careerId: careerIdA },
  });
  assert.equal(exportRes.status, 200);
  assert.ok(exportRes.data.signature && exportRes.data.exportedAt, "Export includes server HMAC signature");
  for (const auction of Object.values(exportRes.data.worldState.auctions || {}) as any[]) {
    assert.equal("secretEngineState" in auction, false, "Export strips secretEngineState");
  }

  // 8. Tampered signature & cheated invariants are rejected on save/import
  const tamperedImport = await gwCall({
    method: "POST",
    path: "/save/import",
    careerId: careerIdA,
    csrf: csrfA,
    sid: sidA,
    body: {
      careerId: careerIdA,
      worldState: exportRes.data.worldState,
      exportedAt: exportRes.data.exportedAt,
      version: exportRes.data.version,
      signature: "0".repeat(64),
    },
  });
  assert.equal(tamperedImport.status, 403, "Tampered HMAC signature is rejected");

  const cheatedPurseWorld = JSON.parse(JSON.stringify(exportRes.data.worldState));
  cheatedPurseWorld.franchises[teams[0].id].purseRemainingCr = 999;
  const cheatedImport = await gwCall({
    method: "POST",
    path: "/save/import",
    careerId: careerIdA,
    csrf: csrfA,
    sid: sidA,
    body: { careerId: careerIdA, worldState: cheatedPurseWorld },
  });
  assert.equal(cheatedImport.status, 400, "Illegal purse balance is rejected");

  // 9. Source hygiene check: zero client-exposed API URLs, Supabase keys, or hardcoded secrets
  const apiClientSrc = fs.readFileSync(path.join(process.cwd(), "apps/web/lib/api.ts"), "utf8");
  assert.equal(apiClientSrc.includes("NEXT_PUBLIC_API_URL"), false);
  assert.equal(apiClientSrc.includes(":4000"), false);

  const cloudUiSrc = fs.readFileSync(path.join(process.cwd(), "apps/web/components/auth/CloudAccountControl.tsx"), "utf8");
  assert.equal(cloudUiSrc.includes("NEXT_PUBLIC_SUPABASE"), false);
  assert.equal(cloudUiSrc.includes("supabase.co"), false);

  const vaultSrc = fs.readFileSync(path.join(process.cwd(), "apps/web/lib/security/tamperProofStore.ts"), "utf8");
  assert.equal(vaultSrc.includes("MASTER_SALT"), false);
  assert.equal(vaultSrc.includes("SIGN_SECRET"), false);

  const expressSrc = fs.readFileSync(path.join(process.cwd(), "apps/api/src/server.ts"), "utf8");
  assert.equal(expressSrc.includes("IFM_SECURE_HMAC_VAULT_KEY_2026_PRODUCTION"), false);

  // 10. Auth/Cloud gateway routes fail closed when unconfigured/unauthenticated
  const authMe = await gwCall({ method: "GET", path: "/auth/me", csrf: csrfA, sid: sidA });
  assert.equal(authMe.status, 200);
  assert.equal(authMe.data.user, null);

  const cloudUnauth = await gwCall({ method: "GET", path: "/cloud/careers", csrf: csrfA, sid: sidA });
  assert.ok([401, 503].includes(cloudUnauth.status), "Unauthenticated cloud access is rejected");

  // 11. OAuth callback never redirects to 0.0.0.0 and blocks open redirects
  const cbReq = new NextRequest("http://0.0.0.0:3000/auth/callback?next=//evil.com", {
    headers: { host: "localhost:3000" },
  });
  const cbRes = await authCallbackGET(cbReq);
  const location = cbRes.headers.get("location") || "";
  assert.ok(location.startsWith("http://localhost:3000/"), `Callback must redirect to localhost, got ${location}`);
  assert.equal(location.includes("0.0.0.0"), false);
  assert.equal(location.includes("evil.com"), false);

  console.log("ALL SECURITY LOCKDOWN CHECKS PASSED");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

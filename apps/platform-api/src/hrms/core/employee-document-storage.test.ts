import assert from "node:assert/strict";
import { ServiceUnavailableException } from "@nestjs/common";
import { test } from "node:test";
import { EmployeeDocumentStorage } from "./employee-document-storage.js";

const privateKey = "private_test_key_not_a_real_credential";
const urlEndpoint = "https://ik.imagekit.io/test-account";

function setImageKitConfig() {
  const previousPrivateKey = process.env.IMAGEKIT_PRIVATE_KEY;
  const previousEndpoint = process.env.IMAGEKIT_URL_ENDPOINT;
  process.env.IMAGEKIT_PRIVATE_KEY = privateKey;
  process.env.IMAGEKIT_URL_ENDPOINT = urlEndpoint;
  return () => {
    if (previousPrivateKey === undefined) delete process.env.IMAGEKIT_PRIVATE_KEY;
    else process.env.IMAGEKIT_PRIVATE_KEY = previousPrivateKey;
    if (previousEndpoint === undefined) delete process.env.IMAGEKIT_URL_ENDPOINT;
    else process.env.IMAGEKIT_URL_ENDPOINT = previousEndpoint;
  };
}

test("ImageKit uploads private files, streams signed downloads, and deletes by file ID", async (context) => {
  const restore = setImageKitConfig();
  context.after(restore);

  let privateUploadConfirmed = false;
  const requests: { url: string; method: string }[] = [];
  context.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const url = new URL(request.url);
    requests.push({ url: request.url, method: request.method });

    if (request.method === "POST" && url.hostname === "upload.imagekit.io") {
      const form = await request.formData();
      privateUploadConfirmed =
        form.get("isPrivateFile") === "true" &&
        form.get("useUniqueFileName") === "false" &&
        form.get("folder") === "/zefohr-private";
      return new Response(JSON.stringify({
        fileId: "file_doc_123",
        isPrivateFile: form.get("isPrivateFile") === "true",
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }

    if (request.method === "GET" && url.hostname === "api.imagekit.io") {
      return new Response(JSON.stringify({
        fileId: "file_doc_123",
        filePath: "/zefohr-private/document.pdf",
        isPrivateFile: true,
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }

    if (request.method === "GET" && url.hostname === "ik.imagekit.io") {
      return new Response(Buffer.from("%PDF-1.7"), { status: 200 });
    }

    if (request.method === "DELETE" && url.hostname === "api.imagekit.io") {
      return new Response(null, { status: 204 });
    }

    return new Response("Unexpected ImageKit request", { status: 500 });
  });

  const storage = new EmployeeDocumentStorage();
  const objectKey = "hrms/tenant/employees/employee/document";
  const storedKey = await storage.upload(objectKey, Buffer.from("%PDF-1.7"), "application/pdf");
  assert.equal(storedKey, `${objectKey}.__ik__file_doc_123`);
  assert.equal(privateUploadConfirmed, true);

  const downloaded = await storage.download(storedKey);
  assert.equal(downloaded.toString(), "%PDF-1.7");
  const cdnRequest = requests.find((request) => request.url.startsWith("https://ik.imagekit.io/"));
  assert.ok(cdnRequest);
  const signedUrl = new URL(cdnRequest.url);
  assert.ok(signedUrl.searchParams.get("ik-s"));
  assert.ok(signedUrl.searchParams.get("ik-t"));

  await storage.remove(storedKey);
  assert.ok(requests.some((request) =>
    request.method === "DELETE" &&
    request.url.endsWith("/v1/files/file_doc_123"),
  ));
});

test("ImageKit storage rejects partial configuration before upload", async (context) => {
  const restore = setImageKitConfig();
  context.after(restore);
  delete process.env.IMAGEKIT_URL_ENDPOINT;

  const storage = new EmployeeDocumentStorage();
  await assert.rejects(
    () => storage.upload("hrms/tenant/document", Buffer.from("contents")),
    ServiceUnavailableException,
  );
});

test("ImageKit storage does not fall back to another provider when unconfigured", async (context) => {
  const restore = setImageKitConfig();
  context.after(restore);
  delete process.env.IMAGEKIT_PRIVATE_KEY;
  delete process.env.IMAGEKIT_URL_ENDPOINT;

  const storage = new EmployeeDocumentStorage();
  await assert.rejects(
    () => storage.upload("hrms/tenant/document", Buffer.from("contents")),
    ServiceUnavailableException,
  );
});

test("legacy storage references cannot be downloaded or deleted through ImageKit", async (context) => {
  const restore = setImageKitConfig();
  context.after(restore);

  const storage = new EmployeeDocumentStorage();
  const legacyKey = "hrms/tenant/employees/employee/document";
  await assert.rejects(
    () => storage.download(legacyKey),
    /legacy storage reference/,
  );
  await assert.rejects(
    () => storage.remove(legacyKey),
    /legacy storage reference/,
  );
});

test("ImageKit storage deletes an uploaded file if it is not confirmed private", async (context) => {
  const restore = setImageKitConfig();
  context.after(restore);

  let deleted = false;
  context.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const url = new URL(request.url);
    if (request.method === "POST" && url.hostname === "upload.imagekit.io") {
      return new Response(JSON.stringify({
        fileId: "file_not_private",
        isPrivateFile: false,
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (request.method === "DELETE" && url.hostname === "api.imagekit.io") {
      deleted = true;
      return new Response(null, { status: 204 });
    }
    return new Response("Unexpected ImageKit request", { status: 500 });
  });

  const storage = new EmployeeDocumentStorage();
  await assert.rejects(
    () => storage.upload("hrms/tenant/document", Buffer.from("contents"), "application/pdf"),
    ServiceUnavailableException,
  );
  assert.equal(deleted, true);
});

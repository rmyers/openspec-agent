import { test, describe, before, after } from "node:test";
import assert from "node:assert";
import http from "node:http";

// We'll test the server by spawning it as a child process and making HTTP requests.
// This requires the server to be configured with a test password.

const TEST_PASSWORD = "test-dashboard-password-123";
const TEST_PORT = 3999;

function makeRequest(options, postData = null) {
  return new Promise((resolve, reject) => {
    const req = http.request(options, (res) => {
      let data = "";
      res.on("data", (chunk) => {
        data += chunk;
      });
      res.on("end", () => {
        resolve({
          statusCode: res.statusCode,
          headers: res.headers,
          body: data,
        });
      });
    });
    req.on("error", reject);
    if (postData) {
      req.write(postData);
    }
    req.end();
  });
}

describe("Dashboard authentication endpoints", () => {
  let serverProcess = null;

  before(async () => {
    // Start the server with test password
    const { spawn } = await import("node:child_process");
    serverProcess = spawn("node", ["server.js"], {
      cwd: new URL("..", import.meta.url).pathname,
      env: {
        ...process.env,
        DASHBOARD_PASSWORD: TEST_PASSWORD,
        DASHBOARD_PORT: TEST_PORT,
        SESSIONS_DIR: "/tmp/test-sessions-" + Date.now(),
      },
      stdio: "pipe",
    });

    // Wait for server to start
    await new Promise((resolve) => setTimeout(resolve, 1000));
  });

  after(() => {
    if (serverProcess) {
      serverProcess.kill();
    }
  });

  test("POST /api/login with correct password returns success and sets cookie", async () => {
    const postData = JSON.stringify({ password: TEST_PASSWORD });
    const response = await makeRequest(
      {
        hostname: "localhost",
        port: TEST_PORT,
        path: "/api/login",
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(postData),
        },
      },
      postData
    );

    assert.strictEqual(response.statusCode, 200);
    const body = JSON.parse(response.body);
    assert.strictEqual(body.success, true);
    assert.ok(response.headers["set-cookie"], "Should set a cookie");
    // Check for HttpOnly flag (case-insensitive)
    const cookieHeader = Array.isArray(response.headers["set-cookie"])
      ? response.headers["set-cookie"].join("; ")
      : response.headers["set-cookie"];
    assert.ok(
      cookieHeader.toLowerCase().includes("httponly"),
      "Cookie should be HttpOnly"
    );
  });

  test("POST /api/login with wrong password returns 401", async () => {
    const postData = JSON.stringify({ password: "wrong-password" });
    const response = await makeRequest(
      {
        hostname: "localhost",
        port: TEST_PORT,
        path: "/api/login",
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(postData),
        },
      },
      postData
    );

    assert.strictEqual(response.statusCode, 401);
    const body = JSON.parse(response.body);
    assert.strictEqual(body.error, "Invalid password");
  });

  test("POST /api/login without password returns 400", async () => {
    const postData = JSON.stringify({});
    const response = await makeRequest(
      {
        hostname: "localhost",
        port: TEST_PORT,
        path: "/api/login",
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(postData),
        },
      },
      postData
    );

    assert.strictEqual(response.statusCode, 400);
    const body = JSON.parse(response.body);
    assert.strictEqual(body.error, "Password required");
  });

  test("GET /api/status without authentication returns 401", async () => {
    const response = await makeRequest({
      hostname: "localhost",
      port: TEST_PORT,
      path: "/api/status",
      method: "GET",
    });

    assert.strictEqual(response.statusCode, 401);
    const body = JSON.parse(response.body);
    assert.strictEqual(body.error, "Authentication required");
  });

  test("GET /api/status with valid session cookie returns status", async () => {
    // First, login to get a session cookie
    const postData = JSON.stringify({ password: TEST_PASSWORD });
    const loginResponse = await makeRequest(
      {
        hostname: "localhost",
        port: TEST_PORT,
        path: "/api/login",
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(postData),
        },
      },
      postData
    );

    assert.strictEqual(loginResponse.statusCode, 200);
    const cookies = loginResponse.headers["set-cookie"];
    assert.ok(cookies, "Should have set-cookie header");

    // Extract the session cookie value
    const cookieValue = cookies[0].split(";")[0];

    // Now request status with the cookie
    const response = await makeRequest({
      hostname: "localhost",
      port: TEST_PORT,
      path: "/api/status",
      method: "GET",
      headers: {
        Cookie: cookieValue,
      },
    });

    assert.strictEqual(response.statusCode, 200);
    const body = JSON.parse(response.body);
    assert.strictEqual(typeof body.generatedAt, "string");
    assert.strictEqual(typeof body.pollIntervalMs, "number");
  });

  test("GET / (static console) without authentication returns 401", async () => {
    const response = await makeRequest({
      hostname: "localhost",
      port: TEST_PORT,
      path: "/",
      method: "GET",
    });

    assert.strictEqual(response.statusCode, 401);
  });

  test("GET / with valid session cookie returns HTML", async () => {
    // First, login to get a session cookie
    const postData = JSON.stringify({ password: TEST_PASSWORD });
    const loginResponse = await makeRequest(
      {
        hostname: "localhost",
        port: TEST_PORT,
        path: "/api/login",
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(postData),
        },
      },
      postData
    );

    assert.strictEqual(loginResponse.statusCode, 200);
    const cookies = loginResponse.headers["set-cookie"];
    const cookieValue = cookies[0].split(";")[0];

    // Now request the console page with the cookie
    const response = await makeRequest({
      hostname: "localhost",
      port: TEST_PORT,
      path: "/",
      method: "GET",
      headers: {
        Cookie: cookieValue,
      },
    });

    assert.strictEqual(response.statusCode, 200);
    assert.ok(response.body.includes("<!doctype html>"));
    assert.ok(response.body.includes("OpenSpec Agent"));
  });
});

describe("Dashboard fail-closed behavior", () => {
  let serverProcess = null;

  before(async () => {
    // Start the server WITHOUT a password (should fail closed)
    const { spawn } = await import("node:child_process");
    serverProcess = spawn("node", ["server.js"], {
      cwd: new URL("..", import.meta.url).pathname,
      env: {
        ...process.env,
        DASHBOARD_PASSWORD: "", // Empty password
        DASHBOARD_PORT: TEST_PORT + 1,
        SESSIONS_DIR: "/tmp/test-sessions-" + Date.now(),
      },
      stdio: "pipe",
    });

    // Wait for server to start
    await new Promise((resolve) => setTimeout(resolve, 1000));
  });

  after(() => {
    if (serverProcess) {
      serverProcess.kill();
    }
  });

  test("GET /api/status returns 503 when password not configured", async () => {
    const response = await makeRequest({
      hostname: "localhost",
      port: TEST_PORT + 1,
      path: "/api/status",
      method: "GET",
    });

    assert.strictEqual(response.statusCode, 503);
    const body = JSON.parse(response.body);
    assert.strictEqual(body.error, "Dashboard not configured");
  });

  test("POST /api/login returns 503 when password not configured", async () => {
    const postData = JSON.stringify({ password: "any-password" });
    const response = await makeRequest(
      {
        hostname: "localhost",
        port: TEST_PORT + 1,
        path: "/api/login",
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(postData),
        },
      },
      postData
    );

    assert.strictEqual(response.statusCode, 503);
    const body = JSON.parse(response.body);
    assert.strictEqual(body.error, "Dashboard not configured");
  });

  test("GET / returns 503 when password not configured", async () => {
    const response = await makeRequest({
      hostname: "localhost",
      port: TEST_PORT + 1,
      path: "/",
      method: "GET",
    });

    assert.strictEqual(response.statusCode, 503);
  });
});
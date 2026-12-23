import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isAllowedHost, isAllowedOrigin } from "./http-server.js";

describe("isAllowedHost", () => {
  it("allows only loopback and the configured host", () => {
    assert.equal(isAllowedHost("127.0.0.1:4317", "127.0.0.1"), true);
    assert.equal(isAllowedHost("localhost:4317", "127.0.0.1"), true);
    assert.equal(isAllowedHost("192.168.1.5:4317", "192.168.1.5"), true);
    assert.equal(isAllowedHost("rebind.example:4317", "127.0.0.1"), false);
    assert.equal(isAllowedHost(undefined, "127.0.0.1"), false);
  });
});

describe("isAllowedOrigin", () => {
  it("allows requests with no Origin header", () => {
    assert.equal(isAllowedOrigin(undefined, 4317), true);
  });

  it("allows same-port loopback origins", () => {
    assert.equal(isAllowedOrigin("http://127.0.0.1:4317", 4317), true);
    assert.equal(isAllowedOrigin("http://localhost:4317", 4317), true);
  });

  it("rejects a mismatched port", () => {
    assert.equal(isAllowedOrigin("http://127.0.0.1:9999", 4317), false);
  });

  it("rejects a non-loopback origin, even if the port matches", () => {
    assert.equal(isAllowedOrigin("http://evil.example:4317", 4317), false);
  });

  it("rejects a malformed origin", () => {
    assert.equal(isAllowedOrigin("not-a-url", 4317), false);
  });
});

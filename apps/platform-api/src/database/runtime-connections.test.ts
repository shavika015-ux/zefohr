import test from "node:test";
import assert from "node:assert/strict";
import { getPlatformDatabaseUrl, getTrialDatabaseUrl } from "./runtime-connections.js";

test("development runtime requires its isolated control-plane and trial URLs", () => {
  const env = {
    ZEFOHR_DATABASE_TARGET: "development",
    PARENT_DATABASE_URL: "postgres://production-parent",
    TRIAL_DATABASE_URL: "postgres://production-trial",
    PARENT_DEV_DATABASE_URL: "postgres://development-parent",
    TRIAL_DEV_DATABASE_URL: "postgres://development-trial",
  };
  assert.equal(getPlatformDatabaseUrl(env), "postgres://development-parent");
  assert.equal(getTrialDatabaseUrl(env), "postgres://development-trial");
});

test("development target fails closed instead of using shared production URLs", () => {
  const env = {
    ZEFOHR_DATABASE_TARGET: "development",
    PARENT_DATABASE_URL: "postgres://production-parent",
    TRIAL_DATABASE_URL: "postgres://production-trial",
  };
  assert.throws(() => getPlatformDatabaseUrl(env), /PARENT_DEV_DATABASE_URL/);
  assert.throws(() => getTrialDatabaseUrl(env), /TRIAL_DEV_DATABASE_URL/);
});

test("production and unmarked environments preserve the existing URL behavior", () => {
  const env = {
    ZEFOHR_DATABASE_TARGET: "production",
    PARENT_DATABASE_URL: "postgres://production-parent",
    TRIAL_DATABASE_URL: "postgres://production-trial",
    PARENT_DEV_DATABASE_URL: "postgres://development-parent",
    TRIAL_DEV_DATABASE_URL: "postgres://development-trial",
  };
  assert.equal(getPlatformDatabaseUrl(env), "postgres://production-parent");
  assert.equal(getTrialDatabaseUrl(env), "postgres://production-trial");
  assert.equal(getPlatformDatabaseUrl({ PARENT_DATABASE_URL: "postgres://legacy-parent" }), "postgres://legacy-parent");
});

test("development target rejects a URL on the same server as the shared one", () => {
  assert.throws(() => getPlatformDatabaseUrl({
    ZEFOHR_DATABASE_TARGET: "development",
    PARENT_DATABASE_URL: "postgres://app@ep-one.example.test/control",
    PARENT_DEV_DATABASE_URL: "postgres://owner@ep-one-pooler.example.test/control",
  }), /different database server/);
});

import assert from "node:assert/strict";
import test from "node:test";
import { queueConstructionSql } from "./queue-construction.js";

test("queue bootstrap stays within the pre-created queue schema", () => {
  const sql = queueConstructionSql();
  assert.doesNotMatch(sql, /CREATE SCHEMA/i);
  assert.match(sql, /CREATE TABLE pgboss\.version/);
  assert.match(sql, /CREATE TABLE pgboss\.queue/);
  assert.match(sql, /\bBEGIN;/);
  assert.match(sql, /\bCOMMIT;/);
});

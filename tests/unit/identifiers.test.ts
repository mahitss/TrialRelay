import assert from "node:assert/strict";
import test from "node:test";

import {
  assertSameTenant,
  identifierPrefixes,
  parseAmendmentId,
  parseProtocolId,
  parseSiteId,
  parseStudyId,
  parseTenantId,
} from "@trialrelay/domain";

const BODY = "ab12cd34ef56";

test("accepts identifiers for each registered kind", () => {
  const cases = [
    [parseTenantId, identifierPrefixes.tenant],
    [parseStudyId, identifierPrefixes.study],
    [parseSiteId, identifierPrefixes.site],
    [parseProtocolId, identifierPrefixes.protocol],
    [parseAmendmentId, identifierPrefixes.amendment],
  ] as const;

  for (const [parse, prefix] of cases) {
    const parsed = parse(`${prefix}_${BODY}`);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.value, `${prefix}_${BODY}`);
  }
});

test("accepts a 32 character identifier body", () => {
  const parsed = parseStudyId(`stdy_${"a".repeat(32)}`);
  assert.equal(parsed.ok, true);
});

test("rejects identifiers with the wrong kind, shape, or type", () => {
  const samples: unknown[] = [
    "site_ab12cd34ef56",
    "stdy_AB12CD34EF56",
    "stdy_short",
    `stdy_${"a".repeat(33)}`,
    "stdy_",
    "stdy_ab12cd34ef56_extra",
    " stdy_ab12cd34ef56",
    "",
    12,
    null,
    undefined,
  ];

  for (const sample of samples) {
    const parsed = parseStudyId(sample);
    assert.equal(parsed.ok, false);
    assert.equal(parsed.error.code, "invalid_identifier");
  }
});

test("matches identical tenants and rejects mismatches or invalid ids", () => {
  const tenant = `tnt_${BODY}`;
  const same = assertSameTenant(tenant, tenant);
  assert.equal(same.ok, true);

  const mismatch = assertSameTenant(tenant, "tnt_zzzzzzzzzzzz");
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.error.code, "tenant_mismatch");

  const invalid = assertSameTenant(tenant, "stdy_ab12cd34ef56");
  assert.equal(invalid.ok, false);
  assert.equal(invalid.error.code, "invalid_identifier");
});

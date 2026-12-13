import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import {
  assertPreservation,
  buildTemplates,
  corruptions,
  type Templates,
} from "./m010-3-fixtures.ts";

let templates: Templates;

test.before(async () => {
  templates = await buildTemplates(mkdtempSync(path.join(tmpdir(), "trialrelay-m0103-restore-")));
});

for (const item of corruptions) {
  test(`restore keeps the destination for ${item.name}`, async () => {
    await assertPreservation(templates.activated, item);
  });
}

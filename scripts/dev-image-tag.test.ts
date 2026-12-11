// @vitest-environment node
import { spawnSync } from "node:child_process";
import path from "node:path";

import { describe, expect, test } from "vitest";

const SCRIPT = path.resolve(import.meta.dirname, "dev-image-tag.sh");
const DOCKER_TAG = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

function run(...args: string[]) {
  return spawnSync(SCRIPT, args, { encoding: "utf8" });
}

describe("dev-image-tag.sh", () => {
  test.each([
    ["feat/hevy-react-frontend", "dev-feat-hevy-react-frontend"],
    ["fix/pin_clock.v2", "dev-fix-pin_clock.v2"],
    ["dependabot/github_actions/docker/x@6", "dev-dependabot-github_actions-docker-x-6"],
  ])("maps %s to a prefixed, sanitized tag", (branch, expected) => {
    const result = run(branch);
    expect(result.status).toBe(0);
    expect(result.stdout.trim()).toBe(expected);
  });

  test("caps a long branch at Docker's tag limit", () => {
    const tag = run("feat/" + "x".repeat(300)).stdout.trim();
    expect(tag).toHaveLength(128);
    expect(tag).toMatch(DOCKER_TAG);
  });

  test.each([[[]], [[""]]])("rejects a missing branch (%j)", (args) => {
    const result = run(...args);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("usage");
  });
});

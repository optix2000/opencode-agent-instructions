import { afterEach, expect, test } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { AgentInstructionsPlugin } from "../src/index";

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
});

test("appends project-level instructions for the active agent", async () => {
  const projectDir = await fs.mkdtemp(path.join(os.tmpdir(), "opencode/agent-instructions-"));
  tempDirs.push(projectDir);
  const instructionsDir = path.join(projectDir, ".opencode", "agent-instructions");
  await fs.mkdir(instructionsDir, { recursive: true });
  await fs.writeFile(path.join(instructionsDir, "build.instructions.md"), "Build carefully.\n");

  const hooks = await AgentInstructionsPlugin({
    directory: projectDir,
    client: {
      session: {
        messages: async () => ({
          data: [
            { info: { role: "assistant" } },
            { info: { role: "user", agent: "build" } },
          ],
        }),
      },
    },
  } as any);
  const output = { system: ["base"] };

  await hooks["experimental.chat.system.transform"]?.({ sessionID: "ses_1" } as any, output as any);

  expect(output.system).toEqual(["base", "Build carefully.\n"]);
});

test("does nothing when the latest user message has no agent", async () => {
  const projectDir = await fs.mkdtemp(path.join(os.tmpdir(), "opencode/agent-instructions-"));
  tempDirs.push(projectDir);
  const hooks = await AgentInstructionsPlugin({
    directory: projectDir,
    client: {
      session: {
        messages: async () => ({ data: [{ info: { role: "user" } }] }),
      },
    },
  } as any);
  const output = { system: ["base"] };

  await hooks["experimental.chat.system.transform"]?.({ sessionID: "ses_1" } as any, output as any);

  expect(output.system).toEqual(["base"]);
});

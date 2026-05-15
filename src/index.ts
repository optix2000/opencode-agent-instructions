import type { Plugin } from "@opencode-ai/plugin";
import path from "node:path";
import os from "node:os";

/**
 * Appends project or global markdown instructions for the active agent.
 */
export const AgentInstructionsPlugin: Plugin = async ({
  client,
  directory,
}) => {
  const cache = new Map<string, string | null>();

  async function loadInstructions(agent: string): Promise<string | undefined> {
    if (cache.has(agent)) {
      return cache.get(agent) ?? undefined;
    }

    const paths = [
      path.join(
        directory,
        ".opencode",
        "agent-instructions",
        `${agent}.instructions.md`,
      ),
      path.join(
        os.homedir(),
        ".config",
        "opencode",
        "agent-instructions",
        `${agent}.instructions.md`,
      ),
    ];

    for (const p of paths) {
      const file = Bun.file(p);
      if (await file.exists()) {
        const content = await file.text();
        cache.set(agent, content);
        return content;
      }
    }

    cache.set(agent, null);
    return undefined;
  }

  return {
    "experimental.chat.system.transform": async (input, output) => {
      if (!input.sessionID) return;

      const result = await client.session.messages({
        path: { id: input.sessionID },
      });
      if (!result.data?.length) return;

      const lastUserMsg = [...result.data]
        .reverse()
        .find((m) => m.info?.role === "user");
      if (!lastUserMsg || lastUserMsg.info.role !== "user") return;

      const agent = lastUserMsg.info.agent;
      if (!agent) return;

      const instructions = await loadInstructions(agent);
      if (instructions) {
        output.system.push(instructions);
      }
    },
  };
};

export default AgentInstructionsPlugin;

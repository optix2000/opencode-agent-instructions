import { Plugin } from "@opencode/plugin";
import type { SessionContext } from "@opencode/plugin/promise/session";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const PLUGIN_ID = "opencode-agent-instructions";

/** Explicit roots keep file resolution independent of the plugin instance location. */
interface InstructionDirectories {
  readonly projectDirectory: string;
  readonly globalDirectory: string;
}

/** Resolves the global config root while honoring XDG and optional test overrides. */
export function resolveGlobalDirectory(options: Readonly<Record<string, unknown>>): string {
  const configured = options.globalDirectory;
  if (typeof configured === "string" && configured.length > 0) {
    return path.resolve(configured);
  }
  const xdg = process.env.XDG_CONFIG_HOME;
  return xdg ? path.join(xdg, "opencode") : path.join(os.homedir(), ".config", "opencode");
}

/** Treats absence as optional but surfaces errors rather than bypassing project policy. */
async function readOptionalFile(filePath: string): Promise<string | undefined> {
  try {
    return await fs.readFile(filePath, "utf8");
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT") {
      return undefined;
    }
    throw new Error(`[${PLUGIN_ID}] Cannot read ${filePath}`, { cause: error });
  }
}

/** Loads project instructions first, with global fallback only when absent. */
async function loadInstructions(agent: string, directories: InstructionDirectories): Promise<string | undefined> {
  // Agent IDs may contain nested names; do not allow a name to escape either root.
  if (!agent || agent.includes("\\") || agent.split("/").some((part) => !part || part === "." || part === "..")) {
    return undefined;
  }
  const filename = `${agent}.instructions.md`;
  const candidates = [
    path.join(directories.projectDirectory, ".opencode", "agent-instructions", filename),
    path.join(directories.globalDirectory, "agent-instructions", filename),
  ];
  for (const candidate of candidates) {
    const contents = await readOptionalFile(candidate);
    if (contents !== undefined) return contents;
  }
  return undefined;
}

/** Appends an exact text contribution once, leaving native system blocks intact. */
export async function applyAgentInstructions(
  event: Pick<SessionContext, "agent" | "system">,
  directories: InstructionDirectories,
): Promise<void> {
  const text = await loadInstructions(event.agent, directories);
  if (text === undefined || !text.trim()) return;
  if (event.system.some((block) => block.type === "text" && block.text === text)) return;
  event.system.push({ type: "text", text });
}

/** Uses the request's active agent and actual session location, including moves. */
export const AgentInstructionsPlugin = Plugin.define({
  id: PLUGIN_ID,
  async setup(ctx) {
    const globalDirectory = resolveGlobalDirectory(ctx.options);
    const registration = await ctx.session.hook("context", async (event) => {
      const session = await ctx.session.get({ sessionID: event.sessionID });
      await applyAgentInstructions(event, {
        globalDirectory,
        projectDirectory: session.location.directory,
      });
    });
    return () => registration.dispose();
  },
});

export default AgentInstructionsPlugin;

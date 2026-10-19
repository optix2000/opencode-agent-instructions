import { afterEach, expect, mock, test } from "bun:test";
import type { Plugin } from "@opencode/plugin";
import type { SessionContext } from "@opencode/plugin/promise/session";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import plugin, { AgentInstructionsPlugin, resolveGlobalDirectory } from "../src/index";

/** Isolated per-test directories are the only paths removed by cleanup. */
const tempDirs: string[] = [];
const originalXdg = process.env.XDG_CONFIG_HOME;

afterEach(async () => {
  if (originalXdg === undefined) delete process.env.XDG_CONFIG_HOME;
  else process.env.XDG_CONFIG_HOME = originalXdg;
  await Promise.all(tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
});

/** Creates fixtures under the approved OpenCode temporary root. */
async function fixture(): Promise<string> {
  const root = path.join(os.tmpdir(), "opencode");
  await fs.mkdir(root, { recursive: true });
  const directory = await fs.mkdtemp(path.join(root, "agent-instructions-"));
  tempDirs.push(directory);
  return directory;
}

/** Writes a project or global fixture, including nested agent IDs. */
async function writeInstructions(root: string, agent: string, text: string, project = true): Promise<void> {
  const file = path.join(root, ...(project ? [".opencode"] : []), "agent-instructions", `${agent}.instructions.md`);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
}

/** Builds a typed native event without requiring persisted user messages. */
function context(agent = "build"): SessionContext {
  return {
    sessionID: "ses_test" as SessionContext["sessionID"],
    agent: agent as SessionContext["agent"],
    model: { providerID: "test", id: "test-model" } as SessionContext["model"],
    system: [
      { type: "text", text: "Native provider", metadata: { source: "provider", opaque: { keep: true } } },
      { type: "text", text: "Native environment" },
    ],
    messages: [], tools: {}, options: {},
  };
}

/** Captures the native context hook and provides a movable session fixture. */
async function setup(projectDirectory: string, options: Record<string, unknown>) {
  let callback: ((event: SessionContext) => Promise<void> | void) | undefined;
  const location = { directory: projectDirectory };
  const dispose = mock(async () => {});
  const get = mock(async (_input: { sessionID: string }) => ({ location }));
  const hook = mock(async (name: string, handler: typeof callback) => {
    expect(name).toBe("context");
    callback = handler;
    return { dispose };
  });
  // The deliberately wrong instance location detects accidental ctx.location use.
  const cleanup = await plugin.setup({
    options, location: { directory: path.join(projectDirectory, "wrong-instance") }, session: { hook, get },
  } as unknown as Plugin.Context);
  expect(hook).toHaveBeenCalledTimes(1);
  if (!callback) throw new Error("Plugin did not register its native context hook");
  return { run: callback, cleanup, dispose, get, location };
}

test("exports a stable standalone V2 plugin and disposes its context hook", async () => {
  expect(plugin).toBe(AgentInstructionsPlugin);
  expect(plugin.id).toBe("opencode-agent-instructions");
  expect("server" in plugin).toBe(false);
  const root = await fixture();
  const registered = await setup(root, { globalDirectory: root });
  await registered.cleanup?.();
  expect(registered.dispose).toHaveBeenCalledTimes(1);
});

test("project instructions win over global and preserve native blocks and exact text once", async () => {
  const project = await fixture();
  const global = await fixture();
  const body = "\r\n  Build carefully.  \r\n";
  await writeInstructions(project, "build", body);
  await writeInstructions(global, "build", "Global", false);
  const { run, get } = await setup(project, { globalDirectory: global });
  const event = context();
  const native = [...event.system];
  await run(event);
  await run(event);
  expect(event.system).toEqual([...native, { type: "text", text: body }]);
  expect(event.system[0]).toBe(native[0]);
  expect(event.system[1]).toBe(native[1]);
  expect(get).toHaveBeenCalledWith({ sessionID: event.sessionID });
});

test("active event.agent selects instructions even without a latest user message", async () => {
  const root = await fixture();
  await writeInstructions(root, "build", "Build");
  await writeInstructions(root, "review", "Review");
  const { run } = await setup(root, { globalDirectory: root });
  const event = context("review");
  await run(event);
  expect(event.system.at(-1)?.text).toBe("Review");
  const switched = context("build");
  await run(switched);
  expect(switched.system.at(-1)?.text).toBe("Build");
});

test("moved sessions read the new actual session.location.directory on every event", async () => {
  const original = await fixture();
  const moved = await fixture();
  const global = await fixture();
  await writeInstructions(original, "build", "Original");
  await writeInstructions(moved, "build", "Moved");
  const { run, location, get } = await setup(original, { globalDirectory: global });
  const before = context();
  await run(before);
  location.directory = moved;
  const after = context();
  await run(after);
  expect(before.system.at(-1)?.text).toBe("Original");
  expect(after.system.at(-1)?.text).toBe("Moved");
  expect(get).toHaveBeenCalledTimes(2);
});

test("global fallback honors XDG_CONFIG_HOME", async () => {
  const project = await fixture();
  const xdg = await fixture();
  process.env.XDG_CONFIG_HOME = xdg;
  await writeInstructions(path.join(xdg, "opencode"), "build", "XDG global\n", false);
  const { run } = await setup(project, {});
  const event = context();
  await run(event);
  expect(event.system.at(-1)?.text).toBe("XDG global\n");
});

test("explicit globalDirectory overrides XDG and home is the unset default", async () => {
  const project = await fixture();
  const global = await fixture();
  process.env.XDG_CONFIG_HOME = project;
  await writeInstructions(global, "build", "Explicit global", false);
  const { run } = await setup(project, { globalDirectory: global });
  const event = context();
  await run(event);
  expect(event.system.at(-1)?.text).toBe("Explicit global");
  expect(resolveGlobalDirectory({ globalDirectory: global })).toBe(global);
  delete process.env.XDG_CONFIG_HOME;
  expect(resolveGlobalDirectory({})).toBe(path.join(os.homedir(), ".config", "opencode"));
});

test("missing files and an empty agent leave native system blocks untouched", async () => {
  const root = await fixture();
  const { run } = await setup(root, { globalDirectory: root });
  for (const agent of ["build", ""]) {
    const event = context(agent);
    await run(event);
    expect(event.system).toEqual(context().system);
  }
});

test.each(["", " \n\t"])("empty project file suppresses global fallback: %s", async (body) => {
  const project = await fixture();
  const global = await fixture();
  await writeInstructions(project, "build", body);
  await writeInstructions(global, "build", "Global", false);
  const { run } = await setup(project, { globalDirectory: global });
  const event = context();
  await run(event);
  expect(event.system).toEqual(context().system);
});

test("dedupe compares exact text, not normalized whitespace", async () => {
  const root = await fixture();
  await writeInstructions(root, "build", "Build\n");
  const { run } = await setup(root, { globalDirectory: root });
  const event = context();
  event.system.push({ type: "text", text: "Build" });
  await run(event);
  await run(event);
  expect(event.system.slice(-2).map((block) => block.text)).toEqual(["Build", "Build\n"]);
});

test("instruction edits and removal are reflected without stale positive or negative caching", async () => {
  const root = await fixture();
  const { run } = await setup(root, { globalDirectory: root });
  await run(context());
  await writeInstructions(root, "build", "Created");
  const created = context();
  await run(created);
  await writeInstructions(root, "build", "Updated");
  const updated = context();
  await run(updated);
  await fs.unlink(path.join(root, ".opencode", "agent-instructions", "build.instructions.md"));
  const removed = context();
  await run(removed);
  expect(created.system.at(-1)?.text).toBe("Created");
  expect(updated.system.at(-1)?.text).toBe("Updated");
  expect(removed.system).toEqual(context().system);
});

test("non-missing project I/O errors surface and do not silently select global policy", async () => {
  const project = await fixture();
  const global = await fixture();
  await fs.mkdir(path.join(project, ".opencode", "agent-instructions", "build.instructions.md"), { recursive: true });
  await writeInstructions(global, "build", "Global", false);
  const { run } = await setup(project, { globalDirectory: global });
  const event = context();
  await expect(Promise.resolve().then(() => run(event))).rejects.toThrow("Cannot read");
  expect(event.system).toEqual(context().system);
});

test("session lookup failure leaves native context unchanged", async () => {
  const root = await fixture();
  const { run, get } = await setup(root, { globalDirectory: root });
  get.mockRejectedValueOnce(new Error("Session unavailable"));
  const event = context();
  await expect(Promise.resolve().then(() => run(event))).rejects.toThrow("Session unavailable");
  expect(event.system).toEqual(context().system);
});

test("nested agent names are supported without allowing traversal outside instruction roots", async () => {
  const root = await fixture();
  await writeInstructions(root, "team/review", "Nested review");
  const { run } = await setup(root, { globalDirectory: root });
  const event = context("team/review");
  await run(event);
  expect(event.system.at(-1)?.text).toBe("Nested review");
  for (const agent of ["../review", "/review", "team/../../review", "team\\review"]) {
    const unsafe = context(agent);
    await run(unsafe);
    expect(unsafe.system).toEqual(context().system);
  }
});

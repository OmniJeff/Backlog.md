import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdir, unlink } from "node:fs/promises";
import { join } from "node:path";
import { $ } from "bun";
import { Core } from "../core/backlog.ts";
import { serializeTask } from "../markdown/serializer.ts";
import type { Task } from "../types/index.ts";
import { createUniqueTestDir, safeCleanup } from "./test-utils.ts";

let testDir: string;
let originDir: string;
let cores: Core[];

function trackCore(instance: Core): Core {
	cores.push(instance);
	return instance;
}

function task(id: string, title: string, status: string): Task {
	return {
		id,
		title,
		status,
		assignee: [],
		createdDate: "2026-08-01",
		labels: [],
		dependencies: [],
		description: `${title} body`,
	};
}

async function writeTask(core: Core, filename: string, value: Task): Promise<string> {
	await mkdir(core.filesystem.tasksDir, { recursive: true });
	const path = join(core.filesystem.tasksDir, filename);
	await Bun.write(path, serializeTask(value));
	return path;
}

async function commit(message: string, date: string): Promise<void> {
	await $`git add -A`.cwd(testDir).quiet();
	await $`GIT_AUTHOR_DATE="${date}" GIT_COMMITTER_DATE="${date}" git -c user.name="Backlog Test" -c user.email="test@example.com" commit -m ${message}`
		.cwd(testDir)
		.quiet();
}

// Branch records are only visible inside the rolling activeBranchDays window,
// so commit dates must stay relative to the test run, never absolute.
function minutesAgo(minutes: number): string {
	return new Date(Date.now() - minutes * 60_000).toISOString();
}

function daysAgo(days: number): string {
	return new Date(Date.now() - days * 86_400_000).toISOString();
}

beforeEach(async () => {
	testDir = createUniqueTestDir("main-line-replaced-task-copies");
	originDir = `${testDir}-origin`;
	const core = new Core(testDir);
	cores = [core];
	await core.filesystem.ensureBacklogStructure();
	await core.filesystem.saveConfig({
		projectName: "Main-line replaced task copies",
		statuses: ["To Do", "In Progress", "Done"],
		labels: [],
		milestones: [],
		dateFormat: "YYYY-MM-DD",
		remoteOperations: true,
		checkActiveBranches: true,
		activeBranchDays: 30,
		autoCommit: false,
	});
	await $`git init -b main`.cwd(testDir).quiet();
	await mkdir(originDir, { recursive: true });
	await $`git init --bare -b main`.cwd(originDir).quiet();
	await $`git remote add origin ${originDir}`.cwd(testDir).quiet();
});

afterEach(async () => {
	for (const instance of cores) {
		instance.disposeSearchService();
		instance.disposeContentStore();
	}
	await safeCleanup(testDir);
	await safeCleanup(originDir);
});

describe("copies of a task the main line has since replaced", () => {
	it("leaves out a branch copy of a task the main line has since replaced, however long ago", async () => {
		const setup = new Core(testDir);
		const donePath = await writeTask(setup, "task-1 - Before retitle.md", task("TASK-1", "Before retitle", "Done"));
		await commit("Finish the task", daysAgo(50));
		await $`git push -u origin main`.cwd(testDir).quiet();

		// Cut while main held Done, and kept active by a recent commit of its own elsewhere.
		await $`git switch -c cut-before`.cwd(testDir).quiet();
		await Bun.write(join(testDir, "notes.md"), "Another change\n");
		await commit("Change another file", minutesAgo(60));
		await $`git push -u origin cut-before`.cwd(testDir).quiet();
		await $`git switch main`.cwd(testDir).quiet();
		await $`git branch -D cut-before`.cwd(testDir).quiet();

		// Before the active-branch window, main moved the task back and retitled it.
		await unlink(donePath);
		await writeTask(setup, "task-1 - Moved back.md", task("TASK-1", "Moved back", "In Progress"));
		await commit("Move the task back", daysAgo(40));
		await $`git push origin main`.cwd(testDir).quiet();
		await $`git remote set-head origin main`.cwd(testDir).quiet();

		expect(await trackCore(new Core(testDir)).getTask("TASK-1")).toMatchObject({
			status: "In Progress",
			title: "Moved back",
			source: "local",
		});

		// A copy a branch changed itself still counts.
		await $`git switch -c finish-again`.cwd(testDir).quiet();
		await writeTask(setup, "task-1 - Moved back.md", task("TASK-1", "Moved back", "Done"));
		await commit("Finish the task again", minutesAgo(30));
		await $`git push -u origin finish-again`.cwd(testDir).quiet();
		await $`git switch main`.cwd(testDir).quiet();
		await $`git branch -D finish-again`.cwd(testDir).quiet();
		expect(await trackCore(new Core(testDir)).getTask("TASK-1")).toMatchObject({
			status: "Done",
			source: "remote",
			branch: "finish-again",
		});
	});

	it("passes over a checkout's own copy of a task the main line has since replaced", async () => {
		const setup = new Core(testDir);
		await writeTask(setup, "task-1 - Shared.md", task("TASK-1", "Shared", "Done"));
		await commit("Finish the task", minutesAgo(3));
		await writeTask(setup, "task-1 - Shared.md", task("TASK-1", "Shared", "In Progress"));
		await commit("Move the task back", minutesAgo(2));
		await $`git push -u origin main`.cwd(testDir).quiet();
		// This checkout has not pulled the move back.
		await $`git reset --hard HEAD~1`.cwd(testDir).quiet();

		const behind = trackCore(new Core(testDir));
		expect(await behind.getTask("TASK-1")).toMatchObject({ status: "In Progress", source: "remote", branch: "main" });
		expect((await behind.queryTasks({ includeCrossBranch: true })).map((entry) => entry.status)).toEqual([
			"In Progress",
		]);
		// Writes still resolve the working copy.
		expect(await behind.loadTaskById("TASK-1", { includeCrossBranch: false })).toMatchObject({ status: "Done" });

		// A project that reads no remote state has no main line: every copy counts, as before.
		const config = await behind.filesystem.loadConfig();
		if (!config) throw new Error("Expected config to be loaded");
		await behind.filesystem.saveConfig({ ...config, remoteOperations: false });
		expect(await trackCore(new Core(testDir)).getTask("TASK-1")).toMatchObject({ status: "Done", source: "local" });
	});
});

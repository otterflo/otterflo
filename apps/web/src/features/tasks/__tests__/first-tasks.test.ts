import { describe, expect, it } from "vitest";
import { addedText, addFirstTasks, createdText, type FirstTask } from "../first-tasks";

/* A new project's first tasks: the project is made first, so a task that fails never says that the project did. */

const PROJECT = { name: "January release", path: "/Development/Projects/January release" };
const task = (title: string): FirstTask => ({ title, assignee: null });
const failed = (...titles: string[]) => titles.map((title) => ({ task: task(title), error: new Error("The disk is full.") }));

describe("adding the first tasks of a new project", () => {
  it("adds them in the order they were written, one after another", async () => {
    const seen: string[] = [];
    let under = 0;
    const result = await addFirstTasks([task("One"), task("Two"), task("Three")], async ({ title }) => {
      expect(++under).toBe(1);
      await new Promise((resolve) => setTimeout(resolve, 1));
      seen.push(title);
      under -= 1;
    });
    expect(seen).toEqual(["One", "Two", "Three"]);
    expect(result).toEqual({ added: 3, failed: [] });
  });

  it("goes on after one that fails, and says which it was", async () => {
    const error = new Error("Dana Brooks has left the workspace.");
    const result = await addFirstTasks([task("One"), task("Two"), task("Three")], ({ title }) => (title === "Two" ? Promise.reject(error) : Promise.resolve()));
    expect(result).toEqual({ added: 2, failed: [{ task: task("Two"), error }] });
  });
});

describe("what is said once the project is there", () => {
  it("is its folder when all of it worked, with tasks and without", () => {
    const text = { title: "Created January release", description: "The folder /Development/Projects/January release is ready." };
    expect(createdText(PROJECT, { added: 0, failed: [] })).toEqual(text);
    expect(createdText(PROJECT, { added: 4, failed: [] })).toEqual(text);
  });

  it("never says that the project wasn't made, and names what is missing and why", () => {
    expect(createdText(PROJECT, { added: 3, failed: failed("Write the post", "Call Kestrel") })).toEqual({
      title: "January release is there, but not 2 of its 5 tasks",
      description: "Couldn't add “Write the post” and “Call Kestrel”. The disk is full.",
    });
    expect(createdText(PROJECT, { added: 0, failed: failed("Write the post") })).toEqual({
      title: "January release is there, but not its task",
      description: "Couldn't add “Write the post”. The disk is full.",
    });
    expect(createdText(PROJECT, { added: 0, failed: failed("One", "Two", "Three", "Four", "Five") }).description).toBe("Couldn't add “One”, “Two” and 3 more. The disk is full.");
    expect(createdText(PROJECT, { added: 0, failed: failed("One", "Two", "Three") }).title).toBe("January release is there, but not its tasks");
  });

  it("says how another try went", () => {
    expect(addedText(PROJECT, { added: 1, failed: [] })).toEqual({ title: "Added the task to January release" });
    expect(addedText(PROJECT, { added: 2, failed: [] })).toEqual({ title: "Added 2 tasks to January release" });
    expect(addedText(PROJECT, { added: 1, failed: failed("Call Kestrel") })).toEqual({ title: "That didn't work either", description: "Couldn't add “Call Kestrel”. The disk is full." });
  });
});

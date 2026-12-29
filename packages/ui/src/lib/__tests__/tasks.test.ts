import { describe, expect, it } from "vitest"
import { initials, taskStatusLabels } from "../tasks"

describe("a person's initials", () => {
  it("are the first letters of the first two names", () => {
    expect(initials("Alex Morgan")).toBe("AM")
    expect(initials("  alex   van  morgan ")).toBe("AV")
    expect(initials("Robin")).toBe("R")
    expect(initials("Alex Morgan", 1)).toBe("A")
    expect(initials("")).toBe("")
  })

  it("never cut a character in two", () => {
    expect(initials("🦦 Sam")).toBe("🦦S")
    expect(initials("𝒜lex Morgan")).toBe("𝒜M")
    expect(initials("سارة علي")).toBe("سع")
  })
})

describe("a status in words", () => {
  it("is To do, while files and the API say todo", () => {
    expect(taskStatusLabels.todo).toBe("To do")
  })
})

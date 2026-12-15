import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(import.meta.dirname, "..", "skills");

describe("skills", () => {
  it("each skill folder has a SKILL.md with name and description frontmatter", async () => {
    const dirs = (await readdir(root, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name);
    expect(dirs.length).toBeGreaterThanOrEqual(3);
    for (const dir of dirs) {
      const text = await readFile(join(root, dir, "SKILL.md"), "utf8");
      const m = /^---\n([\s\S]*?)\n---\n/.exec(text);
      expect(m, dir + " has frontmatter").not.toBeNull();
      const name = /^name:\s*(.+)$/m.exec(m![1])?.[1].trim();
      const description = /^description:\s*(.+)$/m.exec(m![1])?.[1].trim();
      expect(name).toBe(dir);
      expect(name).toMatch(/^[a-z0-9-]+$/);
      expect((description ?? "").length).toBeGreaterThan(40);
    }
  });
});

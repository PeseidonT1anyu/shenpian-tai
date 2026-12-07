import { describe, expect, it } from "vitest";
import { renderMarkdown } from "./markdown";

describe("renderMarkdown", () => {
  it("escapes html before adding emphasis", () => {
    const html = renderMarkdown("**<script>alert(1)</script>**");
    expect(html).toContain("<strong>");
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });

  it("renders lists and keeps only http links", () => {
    const html = renderMarkdown("- 看 [参考](https://example.com/a)\n- 第二行");
    expect(html).toContain("<ul>");
    expect(html).toContain('href="https://example.com/a"');
    expect(renderMarkdown("[x](javascript:alert(1))")).not.toContain("href=");
  });
});

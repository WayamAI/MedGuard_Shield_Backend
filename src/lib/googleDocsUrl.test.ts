import { describe, expect, it } from "vitest";
import { GOOGLE_DOCS_URL_ERROR, googleDocsUrlSchema } from "./googleDocsUrl.js";

describe("googleDocsUrlSchema — accepted", () => {
  it.each([
    "https://docs.google.com/document/d/1ZkIDacSbzg_OuGcaXmh23qDt8HqUHm84ADm6XT3UcFw/edit",
    "https://drive.google.com/drive/folders/1YzQpFypotEa4FhfdyfqGwE13i5pchtcV",
    "https://docs.google.com/document/d/abc/edit?usp=sharing",
  ])("accepts %s", (value) => {
    expect(googleDocsUrlSchema.parse(value)).toBe(value);
  });

  it("accepts undefined (field not provided, leave unchanged)", () => {
    expect(googleDocsUrlSchema.parse(undefined)).toBeUndefined();
  });

  it.each(["", "   "])("maps %j to null (clears the field)", (value) => {
    expect(googleDocsUrlSchema.parse(value)).toBeNull();
  });

  it("accepts an explicit null", () => {
    expect(googleDocsUrlSchema.parse(null)).toBeNull();
  });
});

describe("googleDocsUrlSchema — rejected", () => {
  it.each([
    ["http://docs.google.com/document/d/abc/edit", "wrong scheme"],
    ["javascript:alert(1)", "javascript: scheme"],
    ["data:text/html,<script>alert(1)</script>", "data: scheme"],
    ["https://docs.google.com.evil.com/document/d/abc", "hostname suffix attack"],
    ["https://docs.google.com@evil.com/document/d/abc", "userinfo confusion"],
    ["https://evil.com/?docs.google.com", "unrelated host with the real one in the query string"],
    ["https://user:pass@docs.google.com/document/d/abc", "explicit userinfo on the real host"],
    ["https://docs.google.com:8443/document/d/abc", "non-default port"],
    ["not a url at all", "unparseable"],
    ["ftp://docs.google.com/doc", "non-http(s) scheme"],
    ["https://sheets.google.com/spreadsheets/d/abc", "a real Google product, but not an allowed host"],
  ])("rejects %s (%s)", (value) => {
    const result = googleDocsUrlSchema.safeParse(value);
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.issues[0]?.message).toBe(GOOGLE_DOCS_URL_ERROR);
  });

  it("rejects a value over 2048 characters", () => {
    const tooLong = `https://docs.google.com/document/d/${"a".repeat(2048)}/edit`;
    const result = googleDocsUrlSchema.safeParse(tooLong);
    expect(result.success).toBe(false);
  });

  it("the error message tells the user only Google Docs/Drive links are allowed", () => {
    expect(GOOGLE_DOCS_URL_ERROR).toMatch(/google/i);
    expect(GOOGLE_DOCS_URL_ERROR).toMatch(/docs\.google\.com|drive\.google\.com/);
  });
});

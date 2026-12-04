import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { NutritionTemplateAssignmentForm } from "./nutrition-template-assignment-form";

const members = [{ id: "bc000000-0000-4000-8000-000000000001", display_name: "Authorized recipient", total_count: 1 }];

describe("nutrition template recipient form copy", () => {
  it("describes only server-authorized recipients for a test version", () => {
    const html = renderToStaticMarkup(createElement(NutritionTemplateAssignmentForm, {
      versionId: "bc000000-0000-4000-8000-000000000002",
      members,
      isTestResource: true,
    }));

    expect(html).toContain("currently eligible for this exact test version");
    expect(html).toContain("Find an authorized test recipient");
    expect(html).not.toContain("Find a linked member");
  });

  it("keeps the linked-member wording for normal resources", () => {
    const html = renderToStaticMarkup(createElement(NutritionTemplateAssignmentForm, {
      versionId: "bc000000-0000-4000-8000-000000000002",
      members,
      isTestResource: false,
    }));

    expect(html).toContain("Only members currently linked to you can be selected");
  });
});

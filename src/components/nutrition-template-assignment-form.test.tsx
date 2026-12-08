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

  it("offers to select all linked members, or the next 100 when there are more", () => {
    const few = renderToStaticMarkup(createElement(NutritionTemplateAssignmentForm, {
      versionId: "bc000000-0000-4000-8000-000000000002",
      members,
      isTestResource: false,
    }));
    expect(few).toContain("Select all my members");

    const many = Array.from({ length: 150 }, (_, index) => ({
      id: `bc000000-0000-4000-8000-${String(index + 10).padStart(12, "0")}`,
      display_name: `Member ${index}`,
      total_count: 150,
    }));
    const html = renderToStaticMarkup(createElement(NutritionTemplateAssignmentForm, {
      versionId: "bc000000-0000-4000-8000-000000000002",
      members: many,
      isTestResource: false,
    }));
    expect(html).toContain("Select the next 100 members");
  });
});

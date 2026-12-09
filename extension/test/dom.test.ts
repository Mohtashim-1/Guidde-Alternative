// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { cssPath, describeElement, isTextEntry, resolveTarget } from "../src/dom";

beforeEach(() => {
  document.body.innerHTML = `
    <nav aria-label="Breadcrumb"><ol><li>Settings</li><li>Profile</li></ol></nav>
    <section>
      <h2>Profile</h2>
      <button id="save"><span class="inner">Save changes</span></button>
      <label for="email">Work email</label><input id="email" type="email" placeholder="you@company.com">
      <label>Notes <textarea id="notes">secret typed text</textarea></label>
      <button id="icon"><svg><title>Delete item</title></svg></button>
      <button id="bare"><svg></svg></button>
      <a id="link" href="/billing">Billing</a>
      <div id="custom" role="button" aria-label="Open menu"><i></i></div>
    </section>
    <div role="dialog" aria-label="Invite teammate"><div><button id="send">Send</button></div></div>`;
});

const $ = (sel: string) => document.querySelector(sel)!;

describe("resolveTarget", () => {
  it("climbs from an inner span to the button", () => {
    expect(resolveTarget($(".inner")).id).toBe("save");
  });
  it("climbs to a custom role=button", () => {
    expect(resolveTarget($("#custom i")).id).toBe("custom");
  });
});

describe("describeElement", () => {
  it("captures text, role, heading and breadcrumb", () => {
    const info = describeElement($("#save"));
    expect(info).toMatchObject({ tag: "button", role: "button", text: "Save changes", nearby_text: "Profile" });
    expect(info.breadcrumb).toEqual(["Settings", "Profile"]);
  });

  it("uses the <label> for inputs and never reads field content", () => {
    expect(describeElement($("#email"))).toMatchObject({ label: "Work email", input_type: "email", role: "textbox" });
    const notes = describeElement($("#notes"));
    expect(notes.label).toBe("Notes"); // wrapping label, without the textarea's content
    expect(JSON.stringify(notes)).not.toContain("secret typed text");
  });

  it("finds the meaning of icon-only buttons from <svg><title>", () => {
    expect(describeElement($("#icon")).title).toBe("Delete item");
  });

  it("leaves truly unlabeled buttons without a name", () => {
    const info = describeElement($("#bare"));
    expect(info.text ?? info.title ?? info.aria_label).toBeUndefined();
  });

  it("uses the dialog name as context", () => {
    expect(describeElement($("#send")).nearby_text).toBe("Invite teammate");
  });

  it("captures link targets and aria-labels", () => {
    expect(describeElement($("#link")).href).toMatch(/\/billing$/);
    expect(describeElement($("#custom")).aria_label).toBe("Open menu");
  });
});

describe("helpers", () => {
  it("treats text fields as text entry, buttons not", () => {
    expect(isTextEntry($("#email"))).toBe(true);
    expect(isTextEntry($("#notes"))).toBe(true);
    expect(isTextEntry($("#save"))).toBe(false);
  });
  it("builds a css path using stable ids", () => {
    expect(cssPath($("#save"))).toBe("#save");
    expect(cssPath($(".inner"))).toBe("#save > span");
  });
});

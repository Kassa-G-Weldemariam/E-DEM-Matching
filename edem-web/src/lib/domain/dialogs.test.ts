import { describe, expect, test } from "vitest";

import { cancelRequestDialog, donorDialog } from "./dialogs";

describe("donorDialog", () => {
  test("confirming names the donor and the blood type and says it cannot be undone", () => {
    expect(donorDialog("confirm", "Abebe Kebede", "O+")).toEqual({
      title: "Confirm this donation?",
      message: "Abebe Kebede donated O+ blood. This counts one unit for the request and cannot be undone.",
      confirmLabel: "Yes, confirm donation",
      cancelLabel: "Go back",
    });
  });

  test("deferring explains what it means", () => {
    expect(donorDialog("defer", "Abebe Kebede", "O+").message).toBe(
      "Abebe Kebede will not donate for this request. Use this when the donor could not donate, for example after screening.",
    );
  });

  test("a donor without a name is still described", () => {
    expect(donorDialog("defer", null, "O+").message).toContain("This donor will not donate");
  });
});

describe("cancelRequestDialog", () => {
  test("it says donors are told and donations stay recorded", () => {
    expect(cancelRequestDialog.message).toContain("no longer needed");
    expect(cancelRequestDialog.message).toContain("stay recorded");
  });

  test("it asks for the action in words, and going back is a different button", () => {
    expect(cancelRequestDialog.confirmLabel).toBe("Yes, cancel request");
    expect(cancelRequestDialog.cancelLabel).toBe("Keep request");
  });

  test.each([donorDialog("confirm", "A", "O+"), donorDialog("defer", "A", "O+"), cancelRequestDialog])(
    "the confirm button of '$title' says what it does, not just OK",
    (dialog) => {
      expect(dialog.confirmLabel).toMatch(/^Yes, /);
    },
  );
});

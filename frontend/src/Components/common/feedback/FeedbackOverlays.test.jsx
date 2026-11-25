import { act, fireEvent, render, screen } from "@testing-library/react";

import i18n from "../../../i18n";
import ErrorOverlay from "./ErrorOverlay";
import LoadingOverlay from "./LoadingOverlay";

beforeEach(async () => {
  await act(async () => {
    await i18n.changeLanguage("en");
  });
});

test("LoadingOverlay keeps the existing inline mode and uses the shared overlay layer", () => {
  const { rerender } = render(<LoadingOverlay show size="sm" overlay={false} />);

  const inlineStatus = screen.getByRole("status", { name: "Loading..." });
  expect(inlineStatus.className).toContain("min-h-24");
  expect(inlineStatus.className).not.toContain("z-overlay");

  rerender(<LoadingOverlay show text="Loading inventory" />);

  const overlayStatus = screen.getByRole("status", { name: "Loading inventory" });
  expect(overlayStatus.className).toContain("z-overlay");
  expect(overlayStatus.className).toContain("bg-overlay/20");
  expect(overlayStatus.getAttribute("aria-live")).toBe("polite");
  expect(overlayStatus.getAttribute("aria-atomic")).toBe("true");
});

test("LoadingOverlay exposes Arabic direction and a status label even when its visual text is hidden", async () => {
  await act(async () => {
    await i18n.changeLanguage("ar");
  });

  render(<LoadingOverlay show text="" />);

  const status = screen.getByRole("status", { name: "جارٍ التحميل" });
  expect(status.getAttribute("dir")).toBe("rtl");
  expect(screen.queryByText("جارٍ التحميل...")).toBeNull();
});

test("ErrorOverlay keeps error resolution and its dismiss callback with semantic feedback styling", () => {
  const onDismiss = jest.fn();

  render(
    <ErrorOverlay
      show
      message={{ errors: { policy: "Policy is unavailable" } }}
      onDismiss={onDismiss}
    />,
  );

  const alert = screen.getByRole("alert");
  expect(alert.className).toContain("bg-danger-soft");
  expect(alert.className).toContain("border-danger/25");
  expect(alert.className).toContain("shadow-app");
  expect(alert.getAttribute("aria-live")).toBe("assertive");
  expect(alert.getAttribute("aria-atomic")).toBe("true");
  expect(screen.getByText("Policy is unavailable")).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "Dismiss error" }));
  expect(onDismiss).toHaveBeenCalledTimes(1);
});

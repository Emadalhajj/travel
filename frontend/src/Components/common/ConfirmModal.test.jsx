import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

import i18n from "../../i18n";
import ConfirmDialog from "./ConfirmModal";

const renderDialog = (props = {}) =>
  render(
    <MemoryRouter>
      <ConfirmDialog
        show
        onHide={jest.fn()}
        onConfirm={jest.fn()}
        title="Delete visa?"
        message="This action cannot be undone."
        {...props}
      />
    </MemoryRouter>,
  );

beforeEach(async () => {
  await act(async () => {
    await i18n.changeLanguage("en");
  });
});

test("uses one accessible dialog with the existing cancel and confirmation callbacks", async () => {
  const onHide = jest.fn();
  const onConfirm = jest.fn();

  renderDialog({ onHide, onConfirm, variant: "danger" });

  const dialog = await screen.findByRole("dialog");
  expect(dialog.getAttribute("aria-labelledby")).toContain("-title");
  expect(dialog.getAttribute("aria-describedby")).toContain("-description");
  expect(screen.getByRole("heading", { name: "Delete visa?" })).toBeTruthy();
  expect(screen.getByText("This action cannot be undone.")).toBeTruthy();
  expect(
    screen.getByRole("button", { name: "Confirm" }).getAttribute("data-action"),
  ).toBe("complete");

  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

  expect(onHide).toHaveBeenCalledTimes(1);
  expect(onConfirm).toHaveBeenCalledTimes(1);
});

test("keeps the dialog open and controls disabled while confirmation is asynchronous", async () => {
  let resolveConfirmation;
  const onConfirm = jest.fn(
    () =>
      new Promise((resolve) => {
        resolveConfirmation = resolve;
      }),
  );
  const onHide = jest.fn();

  renderDialog({ onConfirm, onHide });

  const confirm = await screen.findByRole("button", { name: "Confirm" });
  const cancel = screen.getByRole("button", { name: "Cancel" });
  fireEvent.click(confirm);

  expect(onConfirm).toHaveBeenCalledTimes(1);
  expect(confirm.disabled).toBe(true);
  expect(cancel.disabled).toBe(true);
  expect(confirm.getAttribute("aria-busy")).toBe("true");

  fireEvent.keyDown(screen.getByRole("dialog"), {
    key: "Escape",
    code: "Escape",
    keyCode: 27,
    which: 27,
  });
  fireEvent.click(cancel);
  expect(onHide).not.toHaveBeenCalled();

  await act(async () => {
    resolveConfirmation();
  });
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Confirm" }).disabled).toBe(
      false,
    ),
  );
});

test("supports Escape and RTL labels when the dialog is not busy", async () => {
  await act(async () => {
    await i18n.changeLanguage("ar");
  });
  const onHide = jest.fn();

  renderDialog({ onHide, title: "تأكيد الحذف", message: "هل تريد المتابعة؟" });

  const dialog = await screen.findByRole("dialog");
  expect(
    screen.getByRole("heading", { name: "تأكيد الحذف" }).closest('[dir="rtl"]'),
  ).not.toBeNull();
  expect(screen.getByRole("button", { name: "إلغاء" })).toBeTruthy();

  fireEvent.keyDown(dialog, {
    key: "Escape",
    code: "Escape",
    keyCode: 27,
    which: 27,
  });
  await waitFor(() => expect(onHide).toHaveBeenCalledTimes(1));
  await act(async () => {
    await i18n.changeLanguage("en");
  });
});

test("uses the same non-danger confirmation color for warning dialogs", async () => {
  renderDialog({ variant: "warning", confirmText: "Confirm save" });

  const confirm = await screen.findByRole("button", { name: "Confirm save" });
  expect(confirm.getAttribute("data-action")).toBe("complete");
  expect(confirm.className).toContain("bg-emerald-50");
  expect(screen.getByRole("button", { name: "Cancel" }).className).toContain(
    "bg-rose-50",
  );
});

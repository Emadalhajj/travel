import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

import i18n from "../../i18n";
import EntityDetailsModal from "../common/cards/EntityDetailsModal";
import ChangePasswordModal from "../common/users/ChangePasswordModal";
import UniversalFormModal from "./UniversalFormModal";

jest.mock("react-redux", () => ({
  useDispatch: () => jest.fn(),
}));

jest.mock("react-toastify", () => ({
  toast: {
    error: jest.fn(),
    success: jest.fn(),
  },
}));

jest.mock("./UniversalForm", () => {
  const React = require("react");

  return React.forwardRef(({ onSave }, ref) => {
    React.useImperativeHandle(ref, () => ({
      submit: () => onSave?.({ submitted: true }),
    }));

    return <div>Universal form content</div>;
  });
});

const renderModal = (ui) => render(<MemoryRouter>{ui}</MemoryRouter>);

beforeEach(async () => {
  await act(async () => {
    await i18n.changeLanguage("en");
  });
});

test("UniversalFormModal keeps save and close callbacks while exposing its labelled dialog", async () => {
  const onHide = jest.fn();
  const onSave = jest.fn();

  renderModal(
    <UniversalFormModal
      show
      onHide={onHide}
      onSave={onSave}
      config={{}}
      titleEn="Create visa"
    />,
  );

  const dialog = await screen.findByRole("dialog");
  const title = screen.getByRole("heading", { name: "Create visa" });
  expect(dialog.getAttribute("aria-labelledby")).toBe(title.id);
  expect(dialog.querySelector(".bg-surface")).not.toBeNull();

  fireEvent.click(document.querySelector("button[data-action='save']"));
  fireEvent.click(document.querySelector("button[data-action='close']"));

  expect(onSave).toHaveBeenCalledWith({ submitted: true });
  expect(onHide).toHaveBeenCalledTimes(1);
});

test("UniversalFormModal prevents keyboard and action dismissal while saving", async () => {
  const onHide = jest.fn();

  renderModal(
    <UniversalFormModal
      show
      onHide={onHide}
      onSave={jest.fn()}
      config={{}}
      loading
    />,
  );

  const dialog = await screen.findByRole("dialog");
  fireEvent.keyDown(dialog, { key: "Escape", code: "Escape", keyCode: 27, which: 27 });
  fireEvent.click(document.querySelector("button[data-action='close']"));

  expect(onHide).not.toHaveBeenCalled();
  expect(document.querySelector("button[data-action='close']").disabled).toBe(true);
  expect(document.querySelector("button[data-action='save']").getAttribute("aria-busy")).toBe("true");
});

test("the shared detail modal uses the same close action and labelled dialog", async () => {
  const onHide = jest.fn();

  renderModal(
    <EntityDetailsModal
      show
      onHide={onHide}
      title="Visa details"
      fields={[{ label: "Status", value: "Active" }]}
    />,
  );

  const dialog = await screen.findByRole("dialog");
  const title = screen.getByRole("heading", { name: "Visa details" });
  expect(dialog.getAttribute("aria-labelledby")).toBe(title.id);

  fireEvent.click(document.querySelector("button[data-action='close']"));
  expect(onHide).toHaveBeenCalledTimes(1);
});

test("ChangePasswordModal supports RTL and retains its cancel callback", async () => {
  await act(async () => {
    await i18n.changeLanguage("ar");
  });
  const onHide = jest.fn();

  renderModal(<ChangePasswordModal show onHide={onHide} />);

  const dialog = await screen.findByRole("dialog");
  expect(dialog.querySelector('[dir="rtl"]')).not.toBeNull();

  fireEvent.click(document.querySelector("button[data-action='cancel']"));
  expect(onHide).toHaveBeenCalledTimes(1);
});

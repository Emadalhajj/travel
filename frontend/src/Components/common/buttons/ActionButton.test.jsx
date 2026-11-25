import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

import i18n from "../../../i18n";
import ActionButton from "./ActionButton";

const renderButton = (props = {}) => render(
  <MemoryRouter>
    <ActionButton action="save" {...props} />
  </MemoryRouter>,
);

beforeEach(async () => {
  await i18n.changeLanguage("en");
});

test("uses the pre-existing action colors and one circular shape in every context", () => {
  render(
    <MemoryRouter>
      <div><ActionButton action="edit" /></div>
      <table><tbody><tr><td><ActionButton action="edit" /></td></tr></tbody></table>
    </MemoryRouter>,
  );

  const buttons = screen.getAllByRole("button", { name: "Edit" });
  buttons.forEach((button) => {
    expect(button.classList.contains("!rounded-button")).toBe(true);
    expect(button.classList.contains("bg-amber-100")).toBe(true);
    expect(button.classList.contains("hover:bg-amber-200")).toBe(true);
  });
});

test("prevents repeat clicks while an async action is pending", async () => {
  let resolveAction;
  const onClick = jest.fn(() => new Promise((resolve) => { resolveAction = resolve; }));
  renderButton({ onClick });
  const button = screen.getByRole("button", { name: "Save" });

  fireEvent.click(button);
  fireEvent.click(button);

  expect(onClick).toHaveBeenCalledTimes(1);
  expect(button.disabled).toBe(true);
  expect(button.getAttribute("aria-busy")).toBe("true");

  await act(async () => { resolveAction(); });
  await waitFor(() => expect(button.disabled).toBe(false));
});

test("continues to honour externally controlled loading", () => {
  const onClick = jest.fn();
  renderButton({ onClick, loading: true });
  const button = screen.getByRole("button", { name: "Save" });

  fireEvent.click(button);

  expect(onClick).not.toHaveBeenCalled();
  expect(button.disabled).toBe(true);
  expect(button.querySelector("svg").classList.contains("animate-spin")).toBe(true);
});

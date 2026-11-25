import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { configureStore } from "@reduxjs/toolkit";
import { Provider } from "react-redux";
import { Link, MemoryRouter, Outlet, Route, Routes } from "react-router-dom";

jest.mock("../../services/api", () => ({
  register: jest.fn(),
  login: jest.fn(),
}));
jest.mock("../../services/api/admin/auth", () => ({
  updateUserProfile: jest.fn(),
  changePasswordUser: jest.fn(),
  exchangeGoogleAuth: jest.fn(),
  getCurrentUser: jest.fn(),
}));

import ProtectedRoute from "./ProtectedRoute";
import { ADMIN_ROLES, USER_ROLES } from "../../constants/auth/roles";
import authReducer, { logoutUser } from "../../redux/auth/authSlice";
import { getCurrentUser } from "../../services/api/admin/auth";

const createStore = (currentUser, bootstrapStatus = "resolved") => ({
  getState: () => ({ auth: { currentUser, bootstrapStatus } }),
  subscribe: () => () => {},
  dispatch: () => {},
});

const renderGuard = ({
  user,
  allowedRoles = ADMIN_ROLES,
  bootstrapStatus = "resolved",
}) =>
  render(
    <Provider store={createStore(user, bootstrapStatus)}>
      <MemoryRouter initialEntries={["/admin"]}>
        <Routes>
          <Route path="/" element={<div>home</div>} />
          <Route path="/authpage" element={<div>auth</div>} />
          <Route
            path="/admin"
            element={
              <ProtectedRoute allowedRoles={allowedRoles}>
                <div>admin content</div>
              </ProtectedRoute>
            }
          />
        </Routes>
      </MemoryRouter>
    </Provider>,
  );

test("anonymous admin route redirects to auth", () => {
  renderGuard({ user: null });
  expect(screen.getByText("auth")).toBeTruthy();
});

test("a temporary session restore failure keeps the protected route pending", () => {
  renderGuard({ user: null, bootstrapStatus: "retryable" });
  expect(screen.getByTestId("loader")).toBeTruthy();
  expect(screen.queryByText("auth")).toBeNull();
});

test("user admin route redirects home", () => {
  renderGuard({ user: { role: USER_ROLES.USER } });
  expect(screen.getByText("home")).toBeTruthy();
});

test.each([USER_ROLES.ADMIN, USER_ROLES.SUPER_ADMIN])(
  "%s can access a general admin route",
  (role) => {
    renderGuard({ user: { role } });
    expect(screen.getByText("admin content")).toBeTruthy();
  },
);

test("super-admin-only route blocks admin and allows super admin", () => {
  const { unmount } = renderGuard({
    user: { role: USER_ROLES.ADMIN },
    allowedRoles: [USER_ROLES.SUPER_ADMIN],
  });
  expect(screen.getByText("home")).toBeTruthy();
  unmount();
  renderGuard({
    user: { role: USER_ROLES.SUPER_ADMIN },
    allowedRoles: [USER_ROLES.SUPER_ADMIN],
  });
  expect(screen.getByText("admin content")).toBeTruthy();
});

test("logout clears both user and access token", () => {
  localStorage.setItem(
    "currentUser",
    JSON.stringify({ role: USER_ROLES.ADMIN }),
  );
  localStorage.setItem("token", "access-token");
  const state = authReducer(
    {
      currentUser: { role: USER_ROLES.ADMIN },
      token: "access-token",
      loading: false,
    },
    logoutUser(),
  );
  expect(state.currentUser).toBeNull();
  expect(state.token).toBeNull();
  expect(localStorage.getItem("currentUser")).toBeNull();
  expect(localStorage.getItem("token")).toBeNull();
});

test("a forged local role affects UX only and is not a security assertion", () => {
  renderGuard({ user: { role: USER_ROLES.ADMIN } });
  expect(screen.getByText("admin content")).toBeTruthy();
  // Protected APIs remain authorized by the Backend using its database role.
});

test("admin route navigation does not refetch the current user", async () => {
  localStorage.setItem("token", "access-token");
  getCurrentUser.mockResolvedValue({
    data: { data: { role: USER_ROLES.ADMIN } },
  });
  const store = configureStore({
    reducer: { auth: authReducer },
    preloadedState: {
      auth: {
        currentUser: { role: USER_ROLES.ADMIN },
        token: "access-token",
        loading: false,
        error: null,
        TypeAction: null,
        bootstrapStatus: "resolved",
      },
    },
  });

  render(
    <Provider store={store}>
      <MemoryRouter initialEntries={["/admin"]}>
        <Routes>
          <Route
            path="/admin"
            element={
              <ProtectedRoute allowedRoles={ADMIN_ROLES}>
                <Outlet />
              </ProtectedRoute>
            }
          >
            <Route index element={<Link to="reports">Open reports</Link>} />
            <Route path="reports" element={<div>reports page</div>} />
          </Route>
        </Routes>
      </MemoryRouter>
    </Provider>,
  );

  fireEvent.click(screen.getByRole("link", { name: "Open reports" }));
  expect(await screen.findByText("reports page")).toBeTruthy();
  await waitFor(() => expect(getCurrentUser).not.toHaveBeenCalled());
});

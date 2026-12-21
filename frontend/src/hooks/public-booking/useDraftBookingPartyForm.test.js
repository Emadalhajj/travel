import { act, renderHook, waitFor } from "@testing-library/react";
import useDraftBookingPartyForm from "./useDraftBookingPartyForm";

const mockDispatch = jest.fn();
const mockCurrentUser = { current: null };

jest.mock("react-redux", () => ({
  useDispatch: () => mockDispatch,
  useSelector: (selector) =>
    selector({ auth: { currentUser: mockCurrentUser.current } }),
}));

beforeEach(() => {
  mockCurrentUser.current = null;
  mockDispatch.mockReset();
});

test("saves and advances to review without customer nationality", async () => {
  mockDispatch.mockReturnValue({ unwrap: async () => ({}) });
  const draftBooking = { _id: "draft-room", bookingContext: "SERVICE", serviceType: "ACCOMMODATION", hotel: { adults: 1, children: 0 }, customer: { name: "Customer", phone: "+966500000000", email: "customer@example.com" }, travelers: [{ fullName: "Traveler", nationality: "SA" }] };
  const { result } = renderHook(() => useDraftBookingPartyForm({ draftId: draftBooking._id, draftBooking, isArabic: false }));
  await waitFor(() => expect(result.current.customer.name).toBe("Customer"));
  let saved;
  await act(async () => { saved = await result.current.savePartyDetails(); });
  expect(saved).toBe(true);
  expect(result.current.errors["customer.nationality"]).toBeUndefined();
  expect(mockDispatch).toHaveBeenCalledTimes(1);
});

test("initializes one beneficiary record per extra-service quantity", async () => {
  const draftBooking = {
    _id: "draft-extra-service",
    bookingContext: "SERVICE",
    serviceType: "EXTRA_SERVICE",
    data: {
      searchCriteria: { travelersCount: 5 },
    },
    travelers: [],
  };

  const { result } = renderHook(() =>
    useDraftBookingPartyForm({
      draftId: draftBooking._id,
      draftBooking,
      isArabic: true,
    }),
  );

  await waitFor(() => {
    expect(result.current.travelers).toHaveLength(5);
  });
  expect(result.current.canAddTraveler).toBe(false);
  expect(result.current.requirements.travelers.fixedCount).toBe(true);
});

test("prefills customer name and email from the authenticated user", async () => {
  mockCurrentUser.current = {
    firstName: "Sara",
    lastName: "Ali",
    username: "sara.ali",
    email: "sara@example.com",
  };
  const draftBooking = { _id: "draft-2", customer: {}, travelers: [] };

  const { result } = renderHook(() =>
    useDraftBookingPartyForm({ draftId: draftBooking._id, draftBooking }),
  );

  await waitFor(() => {
    expect(result.current.customer).toMatchObject({
      name: "Sara Ali",
      email: "sara@example.com",
    });
  });
});

test("keeps saved draft customer values ahead of account defaults", async () => {
  mockCurrentUser.current = {
    firstName: "Account",
    lastName: "Name",
    email: "account@example.com",
  };
  const draftBooking = {
    _id: "draft-3",
    customer: {
      name: "Draft Customer",
      email: "draft@example.com",
      phone: "+966500000000",
    },
    travelers: [],
  };

  const { result } = renderHook(() =>
    useDraftBookingPartyForm({ draftId: draftBooking._id, draftBooking }),
  );

  await waitFor(() => {
    expect(result.current.customer).toMatchObject({
      name: "Draft Customer",
      email: "draft@example.com",
      phone: "+966500000000",
    });
  });
});

test("prefills a late-loaded profile without overwriting an edited customer name", async () => {
  const draftBooking = { _id: "draft-4", customer: {}, travelers: [] };
  const { result, rerender } = renderHook(() =>
    useDraftBookingPartyForm({ draftId: draftBooking._id, draftBooking }),
  );

  act(() => result.current.handleCustomerChange("name", "Customer edit"));
  mockCurrentUser.current = {
    firstName: "Profile",
    lastName: "Name",
    email: "profile@example.com",
  };
  rerender();

  await waitFor(() => {
    expect(result.current.customer).toMatchObject({
      name: "Customer edit",
      email: "profile@example.com",
    });
  });
});

import { fireEvent, render, screen } from "@testing-library/react";
import {
  default as BookingPartyDetailsForm,
  getTravelerTypeLabel,
  TravelerFormSection,
} from "./BookingPartyDetailsForm";
import { BOOKING_REQUIREMENTS } from "../../../config/public-booking/bookingRequirements";

let mockUploaderRenders = 0;

jest.mock(
  "../../common/FileAttachmentUploader",
  () =>
    function MockUploader() {
      mockUploaderRenders += 1;
      return <div data-testid="uploader" />;
    },
);

jest.mock(
  "../../common/buttons/ActionButton",
  () =>
    function MockActionButton(props) {
      return (
        <button type="button" onClick={props.onClick}>
          action
        </button>
      );
    },
);

const traveler = {
  fullName: "Traveler Two",
  passportNumber: "P2",
  nationality: "SA",
  gender: "male",
  passportFiles: [],
  personalPhotoFiles: [],
  vaccinationCertificateFiles: [],
  visaAttachmentFiles: [],
};

test("copies customer details only to the primary beneficiary when requested", () => {
  const onTravelerChange = jest.fn();
  render(
    <BookingPartyDetailsForm
      customer={{ name: "Sara Ali", phone: "+966500000000", email: "sara@example.com", nationality: "SA" }}
      travelers={[traveler, { ...traveler, travelerId: "other" }]}
      onCustomerChange={jest.fn()}
      onTravelerChange={onTravelerChange}
      onAddTraveler={jest.fn()}
      onRemoveTraveler={jest.fn()}
      requirements={BOOKING_REQUIREMENTS.HOTEL}
      isArabic={false}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Use customer details for the primary beneficiary" }));
  expect(onTravelerChange).toHaveBeenCalledWith(0, "fullName", "Sara Ali");
  expect(onTravelerChange).toHaveBeenCalledWith(0, "nationality", "SA");
  expect(onTravelerChange).toHaveBeenCalledWith(0, "email", "sara@example.com");
  expect(onTravelerChange.mock.calls.every(([index]) => index === 0)).toBe(true);
});

test("an unrelated traveler error does not render this traveler row", () => {
  const stableProps = {
    traveler,
    index: 1,
    isOpen: true,
    canRemove: true,
    isArabic: true,
    onChange: jest.fn(),
    onRemove: jest.fn(),
    onToggle: jest.fn(),
  };
  const { rerender } = render(
    <TravelerFormSection {...stableProps} errors={{}} />,
  );
  expect(mockUploaderRenders).toBe(4);

  rerender(
    <TravelerFormSection
      {...stableProps}
      errors={{ "travelers.0.fullName": "Required" }}
    />,
  );

  expect(mockUploaderRenders).toBe(4);
});

test("traveler type labels use a sequence inside each provider category", () => {
  expect(
    getTravelerTypeLabel({
      passengerType: "adult",
      sequence: 2,
      isArabic: true,
    }),
  ).toBe("البالغ 2");
  expect(
    getTravelerTypeLabel({
      passengerType: "infant_without_seat",
      sequence: 1,
      isArabic: false,
    }),
  ).toBe("Infant 1");
});

test("the duplicate passport error is visible on the Umrah passport field", () => {
  render(
    <TravelerFormSection
      traveler={traveler}
      index={1}
      isOpen
      canRemove
      errors={{ "travelers.1.passportNumber": "هذا المسافر مضاف مسبقًا" }}
      isArabic
      onChange={jest.fn()}
      onRemove={jest.fn()}
      onToggle={jest.fn()}
    />,
  );

  expect(screen.getByText("هذا المسافر مضاف مسبقًا")).toBeTruthy();
});

test("renders a fixed shared beneficiary form for each selected extra-service quantity", () => {
  const travelers = Array.from({ length: 5 }, (_, index) => ({
    travelerId: `beneficiary-${index + 1}`,
    fullName: `Beneficiary ${index + 1}`,
    passengerCategory: "adult",
  }));

  render(
    <BookingPartyDetailsForm
      customer={{ name: "Customer", phone: "", email: "", nationality: "" }}
      travelers={travelers}
      onCustomerChange={jest.fn()}
      onTravelerChange={jest.fn()}
      onAddTraveler={jest.fn()}
      onRemoveTraveler={jest.fn()}
      requirements={BOOKING_REQUIREMENTS.EXTRA_SERVICE}
      isArabic={true}
    />,
  );

  expect(screen.getByText("بيانات المستفيدين")).toBeTruthy();
  for (let index = 1; index <= 5; index += 1) {
    expect(screen.getByText(`المستفيد ${index}`)).toBeTruthy();
  }
  expect(screen.getAllByText("رقم الجوال")).toHaveLength(2);
  expect(screen.getAllByLabelText("رقم التواصل")[1].required).toBe(false);
  expect(screen.queryByText(/إضافة مستفيد/)).toBeNull();
});

import { render, screen } from "@testing-library/react";

import SearchableSelectField from "./SearchableSelectField";

let mockSelectProps;

jest.mock(
  "react-select",
  () =>
    function MockReactSelect(props) {
      mockSelectProps = props;
      return <input aria-label="location search" id={props.inputId} />;
    },
);

const field = {
  name: "location.city",
  type: "searchable-select",
  required: true,
  optionsSource: "cities",
};

test("keeps location selection and city loading contracts while applying shared tokens", () => {
  const selectedOption = { value: "JED", label: "Jeddah" };
  const getFieldStatePath = jest.fn(() => "location.city");
  const getSelectedLocationOption = jest.fn(() => selectedOption);
  const getLocationOptions = jest.fn(() => [selectedOption]);

  render(
    <SearchableSelectField
      field={field}
      isArabic
      loadingCities
      describedBy="field-help-location-city"
      fieldErrors={{ "location.city": "Required" }}
      helpers={{ getFieldStatePath, validateField: jest.fn() }}
      getSelectedLocationOption={getSelectedLocationOption}
      getLocationOptions={getLocationOptions}
      handleLocationSelectChange={jest.fn()}
    />,
  );

  expect(screen.getByLabelText("location search").id).toBe("location.city");
  expect(getSelectedLocationOption).toHaveBeenCalledWith(field);
  expect(getLocationOptions).toHaveBeenCalledWith(field);
  expect(mockSelectProps.value).toBe(selectedOption);
  expect(mockSelectProps.options).toEqual([selectedOption]);
  expect(mockSelectProps.isLoading).toBe(true);
  expect(mockSelectProps.isRtl).toBe(true);
  expect(mockSelectProps["aria-invalid"]).toBe(true);
  expect(mockSelectProps["aria-required"]).toBe(true);
  expect(mockSelectProps["aria-describedby"]).toBe("field-help-location-city");
  expect(
    mockSelectProps.styles.control({}, { isFocused: true }).minHeight,
  ).toBe("var(--height-input)");
  expect(
    mockSelectProps.styles.control({}, { isFocused: true }).borderColor,
  ).toBe("rgb(var(--color-danger))");
  expect(mockSelectProps.menuPortalTarget).toBe(document.body);
  expect(mockSelectProps.menuPosition).toBe("fixed");
  expect(mockSelectProps.styles.menuPortal({}).zIndex).toBe("var(--z-tooltip)");
  expect(mockSelectProps.styles.menuList({}).maxHeight).toBe(320);
  expect(
    mockSelectProps.styles.option({}, { isSelected: false, isFocused: true })
      .padding,
  ).toBe("var(--space-2) var(--space-5)");
});

test("searches and selects static recipient options within the same field", () => {
  const onSearch = jest.fn();
  const onMenuOpen = jest.fn();
  const setFormState = jest.fn();
  const validateField = jest.fn();
  const helpers = {
    getFieldStatePath: () => "userId",
    getFieldValue: () => "",
    validateField,
  };
  const recipientField = {
    name: "userId",
    type: "searchable-select",
    searchableOptions: true,
    options: [{ value: "user-1", labelAr: "عميل — user@example.com" }],
    onSearch,
    onMenuOpen,
  };

  render(
    <SearchableSelectField
      field={recipientField}
      formState={{ userId: "" }}
      setFormState={setFormState}
      helpers={helpers}
      fieldErrors={{}}
      isArabic
    />,
  );

  expect(mockSelectProps.isSearchable).toBe(true);
  expect(mockSelectProps.openMenuOnClick).toBe(true);
  expect(mockSelectProps.filterOption).toBeNull();
  expect(mockSelectProps.styles.menuPortal({}).zIndex).toBe("var(--z-tooltip)");
  expect(mockSelectProps.options).toEqual([
    {
      value: "user-1",
      labelAr: "عميل — user@example.com",
      label: "عميل — user@example.com",
    },
  ]);
  mockSelectProps.onInputChange("agent", { action: "input-change" });
  expect(onSearch).toHaveBeenCalledWith("agent");
  mockSelectProps.onMenuOpen();
  expect(onMenuOpen).toHaveBeenCalledTimes(1);

  mockSelectProps.onChange({ value: "user-1" });
  const updateForm = setFormState.mock.calls[0][0];
  expect(updateForm({ userId: "" })).toEqual({ userId: "user-1" });
  expect(validateField).toHaveBeenCalledWith(recipientField, "user-1");
});

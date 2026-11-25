/*
بدل if/else الطويل:

field.type === "select"
field.type === "textarea"
field.type === "checkbox"
field.type === "file"
نعمل Renderer مركزي.

اختيار نوع الحقل
وظيفته 
تحديد أي component يتم عرضه.

*/
import { memo, useState } from "react";
import { Form } from "react-bootstrap";
import { CircleHelp } from "lucide-react";

import ArrayField from "./ArrayField";
import ComputedField from "./ComputedField";
import SearchableSelectField from "./SearchableSelectField";
import CheckboxGroupField from "./CheckboxGroupField";
import FileField from "./FileField";
import DefaultField from "./DefaultField";
import HotelMap from "../../shared/accommodation/HotelMap";

import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "../../ui/tooltip";

import { getNestedValue } from "../../../Utils/formHelpers";
import { getFieldPath } from "../utils/fieldPath";
import { get, set } from "../utils/objectPath";

function getHelpText(field, isArabic) {
  return isArabic ? field.helpTextAr : field.helpTextEn;
}

function getHelpId(field) {
  const fieldPath = getFieldPath(field);
  return `field-help-${String(fieldPath || field.name || "content").replace(/[^a-zA-Z0-9_-]/g, "-")}`;
}

function getErrorId(field) {
  const fieldPath = getFieldPath(field);
  return `field-error-${String(fieldPath || field.name || "content").replace(/[^a-zA-Z0-9_-]/g, "-")}`;
}

function FieldHelp({ helpId, helpText, isArabic, label }) {
  const [openedByClick, setOpenedByClick] = useState(false);
  const [openedByTooltip, setOpenedByTooltip] = useState(false);

  if (!helpText) return null;

  const accessibleLabel = isArabic
    ? `مساعدة حول ${label}`
    : `Help with ${label}`;

  return (
    <div id={helpId} className="mt-1 flex items-start gap-1 text-xs text-content-muted" dir={isArabic ? "rtl" : "ltr"}>
      <TooltipProvider delayDuration={0}>
        <Tooltip
          open={openedByClick || openedByTooltip}
          onOpenChange={setOpenedByTooltip}
        >
          <TooltipTrigger asChild>
            <button
              type="button"
              className="mt-px inline-flex shrink-0 rounded-full text-content-subtle outline-none transition-colors duration-fast hover:text-content focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-1"
              aria-label={accessibleLabel}
              onClick={() => setOpenedByClick(true)}
              onBlur={() => setOpenedByClick(false)}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  setOpenedByClick(false);
                  setOpenedByTooltip(false);
                }
              }}
            >
              <CircleHelp size={15} aria-hidden="true" />
            </button>
          </TooltipTrigger>
          <TooltipContent side={isArabic ? "left" : "right"} align="start" dir={isArabic ? "rtl" : "ltr"}>
            {helpText}
          </TooltipContent>
        </Tooltip>
      </TooltipProvider>
      <span>{helpText}</span>
    </div>
  );
}

function FieldRenderer(props) {
  const {
    field,
    isArabic,
    fieldErrors = {},
    formState,
    setFormState,
    helpers,
  } = props;

  if (!field) return null;

  if (field.type === "section") {
    const helpText = getHelpText(field, isArabic);

    return (
      <div className="border-bottom pb-2 pt-2">
        <h5 className="mb-1 fw-bold">{isArabic ? field.labelAr : field.labelEn}</h5>
        <FieldHelp
          helpId={getHelpId(field)}
          helpText={helpText}
          isArabic={isArabic}
          label={isArabic ? field.labelAr : field.labelEn}
        />
      </div>
    );
  }

  const directError = fieldErrors?.[field.name];

  const nestedError = getNestedValue(fieldErrors, field.name);

  const fieldError = directError || nestedError;

  const errorMessage =
    typeof fieldError === "object" ? fieldError?.message : fieldError;

  const helpText = !errorMessage && getHelpText(field, isArabic);
  const helpId = helpText ? getHelpId(field) : undefined;
  const errorId = errorMessage ? getErrorId(field) : undefined;
  const fieldProps = {
    ...props,
    describedBy: [helpId, errorId].filter(Boolean).join(" ") || undefined,
  };

  const renderField = () => {
    switch (field.type) {
      case "array":
        return <ArrayField {...fieldProps} />;

      case "computed":
        return <ComputedField {...fieldProps} />;

      case "searchable-select":
        return <SearchableSelectField {...fieldProps} />;

      case "checkbox-group":
        return <CheckboxGroupField {...fieldProps} />;

      case "file":
      case "file-attachment":
        return <FileField {...fieldProps} />;

      case "hotel-map": {
        const mapFieldPath = helpers.getFieldStatePath(field);
        const coordinatesPath = field.coordinatesPath || mapFieldPath.replace(/\.map$/, "");
        const coordinates = get(formState, coordinatesPath);

        return (
          <HotelMap
            hotels={[]}
            selectedCoordinates={coordinates}
            isArabic={isArabic}
            onPick={({ lat, lng }) => {
              setFormState((previous) =>
                set(
                  set(previous, `${coordinatesPath}.lat`, lat),
                  `${coordinatesPath}.lng`,
                  lng,
                ),
              );
            }}
          />
        );
      }

      default:
        return <DefaultField {...fieldProps} />;
    }
  };

  return (
    <Form.Group className="h-100">
      {/* label */}
      {field.type !== "checkbox" && (
        <Form.Label
          htmlFor={getFieldPath(field)}
          className="mb-app-2 block text-sm font-semibold leading-body text-content"
        >
          {isArabic ? field.labelAr : field.labelEn}

          {field.required && <span className="inline-block px-1 text-danger" aria-hidden="true">*</span>}
        </Form.Label>
      )}

      {renderField()}

      {errorMessage && (
        <div id={errorId} role="alert" className="mt-app-1 text-sm leading-body text-danger">
          {errorMessage}
        </div>
      )}

      <FieldHelp
        helpId={helpId}
        helpText={helpText}
        isArabic={isArabic}
        label={isArabic ? field.labelAr : field.labelEn}
      />
    </Form.Group>
  );
}

const alwaysRenderTypes = new Set(["array", "computed", "searchable-select", "hotel-map"]);

function areFieldRendererPropsEqual(previous, next) {
  if (
    previous.field !== next.field ||
    previous.isArabic !== next.isArabic ||
    previous.loading !== next.loading ||
    alwaysRenderTypes.has(next.field?.type) ||
    typeof next.field?.options === "function"
  )
    return false;

  const fieldName = getFieldPath(next.field);
  if (!fieldName) return false;

  return (
    getNestedValue(previous.formState, fieldName) ===
      getNestedValue(next.formState, fieldName) &&
    getNestedValue(previous.fieldErrors, fieldName) ===
      getNestedValue(next.fieldErrors, fieldName) &&
    previous.fieldErrors?.[fieldName] === next.fieldErrors?.[fieldName] &&
    previous.fieldErrors?.[next.field.name] ===
      next.fieldErrors?.[next.field.name] &&
    previous.imageState?.[fieldName] === next.imageState?.[fieldName] &&
    previous.imageState?.[next.field.name] ===
      next.imageState?.[next.field.name] &&
    previous.initialData === next.initialData
  );
}

export default memo(FieldRenderer, areFieldRendererPropsEqual);

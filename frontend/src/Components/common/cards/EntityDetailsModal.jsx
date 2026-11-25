import { useEffect, useId, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  Images,
  Info,
  X,
} from "lucide-react";
import { Modal } from "react-bootstrap";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";

import ActionButton from "../buttons/ActionButton";

import { formatImagePath } from "../../../Utils/imageUtils";
import { isPrivateFileUrl, openPrivateFile } from "../../../Utils/privateFile";

export default function EntityDetailsModal({
  show,
  onHide,
  title,
  images = [],
  fields = [],
}) {
  const { i18n } = useTranslation();
  const titleId = useId();
  const [activeImageIndex, setActiveImageIndex] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const isArabic = i18n.language === "ar";

  useEffect(() => {
    if (show) setActiveImageIndex(0);
  }, [show]);

  const moveImage = (direction) => {
    setActiveImageIndex(
      (current) => (current + direction + images.length) % images.length,
    );
  };

  const activeImage = images[activeImageIndex];
  const activeImageUrl =
    typeof activeImage === "string" ? activeImage : activeImage?.url;

  return (
    <Modal
      show={show}
      onHide={onHide}
      size="xl"
      centered
      scrollable
      fullscreen="sm-down"
      backdrop="static"
      dir={isArabic ? "rtl" : "ltr"}
      restoreFocus
      autoFocus
      aria-labelledby={titleId}
      contentClassName="overflow-hidden !rounded-app-lg border-0 bg-surface shadow-app-lg"
    >
      <Modal.Header
        closeButton
        className="items-center border-b border-line bg-surface px-app-4 py-app-3 md:px-app-6"
      >
        <Modal.Title
          as="h2"
          id={titleId}
          className="text-lg font-bold leading-heading text-content"
        >
          {title}
        </Modal.Title>
      </Modal.Header>

      <Modal.Body className="bg-surface p-app-4 md:p-app-6">
        {images.length > 0 && (
          <section className="mb-4">
            <SectionTitle
              icon={Images}
              title={isArabic ? "المعرض" : "Gallery"}
            />

            <div className="space-y-3">
              <div
                className="relative overflow-hidden rounded-app border border-line bg-surface-muted"
                style={{ height: "min(55vh, 400px)", minHeight: "220px" }}
              >
                <button
                  type="button"
                  onClick={() => setIsFullscreen(true)}
                  aria-label={
                    isArabic
                      ? "عرض الصورة بملء الشاشة"
                      : "View image fullscreen"
                  }
                  className="absolute inset-0 h-full w-full cursor-zoom-in"
                >
                  <img
                    src={formatImagePath(activeImageUrl)}
                    alt={
                      isArabic
                        ? `${title} - صورة ${activeImageIndex + 1}`
                        : `${title} - Image ${activeImageIndex + 1}`
                    }
                    decoding="async"
                    className="h-full w-full object-contain"
                  />
                </button>
                {images.length > 1 && (
                  <>
                    <button
                      type="button"
                      onClick={() => moveImage(-1)}
                      aria-label={
                        isArabic ? "الصورة السابقة" : "Previous image"
                      }
                      className="absolute start-3 top-1/2 z-10 -translate-y-1/2 rounded-full bg-surface/90 p-2 text-content shadow-app hover:bg-surface"
                    >
                      {isArabic ? (
                        <ChevronRight size={22} />
                      ) : (
                        <ChevronLeft size={22} />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => moveImage(1)}
                      aria-label={isArabic ? "الصورة التالية" : "Next image"}
                      className="absolute end-3 top-1/2 z-10 -translate-y-1/2 rounded-full bg-surface/90 p-2 text-content shadow-app hover:bg-surface"
                    >
                      {isArabic ? (
                        <ChevronLeft size={22} />
                      ) : (
                        <ChevronRight size={22} />
                      )}
                    </button>
                  </>
                )}
              </div>

              <div className="flex gap-2 overflow-x-auto pb-1">
                {images.map((image, index) => {
                  const imageUrl =
                    typeof image === "string" ? image : image?.url;

                  return (
                    <button
                      key={imageUrl || index}
                      type="button"
                      onClick={() => setActiveImageIndex(index)}
                      aria-label={
                        isArabic
                          ? `عرض الصورة ${index + 1}`
                          : `Show image ${index + 1}`
                      }
                      aria-pressed={activeImageIndex === index}
                      className={`!h-16 !w-24 shrink-0 overflow-hidden !rounded-[10px] border-2 bg-surface-muted ${
                        activeImageIndex === index
                          ? "border-primary ring-2 ring-primary/20"
                          : "border-line"
                      }`}
                    >
                      <img
                        src={formatImagePath(imageUrl)}
                        alt={
                          isArabic
                            ? `${title} - صورة ${index + 1}`
                            : `${title} - Image ${index + 1}`
                        }
                        loading="lazy"
                        decoding="async"
                        className="h-full w-full object-cover"
                        style={{ borderRadius: "3px" }}
                      />
                    </button>
                  );
                })}
              </div>
            </div>
          </section>
        )}

        {images.length > 0 &&
          isFullscreen &&
          createPortal(
            <div
              role="dialog"
              aria-modal="true"
              aria-label={isArabic ? "عارض الصور" : "Image viewer"}
              className="fixed inset-0 z-[1100] flex items-center justify-center bg-black/95 p-4"
            >
              <img
                src={formatImagePath(activeImageUrl)}
                alt={
                  isArabic
                    ? `${title} - صورة ${activeImageIndex + 1}`
                    : `${title} - Image ${activeImageIndex + 1}`
                }
                className="max-h-[calc(100vh-2rem)] max-w-full object-contain"
              />
              <button
                type="button"
                onClick={() => setIsFullscreen(false)}
                aria-label={isArabic ? "إغلاق العرض" : "Close viewer"}
                className="absolute end-4 top-4 rounded-full bg-red-600 p-3 text-white hover:bg-red-700"
              >
                <X size={24} />
              </button>
              {images.length > 1 && (
                <>
                  <button
                    type="button"
                    onClick={() => moveImage(-1)}
                    aria-label={isArabic ? "الصورة السابقة" : "Previous image"}
                    className="absolute start-4 top-1/2 -translate-y-1/2 rounded-full bg-white/15 p-3 text-white hover:bg-white/25"
                  >
                    {isArabic ? (
                      <ChevronRight size={28} />
                    ) : (
                      <ChevronLeft size={28} />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => moveImage(1)}
                    aria-label={isArabic ? "الصورة التالية" : "Next image"}
                    className="absolute end-4 top-1/2 -translate-y-1/2 rounded-full bg-white/15 p-3 text-white hover:bg-white/25"
                  >
                    {isArabic ? (
                      <ChevronLeft size={28} />
                    ) : (
                      <ChevronRight size={28} />
                    )}
                  </button>
                </>
              )}
            </div>,
            document.body,
          )}

        {images.length === 0 && (
          <div className="mb-4 rounded-app border border-line bg-surface-muted p-5 text-center">
            <Images
              size={36}
              className="mx-auto mb-2 text-content-muted"
              aria-hidden="true"
            />

            <p className="mb-0 text-content-muted">
              {isArabic ? "لا توجد صور متاحة" : "No images available"}
            </p>
          </div>
        )}

        <section>
          <SectionTitle icon={Info} title={isArabic ? "التفاصيل" : "Details"} />

          {fields.length > 0 ? (
            <div className="row g-3">
              {fields.map((field, index) => (
                <div
                  key={field.name || field.label || index}
                  className={field.col || "col-12 col-md-6 col-lg-4"}
                >
                  <DetailField field={field} isArabic={isArabic} />
                </div>
              ))}
            </div>
          ) : (
            <div className="rounded-app border border-line bg-surface-muted p-4 text-center">
              <p className="mb-0 text-content-muted">
                {isArabic ? "لا توجد تفاصيل إضافية" : "No additional details"}
              </p>
            </div>
          )}
        </section>
      </Modal.Body>

      <Modal.Footer className="flex flex-wrap justify-end gap-app-2 border-t border-line bg-surface-muted px-app-4 py-app-3 md:px-app-6">
        <ActionButton action="close" onClick={onHide} showLabel />
      </Modal.Footer>
    </Modal>
  );
}

function SectionTitle({ icon: Icon, title }) {
  return (
    <div className="mb-3 flex items-center gap-2">
      <Icon size={20} className="text-primary" aria-hidden="true" />

      <h6 className="mb-0 fw-semibold text-primary">{title}</h6>
    </div>
  );
}

function DetailField({ field, isArabic }) {
  return (
    <div className="h-100 rounded-app border border-line bg-surface-muted p-3">
      <small className="block font-semibold text-content-muted">
        {field.label}
      </small>

      <div className="mt-2 font-medium text-content">
        {field.type === "attachments" ? (
          <Attachments files={field.value} isArabic={isArabic} />
        ) : (
          <FieldValue value={field.value} isArabic={isArabic} />
        )}
      </div>
    </div>
  );
}

function FieldValue({ value, isArabic }) {
  const hasValue = value !== null && value !== undefined && value !== "";

  if (!hasValue) {
    return (
      <span className="text-content-muted">
        {isArabic ? "غير متوفر" : "Not available"}
      </span>
    );
  }

  return value;
}

function Attachments({ files, isArabic }) {
  if (!Array.isArray(files) || files.length === 0) {
    return (
      <span className="text-content-muted">
        {isArabic ? "لا توجد مرفقات" : "No attachments"}
      </span>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      {files.map((file, index) => {
        const url = typeof file === "string" ? file : file?.url;

        const name = typeof file === "object" ? file?.originalName : null;

        const privateFile = isPrivateFileUrl(url);

        const href = privateFile ? url : formatImagePath(url);

        return (
          <a
            key={url || index}
            href={href}
            onClick={(event) => {
              if (!privateFile) {
                return;
              }

              event.preventDefault();
              openPrivateFile(url);
            }}
            target="_blank"
            rel="noopener noreferrer"
            download={name}
            className={[
              "flex items-center gap-2",
              "rounded-app",
              "border border-line",
              "bg-surface",
              "px-3 py-2",
              "text-sm font-medium text-primary",
              "transition",
              "hover:bg-primary-soft",
            ].join(" ")}
          >
            <FileText size={17} aria-hidden="true" />

            <span className="min-w-0 flex-1 truncate">
              {name || (isArabic ? `ملف ${index + 1}` : `File ${index + 1}`)}
            </span>

            <Download size={17} className="shrink-0" aria-hidden="true" />
          </a>
        );
      })}
    </div>
  );
}

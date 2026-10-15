import { Download, FileText, Images, Info } from "lucide-react";
import { Carousel, Image, Modal } from "react-bootstrap";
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

  const isArabic = i18n.language === "ar";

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
    >
      <Modal.Header closeButton className="border-bottom py-3">
        <Modal.Title className="fw-bold fs-5">{title}</Modal.Title>
      </Modal.Header>

      <Modal.Body className="p-3 p-md-4">
        {images.length > 0 && (
          <section className="mb-4">
            <SectionTitle
              icon={Images}
              title={isArabic ? "المعرض" : "Gallery"}
            />

            <Carousel
              indicators={images.length > 1}
              controls={images.length > 1}
              interval={null}
              className="overflow-hidden rounded-app"
            >
              {images.map((image, index) => {
                const imageUrl = typeof image === "string" ? image : image?.url;

                return (
                  <Carousel.Item key={imageUrl || index}>
                    <Image
                      src={formatImagePath(imageUrl)}
                      alt={
                        isArabic
                          ? `${title} - صورة ${index + 1}`
                          : `${title} - Image ${index + 1}`
                      }
                      loading={index === 0 ? "eager" : "lazy"}
                      decoding="async"
                      className="d-block w-100"
                      style={{
                        height: "min(400px, 55vh)",
                        objectFit: "cover",
                      }}
                    />
                  </Carousel.Item>
                );
              })}
            </Carousel>
          </section>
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

      <Modal.Footer className="border-top px-4 py-3">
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


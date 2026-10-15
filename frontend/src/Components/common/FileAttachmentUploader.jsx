// src/Components/common/FileAttachmentUploader.jsx
import React, { useState, useEffect } from "react";
import { Form, ListGroup, Badge } from "react-bootstrap";
import { useTranslation } from "react-i18next";
import { FaUpload, FaFilePdf, FaFileWord } from "react-icons/fa";
import ActionButton from "./buttons/ActionButton";
import { formatImagePath } from "../../Utils/imageUtils";
import { isPrivateFileUrl, openPrivateFile } from "../../Utils/privateFile";

const FileAttachmentUploader = ({
  labelAr = "الملفات المرفقة",
  labelEn = "Attachments",
  name = "attachments",
  multiple = true,
  acceptedTypes = ".pdf,.doc,.docx,.jpg,.jpeg,.png",
  maxFiles = 8,
  maxSizeMB = 15,
  initialFiles = [],
  onChange,
  onDeleteExisting,
}) => {
  const { i18n } = useTranslation();
  const isArabic = i18n.language === "ar";

  const [newFiles, setNewFiles] = useState([]);
  const [existingFiles, setExistingFiles] = useState([]);
  const [previewError, setPreviewError] = useState("");

  // تحديث الملفات عند تغيير initialFiles (مهم جداً)
  useEffect(() => {
    if (!Array.isArray(initialFiles)) {
      return;
    }

    const existing = initialFiles.filter((f) => !(f instanceof File));

    const newOnes = initialFiles.filter((f) => f instanceof File);

    // منع التكرار
    const uniqueExisting = existing.filter(
      (file, index, self) =>
        index === self.findIndex((f) => f?.url === file?.url),
    );

    const uniqueNew = newOnes.filter(
      (file, index, self) =>
        index ===
        self.findIndex((f) => f.name === file.name && f.size === file.size),
    );

    setExistingFiles(uniqueExisting);
    setNewFiles(uniqueNew);
  }, [initialFiles]);

  const handleFileChange = (e) => {
    const selectedFiles = Array.from(e.target.files);
    if (selectedFiles.length === 0) return;

    // التحقق من الحجم
    const oversized = selectedFiles.find(
      (file) => file.size > maxSizeMB * 1024 * 1024,
    );
    if (oversized) {
      alert(
        isArabic
          ? `الحد الأقصى لحجم الملف ${maxSizeMB} ميجا`
          : `Maximum file size is ${maxSizeMB}MB`,
      );
      return;
    }

    const uniqueNewFiles = selectedFiles.filter(
      (file) =>
        !newFiles.some(
          (existing) =>
            existing.name === file.name && existing.size === file.size,
        ),
    );

    if (
      existingFiles.length + newFiles.length + uniqueNewFiles.length >
      maxFiles
    ) {
      alert(
        isArabic
          ? `يمكن رفع ${maxFiles} ملفات كحد أقصى`
          : `Maximum ${maxFiles} files allowed`,
      );
      return;
    }

    const updatedNewFiles = [...newFiles, ...uniqueNewFiles];
    setNewFiles(updatedNewFiles);

    // إرسال كل الملفات (الموجودة + الجديدة)
    onChange?.([...existingFiles, ...updatedNewFiles]);
  };

  const removeNewFile = (index) => {
    const updated = newFiles.filter((_, i) => i !== index);
    setNewFiles(updated);
    onChange?.([...existingFiles, ...updated]);
  };

  const removeExistingFile = (index, file) => {
    const updatedExisting = existingFiles.filter((_, i) => i !== index);
    setExistingFiles(updatedExisting);
    onChange?.([...updatedExisting, ...newFiles]);
    onDeleteExisting?.(file);
  };

  const previewFile = async (file) => {
    setPreviewError("");
    try {
      const isLocalFile = file instanceof File;
      const storedUrl = typeof file === "string" ? file : file?.url;
      if (!isLocalFile && isPrivateFileUrl(storedUrl)) {
        await openPrivateFile(storedUrl);
        return;
      }
      const previewUrl = isLocalFile ? URL.createObjectURL(file) : formatImagePath(file);
      if (!previewUrl) return;

      window.open(previewUrl, "_blank", "noopener,noreferrer");
      if (isLocalFile) window.setTimeout(() => URL.revokeObjectURL(previewUrl), 60000);
    } catch {
      setPreviewError(isArabic ? "تعذر فتح المرفق" : "Unable to open attachment");
    }
  };

  const getFileIcon = (file) => {
    const fileName = file.name || file.originalName || file.url || "";
    if (fileName.toLowerCase().endsWith(".pdf"))
      return <FaFilePdf className="text-danger" />;
    if (fileName.toLowerCase().match(/\.(doc|docx)$/))
      return <FaFileWord className="text-primary" />;
    return <FaUpload className="text-muted" />;
  };

  const formatFileSize = (file) => {
    const size = file.size || 0;
    return (size / 1024 / 1024).toFixed(2) + " MB";
  };

  return (
    <Form.Group className="mb-3">
      <Form.Label className="fw-semibold">
        {isArabic ? labelAr : labelEn}
      </Form.Label>

      <div className="border rounded-3 p-3 bg-light">
        <Form.Control
          type="file"
          multiple={multiple}
          accept={acceptedTypes}
          onChange={handleFileChange}
        />
        {previewError && <p className="mt-2 mb-0 text-danger small fw-semibold">{previewError}</p>}

        {/* Existing Files */}
        {existingFiles.length > 0 && (
          <div className="mt-3">
            <p className="fw-semibold text-muted small mb-2">
              {isArabic ? "الملفات الموجودة:" : "Existing Files:"}
            </p>
            <ListGroup>
              {existingFiles.map((file, index) => (
                <ListGroup.Item
                  key={`exist-${index}`}
                  className="d-flex align-items-center gap-2 overflow-hidden"
                  style={{ minWidth: 0, width: "100%" }}
                >
                  <div className="d-flex align-items-center gap-2 flex-grow-1 overflow-hidden" style={{ minWidth: 0 }}>
                    <span className="flex-shrink-0">{getFileIcon(file)}</span>
                    <span
                      className="d-block flex-grow-1 text-truncate"
                      style={{ minWidth: 0, direction: "ltr" }}
                      title={file.originalName || file.url || file}
                    >
                      {file.originalName || file.url || file}
                    </span>
                  </div>
                  <div className="d-flex flex-shrink-0 align-items-center gap-1">
                    <ActionButton
                      action="view"
                      onClick={() => previewFile(file)}
                      tooltip={isArabic ? "عرض أو تحميل المرفق" : "View or download attachment"}
                    />
                    <ActionButton
                      action="delete"
                      onClick={() => removeExistingFile(index, file)}
                    />
                  </div>
                </ListGroup.Item>
              ))}
            </ListGroup>
          </div>
        )}

        {/* New Files */}
        {newFiles.length > 0 && (
          <div className="mt-3">
            <p className="fw-semibold text-muted small mb-2">
              {isArabic ? "الملفات الجديدة:" : "New Files:"}
            </p>
            <ListGroup>
              {newFiles.map((file, index) => (
                <ListGroup.Item
                  key={`new-${index}`}
                  className="d-flex align-items-center gap-2 overflow-hidden"
                  style={{ minWidth: 0, width: "100%" }}
                >
                  <div className="d-flex align-items-center gap-2 flex-grow-1 overflow-hidden" style={{ minWidth: 0 }}>
                    <span className="flex-shrink-0">{getFileIcon(file)}</span>
                    <span
                      className="d-block flex-grow-1 text-truncate"
                      style={{ minWidth: 0, direction: "ltr" }}
                      title={file.name}
                    >
                      {file.name}
                    </span>
                    <Badge bg="secondary" className="ms-2 flex-shrink-0">
                      {formatFileSize(file)}
                    </Badge>
                  </div>
                  <div className="d-flex flex-shrink-0 align-items-center gap-1">
                    <ActionButton
                      action="view"
                      onClick={() => previewFile(file)}
                      tooltip={isArabic ? "عرض أو تحميل المرفق" : "View or download attachment"}
                    />
                    <ActionButton
                      action="delete"
                      onClick={() => removeNewFile(index)}
                    />
                  </div>
                </ListGroup.Item>
              ))}
            </ListGroup>
          </div>
        )}
      </div>
    </Form.Group>
  );
};

export default FileAttachmentUploader;

// src/components/common/TruncatedText.jsx
// src/components/common/TruncatedText.jsx
// src/components/common/TruncatedText.jsx
// src/components/common/TruncatedText.jsx
// src/components/common/TruncatedText.jsx
import React, { useLayoutEffect, useRef, useState } from "react";
import { Button } from "react-bootstrap";
import { useTranslation } from "react-i18next";

export default function TruncatedText({
  text,
  maxLines = 2, // عدد الأسطر قبل "عرض المزيد"
  maxWidth = "100%", // عرض العنصر
}) {
  const { i18n } = useTranslation();
  const [showAll, setShowAll] = useState(false);
  const [isOverflowing, setIsOverflowing] = useState(false);
  const contentRef = useRef(null);
  const isArabic = i18n.language === "ar";

  useLayoutEffect(() => {
    const element = contentRef.current;
    if (!element) return undefined;

    // Measure only while clamped; when expanded keep the previous result.
    const measure = () => {
      if (!showAll) {
        setIsOverflowing(element.scrollHeight > element.clientHeight + 1);
      }
    };

    measure();
    if (typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [text, maxLines, showAll]);

  if (!text) return <span className="text-muted">—</span>;

  return (
    <div style={{ maxWidth, width: "100%" }}>
      <div
        ref={contentRef}
        style={{
          display: "-webkit-box",
          WebkitBoxOrient: "vertical",
          WebkitLineClamp: showAll ? "unset" : maxLines,
          overflow: "hidden",
          wordBreak: "break-word",
          lineHeight: "1.5",
        }}
      >
        {text}
      </div>

      {isOverflowing && (
        <Button
          variant="link"
          size="sm"
          className="p-0 mt-1"
          onClick={(event) => {
            event.stopPropagation();
            setShowAll(!showAll);
          }}
          onKeyDown={(event) => event.stopPropagation()}
          style={{ fontSize: "0.75rem" }}
        >
          {showAll
            ? isArabic
              ? "إخفاء"
              : "Hide"
            : isArabic
              ? "عرض المزيد"
              : "Show More"}
        </Button>
      )}
    </div>
  );
}

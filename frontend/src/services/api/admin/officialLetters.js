import api from "../api";

const base = "/official-letters";

export const apiListOfficialLetters = (params) => api.get(base, { params });
export const apiGetOfficialLetter = (id) => api.get(`${base}/${id}`);
export const apiCreateOfficialLetter = (data) => api.post(base, data);
export const apiUpdateOfficialLetter = (id, data) =>
  api.patch(`${base}/${id}`, data);
export const apiDeleteOfficialLetter = (id) => api.delete(`${base}/${id}`);
export const apiPreviewOfficialLetter = (id) =>
  api.post(`${base}/${id}/preview`, null, { responseType: "blob" });
export const apiIssueOfficialLetter = (id) => api.post(`${base}/${id}/issue`);
export const apiVoidOfficialLetter = (id, voidReason) =>
  api.post(`${base}/${id}/void`, { voidReason });
export const apiArchiveOfficialLetter = (id) =>
  api.post(`${base}/${id}/archive`);
export const apiUnarchiveOfficialLetter = (id) =>
  api.post(`${base}/${id}/unarchive`);
export const apiDownloadOfficialLetter = (id) =>
  api.get(`${base}/${id}/download`, { responseType: "blob" });

export const getBlobFilename = (response, fallback) => {
  const disposition = String(response?.headers?.["content-disposition"] || "");
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1];
  const plain = /filename="?([^";]+)"?/i.exec(disposition)?.[1];
  try {
    return decodeURIComponent(encoded || plain || fallback);
  } catch (_error) {
    return fallback;
  }
};

export const openPdfBlob = (blob, openWindow = window.open) => {
  const url = URL.createObjectURL(blob);
  const viewer = openWindow(url, "_blank", "noopener,noreferrer");
  window.setTimeout(() => URL.revokeObjectURL(url), viewer ? 60_000 : 0);
  return url;
};

// Browser PDF viewers are cross-origin and block print(); print rasterized pages from a same-origin frame instead.
export const printPdfBlob = async (blob, documentRef = document) => {
  const { renderPdfBlobToImages } =
    await import("../../../Utils/pdfToPageImages");
  const images = await renderPdfBlobToImages(blob);
  const frame = documentRef.createElement("iframe");
  frame.setAttribute("title", "PDF print frame");
  frame.style.position = "fixed";
  frame.style.width = "0";
  frame.style.height = "0";
  frame.style.border = "0";
  frame.style.visibility = "hidden";
  frame.srcdoc = `<!doctype html><html><head><style>
    @page{size:A4;margin:0}
    html,body{margin:0;padding:0}
    img{display:block;width:210mm;height:297mm;break-after:page}
    img:last-child{break-after:auto}
  </style></head><body>${images.map((src) => `<img src="${src}" alt="">`).join("")}</body></html>`;
  await new Promise((resolve) => {
    frame.onload = resolve;
    documentRef.body.appendChild(frame);
  });
  const frameWindow = frame.contentWindow;
  await Promise.all(
    Array.from(frame.contentDocument?.images || []).map((image) =>
      image.decode ? image.decode().catch(() => {}) : Promise.resolve(),
    ),
  );
  const cleanup = () => frame.remove();
  frameWindow.onafterprint = cleanup;
  window.setTimeout(cleanup, 60_000);
  frameWindow.focus();
  frameWindow.print();
};

export const downloadPdfBlob = ({ blob, filename, documentRef = document }) => {
  const url = URL.createObjectURL(blob);
  const anchor = documentRef.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = "noopener";
  documentRef.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
};

export const getBlobApiErrorMessage = async (error, fallback) => {
  const data = error?.response?.data;
  if (!(data instanceof Blob)) return data?.message || fallback;
  try {
    const raw =
      typeof data.text === "function"
        ? await data.text()
        : await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = () => reject(reader.error);
            reader.readAsText(data);
          });
    return JSON.parse(raw)?.message || fallback;
  } catch (_error) {
    return fallback;
  }
};

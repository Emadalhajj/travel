import {
  downloadPdfBlob,
  getBlobApiErrorMessage,
  getBlobFilename,
  openPdfBlob,
  printPdfBlob,
} from "./officialLetters";

jest.mock("../../../Utils/pdfToPageImages", () => ({
  renderPdfBlobToImages: jest.fn(() =>
    Promise.resolve(["data:image/png;base64,AAA"]),
  ),
}));

beforeEach(() => {
  URL.createObjectURL = jest.fn(() => "blob:official-letter");
  URL.revokeObjectURL = jest.fn();
});

test("server Content-Disposition controls the safe download filename", () => {
  expect(
    getBlobFilename(
      {
        headers: {
          "content-disposition": "attachment; filename=MR-2026-000001.pdf",
        },
      },
      "fallback.pdf",
    ),
  ).toBe("MR-2026-000001.pdf");
});

test("preview uses a temporary object URL and schedules cleanup", () => {
  jest.useFakeTimers();
  const openWindow = jest.fn(() => ({}));
  openPdfBlob(new Blob(["pdf"]), openWindow);
  expect(openWindow).toHaveBeenCalledWith(
    "blob:official-letter",
    "_blank",
    "noopener,noreferrer",
  );
  jest.runAllTimers();
  expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:official-letter");
  jest.useRealTimers();
});

test("print renders pages into a same-origin frame and opens the print dialog", async () => {
  jest.useFakeTimers();
  const frameWindow = { focus: jest.fn(), print: jest.fn() };
  const frame = {
    setAttribute: jest.fn(),
    style: {},
    contentWindow: frameWindow,
    contentDocument: { images: [] },
    remove: jest.fn(),
  };
  const documentRef = {
    createElement: jest.fn(() => frame),
    body: {
      appendChild: jest.fn(() => Promise.resolve().then(() => frame.onload())),
    },
  };
  await printPdfBlob(new Blob(["pdf"]), documentRef);
  expect(documentRef.createElement).toHaveBeenCalledWith("iframe");
  expect(frame.srcdoc).toContain('src="data:image/png;base64,AAA"');
  expect(frameWindow.print).toHaveBeenCalled();
  frameWindow.onafterprint();
  expect(frame.remove).toHaveBeenCalled();
  jest.runAllTimers();
  jest.useRealTimers();
});
test("download clicks a transient anchor and revokes its object URL", () => {
  const click = jest.fn();
  const remove = jest.fn();
  const anchor = { click, remove };
  const documentRef = {
    createElement: jest.fn(() => anchor),
    body: { appendChild: jest.fn() },
  };
  downloadPdfBlob({
    blob: new Blob(["pdf"]),
    filename: "letter.pdf",
    documentRef,
  });
  expect(anchor.download).toBe("letter.pdf");
  expect(click).toHaveBeenCalled();
  expect(remove).toHaveBeenCalled();
  expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:official-letter");
});

test("Blob API errors preserve the backend lifecycle message", async () => {
  const error = {
    response: {
      data: new Blob(
        [JSON.stringify({ message: "Letter is no longer a draft" })],
        { type: "application/json" },
      ),
    },
  };
  await expect(getBlobApiErrorMessage(error, "fallback")).resolves.toBe(
    "Letter is no longer a draft",
  );
});

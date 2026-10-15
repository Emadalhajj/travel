import { fireEvent, render, screen } from "@testing-library/react";

import FileField from "./FileField";

jest.mock("../../common/ImageUploader", () =>
  function MockImageUploader({ initialImages, onChange }) {
    return (
      <button
        type="button"
        data-testid="image-uploader"
        data-initial-images={JSON.stringify(initialImages)}
        onClick={() =>
          onChange({ newImages: ["new-image"], deletedOldImages: ["old-image"] })
        }
      >
        Upload
      </button>
    );
  },
);

jest.mock("../../common/FileAttachmentUploader", () => () => null);

test("uses the resolved nested field path for image initialization and state", () => {
  let imageState = {};
  const field = { name: "images", path: "hotel.media.images", type: "file" };

  render(
    <FileField
      field={field}
      initialData={{ hotel: { media: { images: ["existing-image"] } } }}
      setImageState={(updater) => {
        imageState = updater(imageState);
      }}
      helpers={{
        getFieldStatePath: () => field.path,
        getFieldValue: () => [],
      }}
    />,
  );

  const uploader = screen.getByTestId("image-uploader");
  expect(uploader.getAttribute("data-initial-images")).toBe(
    JSON.stringify(["existing-image"]),
  );

  fireEvent.click(uploader);
  expect(imageState[field.path]).toEqual({
    newImages: ["new-image"],
    deletedOldImages: ["old-image"],
  });
});

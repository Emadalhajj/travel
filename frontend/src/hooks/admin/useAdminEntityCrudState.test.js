import { act, renderHook } from "@testing-library/react";

import useAdminEntityCrudState from "./useAdminEntityCrudState";

test("clone keeps entity data but removes media and deletion markers", () => {
  const source = {
    _id: "entity-1",
    nameAr: "الأصل",
    settings: {
      enabled: true,
      images: ["nested-image.jpg"],
    },
    images: ["image.jpg"],
    attachments: [{ url: "contract.pdf" }],
    deleteImages: ["old-image.jpg"],
    "imagesDeleted[]": ["other-image.jpg"],
    deleteAttachments: ["old-contract.pdf"],
  };
  const { result } = renderHook(() =>
    useAdminEntityCrudState({
      prepareForForm: (item) => ({ ...item, normalized: true }),
      prepareClone: (item, prepared) => ({
        ...prepared,
        _id: null,
        nameAr: `${item.nameAr} (نسخة)`,
        images: ["reintroduced-by-custom-clone.jpg"],
      }),
    }),
  );

  act(() => result.current.openClone(source));

  expect(result.current.formMode).toBe("clone");
  expect(result.current.currentItem).toEqual({
    _id: null,
    nameAr: "الأصل (نسخة)",
    normalized: true,
    settings: { enabled: true },
  });
});

test("edit preserves the original entity media", () => {
  const source = {
    _id: "entity-1",
    images: ["image.jpg"],
    attachments: [{ url: "contract.pdf" }],
  };
  const { result } = renderHook(() => useAdminEntityCrudState());

  act(() => result.current.openEdit(source));

  expect(result.current.formMode).toBe("edit");
  expect(result.current.currentItem).toBe(source);
});

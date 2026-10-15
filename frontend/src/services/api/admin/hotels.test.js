const mockPatch = jest.fn();

jest.mock("../api", () => ({ patch: mockPatch }));

const { apiToggleRoomType } = require("./hotels");

test("RoomType toggle uses the registered backend route", () => {
  apiToggleRoomType("room-1");
  expect(mockPatch).toHaveBeenCalledWith("/room-types/toggle/room-1");
});
